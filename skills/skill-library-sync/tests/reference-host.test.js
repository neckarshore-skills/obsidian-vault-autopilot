'use strict';
// Writers snapshot the vault first; keep the tests' snapshots out of the real store.
process.env.OVA_SNAPSHOT_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'ova-snapstore-'));
{ const store = process.env.OVA_SNAPSHOT_DIR; process.on('exit', () => require('node:fs').rmSync(store, { recursive: true, force: true })); }
// Issue #126: the inventory is the running machine's. A library applied from
// one Mac and synced to another is rebuilt in that Mac's picture by a single
// confirmed --write there (measured 2026-11-29 on the M5: 26 create, 48 retire,
// and the retire cap let it through). `reference_host` in the config names the
// one machine allowed to write; everywhere else scan, diff and the preview run
// and --write refuses with nothing written.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-host-home-'));

const { applyPlan, main, WrongHostError, renderApplyPreview } = require('../scripts/cli.js');
const { loadConfig, readSection } = require('../scripts/config.js');
const { currentHost, sameHost } = require('../scripts/host.js');

const INVENTORY = [{ name: 'alpha', herkunft: 'eigen', ort: '/alpha', plugin: '', description: 'd' }];

function vaultFixture(referenceHost) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-host-'));
  const vault = path.join(root, 'vault');
  const lib = path.join(vault, 'Library', 'Skill Library');
  fs.mkdirSync(lib, { recursive: true });
  const lines = ['```yaml', 'skill_library:', '  library_path: "Library/Skill Library"'];
  if (referenceHost !== undefined) lines.push(`  reference_host: "${referenceHost}"`);
  lines.push('```');
  fs.writeFileSync(path.join(vault, '_vault-autopilot-config.md'), lines.join('\n'));
  return { vault, lib };
}

test('reference_host is read from the config, absent means empty', () => {
  assert.strictEqual(readSection('```yaml\nskill_library:\n  reference_host: "M2mini"\n```').referenceHost, 'M2mini');
  const f = vaultFixture();
  assert.strictEqual(loadConfig(f.vault).referenceHost, '');
});

test('--write on another host refuses and writes nothing', () => {
  const f = vaultFixture('M2mini');
  assert.throws(
    () => applyPlan(f.vault, { write: true, inventory: INVENTORY, host: 'M5air' }),
    (err) => err instanceof WrongHostError && /M2mini/.test(err.message) && /M5air/.test(err.message),
  );
  assert.deepStrictEqual(fs.readdirSync(f.lib), []);
  assert.ok(!fs.existsSync(path.join(f.vault, '_vault-autopilot', 'findings')), 'no ledger written');
});

test('--write on the reference host runs', () => {
  const f = vaultFixture('M2mini');
  const result = applyPlan(f.vault, { write: true, inventory: INVENTORY, host: 'M2mini' });
  assert.strictEqual(result.created.length, 1);
});

test('host names compare without regard to case', () => {
  assert.ok(sameHost('M2mini', 'm2MINI'));
  assert.ok(!sameHost('M2mini', 'M5air'));
  const f = vaultFixture('m2mini');
  assert.doesNotThrow(() => applyPlan(f.vault, { write: true, inventory: INVENTORY, host: 'M2mini' }));
});

test('without reference_host any host may write (one-machine users)', () => {
  const f = vaultFixture();
  const result = applyPlan(f.vault, { write: true, inventory: INVENTORY, host: 'anything' });
  assert.strictEqual(result.created.length, 1);
});

test('the preview runs on another host and says --write would refuse', () => {
  const f = vaultFixture('M2mini');
  const preview = applyPlan(f.vault, { write: false, inventory: INVENTORY, host: 'M5air' });
  const text = renderApplyPreview(preview);
  assert.match(text, /reference host: M2mini/);
  assert.match(text, /M5air/);
  assert.match(text, /--write refuses/);
});

test('the CLI exits 2 for a wrong host', () => {
  const f = vaultFixture('definitely-not-this-machine-126');
  const errWrite = process.stderr.write;
  let stderr = '';
  process.stderr.write = (s) => { stderr += s; return true; };
  try {
    assert.strictEqual(main(['apply', f.vault, '--write']), 2);
  } finally {
    process.stderr.write = errWrite;
  }
  assert.match(stderr, /definitely-not-this-machine-126/);
});

test('currentHost returns a non-empty name', () => {
  assert.ok(typeof currentHost() === 'string' && currentHost().length > 0);
});

test('diff names the reference host and this machine', () => {
  const f = vaultFixture('definitely-not-this-machine-126');
  const outWrite = process.stdout.write;
  let stdout = '';
  process.stdout.write = (s) => { stdout += s; return true; };
  try {
    assert.strictEqual(main(['diff', f.vault]), 0);
  } finally {
    process.stdout.write = outWrite;
  }
  assert.match(stdout, /reference host: definitely-not-this-machine-126 \(this machine: .+\) -- --write refuses here/);
});

test('scan names the reference host and this machine (CodeRabbit on #127)', () => {
  const f = vaultFixture('definitely-not-this-machine-126');
  const outWrite = process.stdout.write;
  let stdout = '';
  process.stdout.write = (s) => { stdout += s; return true; };
  try {
    assert.strictEqual(main(['scan', f.vault]), 0);
  } finally {
    process.stdout.write = outWrite;
  }
  assert.match(stdout, /reference host: definitely-not-this-machine-126 \(this machine: .+\) -- --write refuses here/);
});

test('the host is checked before the inventory is read (CodeRabbit on #127)', () => {
  const f = vaultFixture('M2mini');
  const plugins = path.join(process.env.HOME, '.claude', 'plugins');
  fs.mkdirSync(plugins, { recursive: true });
  const manifest = path.join(plugins, 'installed_plugins.json');
  fs.writeFileSync(manifest, 'null');
  try {
    assert.throws(() => applyPlan(f.vault, { write: true, host: 'M5air' }), (err) => err instanceof WrongHostError);
  } finally {
    fs.rmSync(manifest);
  }
});
