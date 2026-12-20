'use strict';
// Writers snapshot the vault first; keep the tests' snapshots out of the real store.
process.env.OVA_SNAPSHOT_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'ova-snapstore-'));
{ const store = process.env.OVA_SNAPSHOT_DIR; process.on('exit', () => require('node:fs').rmSync(store, { recursive: true, force: true })); }
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { suggestReportDir } = require('../scripts/report-home.js');

function tmpVault(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tagm-rh-'));
  for (const [rel, text] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text, 'utf8');
  }
  return dir;
}

test('suggestReportDir: Meta folder present -> recommends Meta/Tag Management', () => {
  const v = tmpVault({ 'Meta/x.md': 'x\n', 'Notes/y.md': 'y\n' });
  const r = suggestReportDir(v);
  assert.equal(r.recommended, 'Meta/Tag Management');
  assert.equal(r.candidates[0].relpath, 'Meta/Tag Management');
});

test('suggestReportDir: no Meta, admin-like dir -> recommends <dir>/Tag Management', () => {
  const v = tmpVault({ 'System/x.md': 'x\n' });
  assert.equal(suggestReportDir(v).recommended, 'System/Tag Management');
});

test('suggestReportDir: bare vault -> root fallback Tag Management', () => {
  const v = tmpVault({ 'note.md': 'x\n' });
  assert.equal(suggestReportDir(v).recommended, 'Tag Management');
});

test('suggestReportDir: existing tag-management folder is a continuity alternative, not the default', () => {
  const v = tmpVault({ 'Area/Tag Management for Obsidian/old.md': 'x\n', 'Meta/z.md': 'z\n' });
  const r = suggestReportDir(v);
  assert.equal(r.recommended, 'Meta/Tag Management'); // fresh wins
  const cont = r.candidates.find((c) => c.exists === true);
  assert.ok(cont && /Tag Management for Obsidian/.test(cont.relpath), 'continuity option surfaced');
});

const { setReportDir } = require('../scripts/report-home.js');

test('setReportDir: creates Tag Manage Config.md when absent', () => {
  const v = tmpVault({ 'a.md': 'x\n' });
  const r = setReportDir(v, 'Meta/Tag Management');
  assert.equal(r.created, true);
  const txt = fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8');
  assert.match(txt, /```json[\s\S]*"reportDir": "Meta\/Tag Management"[\s\S]*```/);
});

test('setReportDir: updates reportDir but preserves existing brands', () => {
  const v = tmpVault({ 'Tag Manage Config.md': '# cfg\n\n```json\n{\n  "brands": { "mcp": "MCP" }\n}\n```\n' });
  setReportDir(v, 'Meta/TM');
  const cfg = require('../scripts/config.js').extractJsonFence(
    fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8'));
  assert.equal(cfg.reportDir, 'Meta/TM');
  assert.equal(cfg.brands.mcp, 'MCP'); // preserved
});

test('setReportDir: is idempotent', () => {
  const v = tmpVault({ 'a.md': 'x\n' });
  setReportDir(v, 'Meta/TM');
  const once = fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8');
  setReportDir(v, 'Meta/TM');
  assert.equal(fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8'), once);
});

test('setReportDir: rejects absolute and .. paths, writes nothing', () => {
  const v = tmpVault({ 'a.md': 'x\n' });
  assert.throws(() => setReportDir(v, '/etc/evil'), /vault-relative|absolute/);
  assert.throws(() => setReportDir(v, '../outside'), /escape|\.\./);
  assert.equal(fs.existsSync(path.join(v, 'Tag Manage Config.md')), false);
});

const { spawnSync } = require('node:child_process');
const CLI = path.join(__dirname, '..', 'scripts', 'cli.js');

test('CLI suggest-report-dir: prints ranked JSON', () => {
  const v = tmpVault({ 'Meta/x.md': 'x\n' });
  const r = spawnSync('node', [CLI, 'suggest-report-dir', v], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.recommended, 'Meta/Tag Management');
});

test('CLI set-report-dir: writes the config note', () => {
  const v = tmpVault({ 'a.md': 'x\n' });
  const r = spawnSync('node', [CLI, 'set-report-dir', v, 'Meta/Tag Management'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8'), /"reportDir": "Meta\/Tag Management"/);
});

const { runAudit, applyToVault } = require('../scripts/cli.js');
const DEFAULTS = path.join(__dirname, '..', 'references', 'tag-overrides.default.json');

test('runAudit: creates a not-yet-existing report dir instead of aborting', () => {
  const v = tmpVault({ 'a.md': '---\ntags:\n  - ai\n---\nx\n' });
  const rd = path.join(v, 'Meta', 'Tag Management'); // does NOT exist yet
  const out = runAudit(v, { date: '2026-06-21', defaultsPath: DEFAULTS, configText: null, reportDirAbs: rd });
  assert.ok(fs.existsSync(out.reportPath), 'report written into the auto-created dir');
});

test('applyToVault: a report artifact inside reportDirAbs is left byte-identical', () => {
  const reportName = '2026-06-21 Tag Analysis Report - Vault-wide.md';
  const v = tmpVault({
    'note.md': '---\ntags:\n  - ai\n---\n#ai body\n',
    // report fixture carries an `ai` tag so the op WOULD rewrite it without the exclusion
    // (a `1`-only fixture would stay byte-identical regardless — a false-green test).
    [`Meta/Tag Management/${reportName}`]: '---\ntags:\n  - ai\n---\nSay apply #1, #3 or skip #2\n',
  });
  const rd = path.join(v, 'Meta', 'Tag Management');
  const reportFull = path.join(rd, reportName);
  const before = fs.readFileSync(reportFull, 'utf8');
  applyToVault(v, [{ type: 'rename', from: 'ai', to: 'ML' }], { write: true, reportDirAbs: rd });
  assert.equal(fs.readFileSync(reportFull, 'utf8'), before, 'report note must not be rewritten by apply');
  assert.equal(fs.readFileSync(path.join(v, 'note.md'), 'utf8'), '---\ntags:\n  - ML\n---\n#ML body\n');
});

test('setReportDir: a $-bearing preserved value is not corrupted by replace substitution', () => {
  const v = tmpVault({ 'Tag Manage Config.md': '# cfg\n\n```json\n{\n  "brands": { "x": "A$&B$$C" }\n}\n```\n' });
  setReportDir(v, 'Meta/TM');
  const txt = fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8');
  assert.equal((txt.match(/```json/g) || []).length, 1, 'exactly one json fence');
  const cfg = require('../scripts/config.js').extractJsonFence(txt);
  assert.equal(cfg.reportDir, 'Meta/TM');
  assert.equal(cfg.brands.x, 'A$&B$$C', 'brand value preserved verbatim');
});

test('setReportDir: throws on an existing but unparseable json fence (surface, not mask)', () => {
  const v = tmpVault({ 'Tag Manage Config.md': '# cfg\n\n```json\n{ not valid json }\n```\n' });
  assert.throws(() => setReportDir(v, 'Meta/TM'), /unparseable/);
});

// --- setHierarchy: persist an approved cluster into the config note ----------
const { setHierarchy } = require('../scripts/report-home.js');

test('setHierarchy: creates Tag Manage Config.md when absent, with the cluster', () => {
  const v = tmpVault({ 'a.md': 'x\n' });
  const r = setHierarchy(v, 'Investing', ['DayTrading', 'SwingTrading']);
  assert.equal(r.created, true);
  const cfg = require('../scripts/config.js').extractJsonFence(
    fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8'));
  assert.deepEqual(cfg.hierarchy, { Investing: ['DayTrading', 'SwingTrading'] });
});

test('setHierarchy: updates an existing config note, preserving reportDir + brands', () => {
  const v = tmpVault({ 'Tag Manage Config.md': '# cfg\n\n```json\n{\n  "reportDir": "Meta/TM",\n  "brands": { "mcp": "MCP" }\n}\n```\n' });
  setHierarchy(v, 'Investing', ['DayTrading']);
  const cfg = require('../scripts/config.js').extractJsonFence(
    fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8'));
  assert.equal(cfg.reportDir, 'Meta/TM');
  assert.equal(cfg.brands.mcp, 'MCP');
  assert.deepEqual(cfg.hierarchy, { Investing: ['DayTrading'] });
});

test('setHierarchy: refuses to persist an invalid cluster (throws, writes nothing)', () => {
  const v = tmpVault({ 'a.md': 'x\n' });
  assert.throws(() => setHierarchy(v, 'Investing', ['Day Trading']), /invalid|Day Trading/i);
  assert.equal(fs.existsSync(path.join(v, 'Tag Manage Config.md')), false);
});

test('CLI set-hierarchy: writes the hierarchy cluster into the config note', () => {
  const v = tmpVault({ 'a.md': 'x\n' });
  const r = spawnSync('node', [CLI, 'set-hierarchy', v, '--parent', 'Investing', '--children', 'DayTrading,SwingTrading'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const cfg = require('../scripts/config.js').extractJsonFence(
    fs.readFileSync(path.join(v, 'Tag Manage Config.md'), 'utf8'));
  assert.deepEqual(cfg.hierarchy, { Investing: ['DayTrading', 'SwingTrading'] });
});

// The reportDir read back from the vault's config note is checked again on read, not only
// when setReportDir writes it: a hand-edited or synced config must not point outside the vault.
const { resolveConfigReportDir } = require('../scripts/report-home.js');

test('resolveConfigReportDir: a vault-relative dir resolves inside the vault', () => {
  const v = tmpVault({ 'x.md': 'x\n' });
  assert.equal(resolveConfigReportDir(v, 'Meta/Tag Management'), path.join(v, 'Meta/Tag Management'));
});

test('resolveConfigReportDir: refuses .., absolute paths and a symlink that leaves the vault', () => {
  const v = tmpVault({ 'x.md': 'x\n' });
  assert.throws(() => resolveConfigReportDir(v, '../outside'), /must not escape/);
  assert.throws(() => resolveConfigReportDir(v, 'a/../../outside'), /must not escape/);
  assert.throws(() => resolveConfigReportDir(v, '/tmp/outside'), /vault-relative/);
  const away = fs.mkdtempSync(path.join(os.tmpdir(), 'tagm-away-'));
  fs.symlinkSync(away, path.join(v, 'link'));
  assert.throws(() => resolveConfigReportDir(v, 'link/reports'), /outside the vault/);
  // A dangling link counts too: its target may be created later, outside the vault.
  fs.symlinkSync(path.join(away, 'missing'), path.join(v, 'dang'));
  assert.throws(() => resolveConfigReportDir(v, 'dang'), /outside the vault|dangling/);
  // A dangling link whose target runs through another link inside the vault that points away.
  fs.symlinkSync(away, path.join(v, 'hop'));
  fs.symlinkSync(path.join(v, 'hop', 'missing'), path.join(v, 'dang2'));
  assert.throws(() => resolveConfigReportDir(v, 'dang2'), /outside the vault|dangling/);
  fs.symlinkSync(path.join(v, 'missing-inside'), path.join(v, 'dang3'));
  assert.throws(() => resolveConfigReportDir(v, 'dang3/reports'), /dangling/);
});

test('audit: a config note whose reportDir leaves the vault writes nothing outside it', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagm-parent-'));
  const v = path.join(parent, 'vault');
  fs.mkdirSync(v);
  fs.writeFileSync(path.join(v, 'a.md'), '---\ntags:\n  - A\n---\nx\n');
  fs.writeFileSync(path.join(v, 'Tag Manage Config.md'), '# Tag Manage Config\n\n```json\n{"reportDir": "../escaped"}\n```\n');
  const cli = path.join(__dirname, '..', 'scripts', 'cli.js');
  const r = spawnSync('node', [cli, 'audit', v, '--date', '2026-12-11'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'audit must refuse');
  assert.match(r.stderr, /escaped/);
  assert.equal(fs.existsSync(path.join(parent, 'escaped')), false);
});
