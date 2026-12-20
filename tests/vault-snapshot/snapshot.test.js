'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../../scripts/vault-snapshot.js');
const { takeSnapshot, listSnapshots, resolveScope, SnapshotError } = require(SCRIPT);
const POSIX = process.platform !== 'win32';

function setup(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ova-snap-')));
  t.after(() => { spawnSync('chmod', ['-R', 'u+rwx', base]); fs.rmSync(base, { recursive: true, force: true }); });
  const vault = path.join(base, 'My Vault');
  const store = path.join(base, 'store');
  const put = (rel, text) => {
    const f = path.join(vault, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    return f;
  };
  fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
  put('.obsidian/workspace.json', '{}');
  put('Inbox/Ärger & "Zitate".md', '---\ntitle: a\n---\nbody\n');
  put('Projects/b.md', 'b\n');
  put('Empty.md', '');
  put('-dash.md', 'dash\n');
  put('_Attachments/pic.png', Buffer.from([1, 2, 3]));
  return { base, vault, store, put, take: (o = {}) => takeSnapshot(vault, { skill: 'test', storeDir: store, ...o }) };
}

test('a deleted, an overwritten and a moved note all come back byte for byte', (t) => {
  const { vault, take } = setup(t);
  const note = path.join(vault, 'Inbox/Ärger & "Zitate".md');
  const before = fs.readFileSync(note);
  const s = take();
  fs.rmSync(note);
  fs.writeFileSync(path.join(vault, 'Projects/b.md'), 'CLOBBERED');
  fs.renameSync(path.join(vault, '-dash.md'), path.join(vault, 'Projects/dash.md'));
  fs.copyFileSync(path.join(s.path, 'Inbox/Ärger & "Zitate".md'), note);
  assert.deepStrictEqual(fs.readFileSync(note), before);
  assert.strictEqual(fs.readFileSync(path.join(s.path, 'Projects/b.md'), 'utf8'), 'b\n');
  assert.strictEqual(fs.readFileSync(path.join(s.path, '-dash.md'), 'utf8'), 'dash\n');
  assert.strictEqual(fs.statSync(path.join(s.path, 'Empty.md')).size, 0);
  assert.ok(fs.existsSync(path.join(s.path, '_Attachments/pic.png')));
});

test('modification time survives; on macOS the creation time too', (t) => {
  const { vault, take } = setup(t);
  const f = path.join(vault, 'Projects/b.md');
  if (process.platform === 'darwin') spawnSync('touch', ['-t', '202301011200', f]);
  else fs.utimesSync(f, 1672570800, 1672570800);
  const want = fs.statSync(f);
  const got = fs.statSync(path.join(take().path, 'Projects/b.md'));
  assert.strictEqual(Math.floor(got.mtimeMs / 1000), Math.floor(want.mtimeMs / 1000));
  if (process.platform === 'darwin') assert.strictEqual(Math.floor(got.birthtimeMs / 1000), Math.floor(want.birthtimeMs / 1000));
});

test('taking a snapshot changes nothing in the vault', (t) => {
  const { vault, take } = setup(t);
  const snap = () => fs.readdirSync(vault, { recursive: true }).sort().map((r) => {
    const s = fs.statSync(path.join(vault, r), { bigint: true });
    return [r, s.size, s.mtimeNs, s.ctimeNs, s.ino].join('|');
  });
  const before = snap();
  take();
  assert.deepStrictEqual(snap(), before);
});

test('an unchanged vault reuses the last snapshot; any change takes a new one', (t) => {
  const { vault, put, take } = setup(t);
  fs.utimesSync(path.join(vault, 'Projects/b.md'), 1672570800, 1672570800); // whole seconds, so it can be put back exactly
  const a = take();
  const b = take();
  assert.strictEqual(b.reused, true);
  assert.strictEqual(b.path, a.path);
  put('.obsidian/workspace.json', '{"x":1}'); // Obsidian rewrites this all the time
  assert.strictEqual(take().reused, true);
  // Same size and the old mtime put back: only ctime gives it away.
  const f = path.join(vault, 'Projects/b.md');
  const st = fs.statSync(f);
  fs.writeFileSync(f, 'c\n');
  fs.utimesSync(f, 1672570800, 1672570800);
  assert.strictEqual(fs.statSync(f).mtimeMs, st.mtimeMs);
  const c = take();
  assert.strictEqual(c.reused, false);
  assert.strictEqual(fs.readFileSync(path.join(c.path, 'Projects/b.md'), 'utf8'), 'c\n');
  assert.strictEqual(fs.readFileSync(path.join(a.path, 'Projects/b.md'), 'utf8'), 'b\n');
});

test('a damaged snapshot is not reused', (t) => {
  const { take } = setup(t);
  const a = take();
  fs.rmSync(path.join(a.path, 'Projects/b.md'));
  const b = take();
  assert.strictEqual(b.reused, false);
  assert.ok(fs.existsSync(path.join(b.path, 'Projects/b.md')));
});

test('a store inside the vault is refused, also through a symlink', (t) => {
  const { base, vault, take } = setup(t);
  assert.throws(() => take({ storeDir: path.join(vault, 'snaps') }), SnapshotError);
  assert.ok(!fs.existsSync(path.join(vault, 'snaps')));
  if (!POSIX) return;
  fs.symlinkSync(vault, path.join(base, 'alias'));
  assert.throws(() => take({ storeDir: path.join(base, 'alias', 'snaps') }), SnapshotError);
  assert.ok(!fs.existsSync(path.join(vault, 'snaps')));
});

test('an unreadable note fails closed and leaves no half snapshot', { skip: !POSIX || process.getuid() === 0 }, (t) => {
  const { vault, store, take } = setup(t);
  fs.chmodSync(path.join(vault, 'Projects/b.md'), 0o000);
  assert.throws(() => take(), SnapshotError);
  assert.deepStrictEqual(listSnapshots(vault, store), []);
});

test('a copy that differs from the vault is not accepted', (t) => {
  const { vault, store, take } = setup(t);
  const tamper = (dest) => fs.writeFileSync(path.join(dest, 'Projects/b.md'), 'X\n'); // same size
  assert.throws(() => take({ afterCopy: tamper }), /does not match/);
  const drop = (dest) => fs.rmSync(path.join(dest, 'Empty.md'));
  assert.throws(() => take({ afterCopy: drop }), /does not match/);
  assert.deepStrictEqual(listSnapshots(vault, store), []);
});

test('too little disk space stops before copying', (t) => {
  const { vault, store, take } = setup(t);
  assert.throws(() => take({ freeBytes: 0, clone: false }), /space/);
  assert.deepStrictEqual(listSnapshots(vault, store), []);
});

test('the store is private to the user', { skip: !POSIX }, (t) => {
  const { store, take } = setup(t);
  take();
  assert.strictEqual(fs.statSync(store).mode & 0o777, 0o700);
});

test('retention keeps the ten newest and everything younger than seven days', (t) => {
  const { vault, store, put, take } = setup(t);
  const day = 86400000;
  const t0 = Date.now() - 60 * day;
  for (let i = 0; i < 12; i++) { put('Projects/b.md', `v${i}`); take({ now: new Date(t0 + i * day) }); }
  assert.strictEqual(listSnapshots(vault, store).length, 10);
  for (let i = 0; i < 12; i++) { put('Projects/b.md', `w${i}`); take({ now: new Date(Date.now() - 1000 * (60 - i)) }); }
  assert.strictEqual(listSnapshots(vault, store).length, 12);
});

test('retention removes only its own snapshots', (t) => {
  const { store, put, take } = setup(t);
  const day = 86400000;
  const vdir = path.dirname(path.dirname(take({ now: new Date(Date.now() - 90 * day) }).path));
  fs.mkdirSync(path.join(vdir, 'my own folder'));
  fs.writeFileSync(path.join(vdir, 'my own folder', 'keep.md'), 'keep');
  fs.mkdirSync(path.join(vdir, '20200101T000000000Z-abcdef')); // looks like one, carries no manifest
  for (let i = 0; i < 12; i++) { put('Projects/b.md', `v${i}`); take({ now: new Date(Date.now() - (60 - i) * day) }); }
  assert.ok(fs.existsSync(path.join(vdir, 'my own folder', 'keep.md')));
  assert.ok(fs.existsSync(path.join(vdir, '20200101T000000000Z-abcdef')));
  assert.ok(store);
});

test('two vaults with the same name do not share snapshots', (t) => {
  const { base, store, take } = setup(t);
  const other = path.join(base, 'elsewhere', 'My Vault');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'o.md'), 'o');
  take();
  takeSnapshot(other, { skill: 'test', storeDir: store });
  assert.strictEqual(listSnapshots(other, store).length, 1);
});

test('a symlink is kept as a link and reported as not covered', { skip: !POSIX }, (t) => {
  const { base, vault, take } = setup(t);
  fs.mkdirSync(path.join(base, 'outside'));
  fs.writeFileSync(path.join(base, 'outside', 'x.md'), 'x');
  fs.symlinkSync(path.join(base, 'outside'), path.join(vault, 'Linked'));
  const s = take();
  assert.ok(fs.lstatSync(path.join(s.path, 'Linked')).isSymbolicLink());
  assert.deepStrictEqual(s.symlinks, ['Linked']);
});

test('the .git folder is left out', (t) => {
  const { put, take } = setup(t);
  put('.git/objects/x', 'x');
  assert.ok(!fs.existsSync(path.join(take().path, '.git')));
});

test('scope: the enclosing vault, else OBSIDIAN_VAULT_PATH, else only the target', (t) => {
  const { base, vault } = setup(t);
  const note = path.join(vault, 'Projects/b.md');
  assert.deepStrictEqual(resolveScope(note, {}), { root: vault, only: null });
  fs.mkdirSync(path.join(base, 'plain/sub'), { recursive: true });
  const f = path.join(base, 'plain/sub/n.md');
  fs.writeFileSync(f, 'n');
  fs.writeFileSync(path.join(base, 'plain/sub/other.md'), 'o');
  assert.deepStrictEqual(resolveScope(f, { OBSIDIAN_VAULT_PATH: path.join(base, 'plain') }), { root: path.join(base, 'plain'), only: null });
  assert.deepStrictEqual(resolveScope(f, {}), { root: path.join(base, 'plain/sub'), only: 'n.md' });
  assert.deepStrictEqual(resolveScope(path.dirname(f), {}), { root: path.join(base, 'plain/sub'), only: null });
});

test('CLI: OK line with the path, exit 0; failure says STOP, exit 1; bad use exit 2', (t) => {
  const { base, vault, store } = setup(t);
  const env = { ...process.env, OVA_SNAPSHOT_DIR: store };
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { env, encoding: 'utf8' });
  const ok = run('take', vault, '--skill', 'inbox-sort');
  assert.strictEqual(ok.status, 0, ok.stderr);
  const m = ok.stdout.match(/^OK snapshot (.+)$/m);
  assert.ok(m && fs.existsSync(path.join(m[1], 'Projects/b.md')), ok.stdout);
  const bad = run('take', path.join(base, 'nope'), '--skill', 'inbox-sort');
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stdout, /^STOP: /m);
  assert.strictEqual(run('take').status, 2);
  assert.match(run('list', vault).stdout, /inbox-sort/);
});

// CI runs on macOS only, so the copy path of Linux and Windows is exercised through a seam.
test('the Node copy path (Linux, Windows) saves content, modification time, links and empty folders', { skip: !POSIX }, (t) => {
  const { vault, take } = setup(t);
  const f = path.join(vault, 'Projects/b.md');
  fs.utimesSync(f, 1672570800, 1672570800);
  fs.mkdirSync(path.join(vault, 'Empty folder'));
  fs.symlinkSync('b.md', path.join(vault, 'Projects/link.md'));
  const s = take({ platform: 'linux' });
  assert.strictEqual(fs.readFileSync(path.join(s.path, 'Projects/b.md'), 'utf8'), 'b\n');
  assert.strictEqual(fs.statSync(path.join(s.path, 'Projects/b.md')).mtimeMs, 1672570800000);
  assert.strictEqual(fs.readlinkSync(path.join(s.path, 'Projects/link.md')), 'b.md');
  assert.ok(fs.existsSync(path.join(s.path, 'Empty folder')));
  assert.strictEqual(s.files, 6); // links are not counted
});

test('a snapshot whose bytes changed at the same size is not reused', (t) => {
  const { take } = setup(t);
  const a = take();
  fs.writeFileSync(path.join(a.path, 'Projects/b.md'), 'X\n');
  const b = take();
  assert.strictEqual(b.reused, false);
  assert.strictEqual(fs.readFileSync(path.join(b.path, 'Projects/b.md'), 'utf8'), 'b\n');
});

test('a change in a hidden note counts, also when it is the only file', (t) => {
  const { base, store, put, take } = setup(t);
  put('.draft.md', 'one');
  take();
  put('.draft.md', 'two');
  assert.strictEqual(take().reused, false);
  const dir = path.join(base, 'plain');
  fs.mkdirSync(dir);
  const one = () => takeSnapshot(dir, { only: '.d.md', storeDir: store, skill: 'test' });
  fs.writeFileSync(path.join(dir, '.d.md'), 'one');
  one();
  fs.writeFileSync(path.join(dir, '.d.md'), 'two');
  assert.strictEqual(fs.readFileSync(path.join(one().path, '.d.md'), 'utf8'), 'two');
});

test('a note that appears during the copy is in the snapshot; a vault that never rests stops the run', (t) => {
  const { vault, store, put, take } = setup(t);
  let once = true;
  const s = take({ afterCopy: () => { if (once) { once = false; put('late.md', 'late'); } } });
  assert.strictEqual(fs.readFileSync(path.join(s.path, 'late.md'), 'utf8'), 'late');
  const had = listSnapshots(vault, store).length;
  let n = 0;
  put('Projects/b.md', 'changed'); // otherwise the last snapshot is reused and nothing is copied
  assert.throws(() => take({ afterCopy: () => put(`n${n++}.md`, 'n') || true }), /keeps changing/);
  assert.strictEqual(listSnapshots(vault, store).length, had);
});

test('a half copy left by a killed run goes after a day; a fresh one stays', (t) => {
  const { put, take } = setup(t);
  const dir = path.dirname(path.dirname(take().path));
  const name = (ms) => `.partial-${new Date(ms).toISOString().replace(/[-:.]/g, '')}-abcdef`;
  const old = path.join(dir, name(Date.now() - 2 * 86400000));
  const fresh = path.join(dir, name(Date.now() - 60000));
  for (const d of [old, fresh]) { fs.mkdirSync(path.join(d, 'vault'), { recursive: true }); }
  put('Projects/b.md', 'changed');
  take();
  assert.ok(!fs.existsSync(old));
  assert.ok(fs.existsSync(fresh));
});

test('without fs.statfsSync (Node before 18.15) the copy is still taken', (t) => {
  const { take } = setup(t);
  const real = fs.statfsSync;
  fs.statfsSync = undefined;
  t.after(() => { fs.statfsSync = real; });
  assert.ok(fs.existsSync(take({ clone: false }).path));
});

test('an unreadable old snapshot does not stop the run, a new one is taken', { skip: !POSIX || process.getuid() === 0 }, (t) => {
  const { take } = setup(t);
  const a = take();
  fs.chmodSync(path.join(a.path, 'Projects/b.md'), 0o000);
  const b = take();
  assert.strictEqual(b.reused, false);
  fs.chmodSync(path.join(b.path, 'Projects'), 0o000);
  assert.strictEqual(take().reused, false);
});
