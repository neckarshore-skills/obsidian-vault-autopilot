'use strict';
// Writers snapshot the vault first; keep the tests' snapshots out of the real store.
process.env.OVA_SNAPSHOT_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'ova-snapstore-'));
{ const store = process.env.OVA_SNAPSHOT_DIR; process.on('exit', () => require('node:fs').rmSync(store, { recursive: true, force: true })); }
// #129: recommendation IDs are positional within ONE audit. The sidecars have fixed names
// and every audit overwrites them, while older reports stay on disk. So IDs read from an
// older report could select different operations from a newer sidecar. Every audit now
// carries a run id: printed in the report, stamped on every rec in its sidecars, and
// required by plan/apply via --run. A mismatch refuses with exit 2 and writes nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'scripts', 'cli.js');
const FIXTURE = path.join(__dirname, 'fixtures-audit');

function vaultCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tagm-run-'));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

function audit(dir, reportDir) {
  const r = spawnSync('node', [CLI, 'audit', dir, '--report-dir', reportDir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const m = r.stdout.match(/\*\*Run:\*\* `([0-9a-z-]+)`/);
  assert.ok(m, 'the report must print its run id');
  return m[1];
}

const sidecar = (reportDir) => path.join(reportDir, '.tag-manage-recommendations.json');
const recs = (reportDir) => JSON.parse(fs.readFileSync(sidecar(reportDir), 'utf8'));

test('an audit stamps its run id on every rec and prints it in the report', () => {
  const dir = vaultCopy();
  const reportDir = path.join(dir, '_reports');
  const run = audit(dir, reportDir);
  const list = recs(reportDir);
  assert.ok(list.length > 0, 'fixture must yield at least one recommendation');
  for (const r of list) assert.equal(r.run, run);
});

test('two audits get different run ids', () => {
  const dir = vaultCopy();
  const reportDir = path.join(dir, '_reports');
  assert.notEqual(audit(dir, reportDir), audit(dir, reportDir));
});

test('IDs from an older report are refused against a newer sidecar: exit 2, nothing written', () => {
  const dir = vaultCopy();
  const reportDir = path.join(dir, '_reports');
  const oldRun = audit(dir, reportDir);
  audit(dir, reportDir); // overwrites the sidecar
  const before = fs.readFileSync(path.join(dir, 'note.md'), 'utf8');
  const r = spawnSync('node', [CLI, 'apply', dir, '--from-recs', sidecar(reportDir), '--run', oldRun, '--ids', '1', '--write'], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /different audit/);
  assert.equal(fs.readFileSync(path.join(dir, 'note.md'), 'utf8'), before);
});

test('an audit sidecar without --run is refused: exit 2', () => {
  const dir = vaultCopy();
  const reportDir = path.join(dir, '_reports');
  audit(dir, reportDir);
  const r = spawnSync('node', [CLI, 'plan', dir, '--from-recs', sidecar(reportDir), '--ids', '1'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--run/);
});

test('the matching --run applies as before', () => {
  const dir = vaultCopy();
  const reportDir = path.join(dir, '_reports');
  const run = audit(dir, reportDir);
  const r = spawnSync('node', [CLI, 'plan', dir, '--from-recs', sidecar(reportDir), '--run', run, '--ids', '1'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('a hand-written sidecar without run ids still works without --run (tag-organize merges, --ops-like use)', () => {
  const dir = vaultCopy();
  const file = path.join(dir, 'recs.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 1, ops: [{ type: 'rename', from: 'research', to: 'Research' }] }]));
  const r = spawnSync('node', [CLI, 'plan', dir, '--from-recs', file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
