#!/usr/bin/env node
'use strict';
// The pre-write snapshot (planning #1642): a rollback point for the whole vault, taken by the
// run itself before its first write. Not a backup: it lives on the same machine as the vault.
//
//   vault-snapshot.js take <vault> --skill <name>   exit 0 and "OK snapshot <path>", or exit 1
//                                                   and "STOP: ..." (then nothing may be written)
//   vault-snapshot.js list <vault>                  the snapshots of this vault, newest first
//
// Stored outside the vault, so no sync service mirrors it and no skill scans it:
//   $OVA_SNAPSHOT_DIR, else $XDG_STATE_HOME or ~/.local/state (Windows: %LOCALAPPDATA%),
//   then obsidian-vault-autopilot/snapshots/<vault name>-<hash>/<time>/vault/
//
// An unchanged vault reuses its last snapshot. Retention: the ten newest stay, and everything
// younger than seven days stays; older ones go when a new one is taken.
//
// The copy is checked against the vault before it counts: every path and size, and the bytes
// of every text file. Left out: .git and node_modules at the top level. A symlink is saved as
// a link; what it points to is not in the snapshot, and the run says so.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const KEEP_NEWEST = 10;
const KEEP_DAYS = 7;
const DAY_MS = 86400000;
const COPY_TRIES = 3;
const SKIP_TOP = new Set(['.git', 'node_modules']);
const TEXT = /\.(md|markdown|txt|canvas|base|json|csv)$/i;
const NAME = /^\d{8}T\d{9}Z-[0-9a-f]{6}$/;
const TOOL = 'obsidian-vault-autopilot/vault-snapshot';

class SnapshotError extends Error {
  constructor(reason) {
    super(`no snapshot, so nothing may be written: ${reason}`);
    this.name = 'SnapshotError';
  }
}

function defaultStore(env = process.env) {
  if (env.OVA_SNAPSHOT_DIR && env.OVA_SNAPSHOT_DIR.trim()) return path.resolve(env.OVA_SNAPSHOT_DIR);
  const base = process.platform === 'win32'
    ? (env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : (env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'));
  return path.join(base, 'obsidian-vault-autopilot', 'snapshots');
}

function isWithin(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// realpath of a path that may not exist yet: resolves its nearest existing ancestor.
function realish(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync(abs); } catch (e) {
    if (e.code !== 'ENOENT' || path.dirname(abs) === abs) throw e;
    return path.join(realish(path.dirname(abs)), path.basename(abs));
  }
}

function realVault(vault) {
  let root;
  try { root = fs.realpathSync(vault); } catch { throw new SnapshotError(`${vault} does not exist`); }
  if (!fs.statSync(root).isDirectory()) throw new SnapshotError(`${vault} is not a folder`);
  return root;
}

function vaultDir(root, only, store) {
  const key = crypto.createHash('sha256').update(`${root}\0${only || ''}`).digest('hex').slice(0, 8);
  const label = path.basename(root).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 60) || 'vault';
  return path.join(store, `${label}-${key}`);
}

// What a write to `target` can reach: the vault around it (nearest .obsidian), else the
// configured vault, else only the target itself. A single note outside any vault must not
// drag its whole folder into a copy.
function resolveScope(target, env = process.env) {
  let abs;
  try { abs = fs.realpathSync(target); } catch { throw new SnapshotError(`${target} does not exist`); }
  const isDir = fs.statSync(abs).isDirectory();
  for (let dir = isDir ? abs : path.dirname(abs); ; dir = path.dirname(dir)) {
    try { if (fs.statSync(path.join(dir, '.obsidian')).isDirectory()) return { root: dir, only: null }; } catch { /* keep walking */ }
    if (path.dirname(dir) === dir) break;
  }
  const conf = env.OBSIDIAN_VAULT_PATH && env.OBSIDIAN_VAULT_PATH.trim();
  if (conf) {
    let root = null;
    try { root = fs.realpathSync(conf); } catch { /* a stale variable is no vault */ }
    if (root && isWithin(abs, root)) return { root, only: null };
  }
  return isDir ? { root: abs, only: null } : { root: path.dirname(abs), only: path.basename(abs) };
}

function topEntries(root, only) {
  return only ? [only] : fs.readdirSync(root).filter((n) => !SKIP_TOP.has(n)).sort();
}

// Every file, folder and link below the given top-level entries, as rel -> facts.
function scan(root, tops) {
  const seen = new Map();
  let bytes = 0; let files = 0;
  const visit = (rel) => {
    const st = fs.lstatSync(path.join(root, rel), { bigint: true });
    const kind = st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other';
    const size = kind === 'file' ? Number(st.size) : 0;
    seen.set(rel, { kind, size, id: `${st.mtimeNs}|${st.ctimeNs}|${st.ino}` });
    if (kind === 'file') { files += 1; bytes += size; }
    if (kind === 'dir') for (const n of fs.readdirSync(path.join(root, rel))) visit(path.join(rel, n));
  };
  for (const t of tops) visit(t);
  return { seen, bytes, files };
}

// Copied, but not counted as a change: Obsidian rewrites its workspace file all the time.
function isNoise(rel) {
  return rel === '.obsidian' || rel.startsWith(`.obsidian${path.sep}`) || path.basename(rel) === '.DS_Store';
}

// Two scans with the same signature show the same vault. ctime is in, because a write that
// puts the old modification time back changes neither size nor mtime.
function signature(s) {
  const h = crypto.createHash('sha256');
  for (const rel of [...s.seen.keys()].sort()) {
    if (isNoise(rel)) continue;
    const e = s.seen.get(rel);
    h.update(e.kind === 'dir' ? `${rel}\0dir\n` : `${rel}\0${e.kind}\0${e.size}\0${e.id}\n`);
  }
  return h.digest('hex');
}

// Time Machine stores clones in full, so each snapshot would grow the backup by the size of the
// vault. This sets the mark `tmutil addexclusion` sets (a binary plist "com.apple.backupd");
// tmutil itself needed 11 s for one folder (measured 2026-12-20).
function excludeFromTimeMachine(dir, warnings) {
  const mark = '62706c69737430305f1011636f6d2e6170706c652e6261636b75706408000000000000010100000000000000010000000000000000000000000000001c';
  const r = spawnSync('/usr/bin/xattr', ['-wx', 'com.apple.metadata:com_apple_backup_excludeItem', mark, dir]);
  if (r.error || r.status !== 0) warnings.push(`Time Machine will back up ${dir} too`);
}

function copyTree(from, to) {
  const st = fs.lstatSync(from);
  if (st.isSymbolicLink()) { fs.symlinkSync(fs.readlinkSync(from), to); return; }
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const n of fs.readdirSync(from)) copyTree(path.join(from, n), path.join(to, n));
  } else if (st.isFile()) {
    fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
  } else return;
  fs.utimesSync(to, st.atime, st.mtime);
}

function copyEntries(root, tops, dest, platform) {
  if (platform !== 'darwin') {
    for (const t of tops) copyTree(path.join(root, t), path.join(dest, t));
    return;
  }
  // macOS: Node never clones here (COPYFILE_FICLONE copies in full, _FORCE is ENOSYS, measured
  // on Node 26.8.2), so a 1 GB vault would cost 1 GB per run. /bin/cp -c clones on APFS and
  // falls back to a copy elsewhere; -p keeps creation and modification time.
  for (let i = 0; i < tops.length; i += 200) {
    const batch = tops.slice(i, i + 200).map((t) => path.join(root, t));
    const r = spawnSync('/bin/cp', ['-R', '-P', '-p', '-c', ...batch, dest], { encoding: 'utf8' });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error((r.stderr || `cp ended with ${r.status}`).trim().split('\n').slice(0, 3).join('; '));
  }
}

function sameBytes(a, b) {
  return fs.readFileSync(a).equals(fs.readFileSync(b));
}

// The first few differences between the vault as scanned and the copy; empty means verified.
function differences(root, src, dest, tops, { noise = true } = {}) {
  const bad = [];
  const copy = scan(dest, tops.filter((t) => fs.existsSync(path.join(dest, t)) || isLink(path.join(dest, t))));
  for (const [rel, e] of src.seen) {
    if (e.kind === 'other' || (!noise && isNoise(rel))) continue;
    const c = copy.seen.get(rel);
    const same = c && c.kind === e.kind && c.size === e.size
      && (e.kind !== 'file' || !TEXT.test(rel) || sameBytes(path.join(root, rel), path.join(dest, rel)));
    if (!same) bad.push(rel);
    if (bad.length === 3) break;
  }
  return bad;
}

// For reuse: an old snapshot that cannot be read is a damaged one, and a new one is taken.
function stillGood(root, src, dest, tops) {
  try { return differences(root, src, dest, tops, { noise: false }).length === 0; } catch { return false; }
}

function isLink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; }
}

// Newest first. Only folders this tool made: the name pattern and a manifest naming the tool.
function readSnapshots(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    if (!NAME.test(name)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, name, 'manifest.json'), 'utf8'));
      if (m.tool === TOOL) out.push({ ...m, dir: path.join(dir, name), path: path.join(dir, name, 'vault') });
    } catch { /* not ours */ }
  }
  return out.sort((a, b) => (a.taken < b.taken ? 1 : -1));
}

function listSnapshots(vault, storeDir) {
  return readSnapshots(vaultDir(realVault(vault), null, realish(storeDir || defaultStore())));
}

function stamp(ms) {
  return new Date(ms).toISOString().replace(/[-:.]/g, '');
}

function prune(dir, now, warnings) {
  // A run killed during the copy leaves its half copy behind. A day old, it is no running one.
  for (const n of fs.readdirSync(dir)) {
    if (n.startsWith('.partial-') && NAME.test(n.slice(9)) && n.slice(9) < stamp(now - DAY_MS)) {
      try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch (e) { warnings.push(`unfinished copy ${path.join(dir, n)} could not be removed: ${e.message}`); }
    }
  }
  readSnapshots(dir).slice(KEEP_NEWEST).forEach((s) => {
    if (now - Date.parse(s.taken) < KEEP_DAYS * DAY_MS) return;
    try { fs.rmSync(s.dir, { recursive: true, force: true }); } catch (e) { warnings.push(`old snapshot ${s.dir} could not be removed: ${e.message}`); }
  });
}

// opts: skill, storeDir, only, now; platform, clone, freeBytes, afterCopy are seams for the tests.
function takeSnapshot(vault, opts = {}) {
  const root = realVault(vault);
  const only = opts.only || null;
  const now = opts.now || new Date();
  const platform = opts.platform || process.platform;
  const warnings = [];
  const started = Date.now();
  let partial = null;
  try {
    const store = realish(opts.storeDir || defaultStore());
    if (isWithin(store, root) || isWithin(root, store)) {
      throw new SnapshotError(`the snapshot folder ${store} and the vault ${root} overlap; set OVA_SNAPSHOT_DIR to a folder outside the vault`);
    }
    const dir = vaultDir(root, only, store);
    let tops = topEntries(root, only);
    let src = scan(root, tops);
    const symlinks = [...src.seen].filter(([, e]) => e.kind === 'link').map(([rel]) => rel);

    const last = readSnapshots(dir)[0];
    if (last && last.signature === signature(src) && stillGood(root, src, last.path, tops)) {
      return { path: last.path, reused: true, files: last.files, bytes: last.bytes, taken: last.taken, symlinks, warnings, ms: Date.now() - started };
    }

    if (!fs.existsSync(store)) {
      fs.mkdirSync(store, { recursive: true, mode: 0o700 });
      if (process.platform === 'darwin') excludeFromTimeMachine(store, warnings);
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);

    const clone = opts.clone !== undefined ? opts.clone
      : platform === 'darwin' && fs.statSync(root).dev === fs.statSync(dir).dev;
    // fs.statfsSync came with Node 18.15. Without it a full disk still fails the copy itself.
    if (!clone && (opts.freeBytes !== undefined || typeof fs.statfsSync === 'function')) {
      const free = opts.freeBytes !== undefined ? opts.freeBytes : (({ bavail, bsize }) => bavail * bsize)(fs.statfsSync(dir));
      if (free < src.bytes * 1.1) {
        throw new SnapshotError(`not enough disk space in ${dir}: ${mb(src.bytes)} needed, ${mb(free)} free. Old snapshots there can be deleted, or set OVA_SNAPSHOT_DIR to another disk`);
      }
    }

    const name = `${stamp(now.getTime())}-${crypto.randomBytes(3).toString('hex')}`;
    partial = path.join(dir, `.partial-${name}`);
    const dest = path.join(partial, 'vault');
    // Obsidian or a sync may write during the copy. Then the copy shows a state the vault never
    // had, so it is taken again from a fresh inventory.
    for (let attempt = 1; ; attempt += 1) {
      fs.mkdirSync(dest, { recursive: true });
      copyEntries(root, tops, dest, platform);
      if (opts.afterCopy) opts.afterCopy(dest);
      const bad = differences(root, src, dest, tops);
      const topsNow = topEntries(root, only);
      const srcNow = scan(root, topsNow);
      const still = signature(srcNow) === signature(src);
      if (bad.length === 0 && still) break;
      if (attempt === COPY_TRIES) {
        throw new SnapshotError(bad.length ? `the copy does not match the vault (${bad.join(', ')})`
          : 'the vault keeps changing during the copy; wait for Obsidian or the sync to finish');
      }
      fs.rmSync(partial, { recursive: true, force: true });
      tops = topsNow; src = srcNow;
    }
    const copied = scan(dest, fs.readdirSync(dest));
    fs.writeFileSync(path.join(partial, 'manifest.json'), `${JSON.stringify({
      tool: TOOL, vault: root, only, skill: opts.skill || 'unknown', taken: now.toISOString(),
      files: copied.files, bytes: copied.bytes, signature: signature(src),
    }, null, 2)}\n`);
    const final = path.join(dir, name);
    fs.renameSync(partial, final);
    partial = null;
    prune(dir, now.getTime(), warnings);
    return { path: path.join(final, 'vault'), reused: false, files: copied.files, bytes: copied.bytes, taken: now.toISOString(), symlinks, warnings, ms: Date.now() - started };
  } catch (e) {
    throw e instanceof SnapshotError ? e : new SnapshotError(e.message);
  } finally {
    if (partial) try { fs.rmSync(partial, { recursive: true, force: true }); } catch { /* the error above is the news */ }
  }
}

// For the Node writers: call right before the first write. Throws SnapshotError.
function snapshotBeforeWrite(target, skill) {
  const { root, only } = resolveScope(target);
  const s = takeSnapshot(root, { skill, only });
  process.stderr.write(`${describe(s)}\n`);
  return s;
}

function mb(bytes) {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

function describe(s) {
  const lines = [
    `OK snapshot ${s.path}`,
    s.reused ? `Vault unchanged since ${s.taken}: that snapshot is used (${s.files} files, ${mb(s.bytes)}).`
      : `${s.files} files, ${mb(s.bytes)}, checked against the vault in ${(s.ms / 1000).toFixed(1)} s.`,
    'To get a note back, copy it from this folder into the vault. It is on this machine only, so it does not replace a backup.',
  ];
  if (s.symlinks.length) {
    lines.push(`NOTE: not covered, because these are links to another place: ${s.symlinks.slice(0, 5).join(', ')}${s.symlinks.length > 5 ? ` and ${s.symlinks.length - 5} more` : ''}`);
  }
  return [...lines, ...s.warnings.map((w) => `NOTE: ${w}`)].join('\n');
}

module.exports = { takeSnapshot, listSnapshots, resolveScope, snapshotBeforeWrite, SnapshotError };

if (require.main === module) {
  const [cmd, vault, flag, skill] = process.argv.slice(2);
  try {
    if (cmd === 'take' && vault && flag === '--skill' && skill) {
      console.log(describe(takeSnapshot(vault, { skill })));
    } else if (cmd === 'list' && vault) {
      const all = listSnapshots(vault);
      for (const s of all) console.log(`${s.taken}  ${s.skill}  ${s.files} files  ${s.path}`);
      if (!all.length) console.log('no snapshots of this vault');
    } else {
      console.error('usage: vault-snapshot.js take <vault> --skill <name> | list <vault>');
      process.exit(2);
    }
  } catch (e) {
    console.log(`STOP: ${e.message}`);
    process.exit(1);
  }
}
