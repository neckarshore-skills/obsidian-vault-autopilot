'use strict';
// The Node writers take the snapshot in code: no caller, model or human, can skip it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SKILLS = path.resolve(__dirname, '../../skills');
const { listSnapshots } = require('../../scripts/vault-snapshot.js');

function setup(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ova-snapw-')));
  const prev = process.env.OVA_SNAPSHOT_DIR;
  process.env.OVA_SNAPSHOT_DIR = path.join(base, 'store');
  t.after(() => {
    if (prev === undefined) delete process.env.OVA_SNAPSHOT_DIR; else process.env.OVA_SNAPSHOT_DIR = prev;
    fs.rmSync(base, { recursive: true, force: true });
  });
  const vault = path.join(base, 'v');
  fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
  const note = path.join(vault, 'n.md');
  fs.writeFileSync(note, '---\ntags:\n  - oldtag\n---\nText​ here\n');
  const snaps = () => listSnapshots(vault, process.env.OVA_SNAPSHOT_DIR);
  const blockStore = () => { process.env.OVA_SNAPSHOT_DIR = path.join(vault, 'inside'); };
  return { vault, note, snaps, blockStore, original: fs.readFileSync(note, 'utf8') };
}

const writers = {
  'ai-paste-cleanup': (v, write) => require(path.join(SKILLS, 'ai-paste-cleanup/scripts/clean.js')).cleanPath(v, { write }),
  'tag-manage': (v, write) => require(path.join(SKILLS, 'tag-manage/scripts/cli.js')).applyToVault(v, [{ type: 'rename', from: 'oldtag', to: 'NewTag' }], { write }),
  'tag-organize': (v, write) => require(path.join(SKILLS, 'tag-organize/scripts/cli.js')).applyToVault(v, [{ type: 'rename', from: 'oldtag', to: 'NewTag' }], { write }),
};

for (const [name, run] of Object.entries(writers)) {
  test(`${name}: a write takes a snapshot holding the old content`, (t) => {
    const { vault, note, snaps, original } = setup(t);
    run(vault, true);
    assert.notStrictEqual(fs.readFileSync(note, 'utf8'), original, 'the writer wrote nothing, the test proves nothing');
    assert.strictEqual(snaps().length, 1);
    assert.strictEqual(fs.readFileSync(path.join(snaps()[0].path, 'n.md'), 'utf8'), original);
  });
  test(`${name}: a preview takes none`, (t) => {
    const { vault, snaps } = setup(t);
    run(vault, false);
    assert.strictEqual(snaps().length, 0);
  });
  test(`${name}: no snapshot, no write`, (t) => {
    const { vault, note, blockStore, original } = setup(t);
    blockStore();
    assert.throws(() => run(vault, true), /snapshot/i);
    assert.strictEqual(fs.readFileSync(note, 'utf8'), original);
  });
}

test('tag-manage set-report-dir: changing an existing config note takes a snapshot', (t) => {
  const { vault, snaps } = setup(t);
  const cfg = path.join(vault, 'Tag Manage Config.md');
  const text = '# mine\n\n```json\n{}\n```\n';
  fs.writeFileSync(cfg, text);
  require(path.join(SKILLS, 'tag-manage/scripts/report-home.js')).setReportDir(vault, 'Reports');
  assert.notStrictEqual(fs.readFileSync(cfg, 'utf8'), text);
  assert.strictEqual(fs.readFileSync(path.join(snaps()[0].path, 'Tag Manage Config.md'), 'utf8'), text);
});

test('skill-library-sync: a run that removes a note keeps it in the snapshot; no snapshot, no write', (t) => {
  const { vault, snaps, blockStore } = setup(t);
  const { applyPlan } = require(path.join(SKILLS, 'skill-library-sync/scripts/cli.js'));
  const { renderNote } = require(path.join(SKILLS, 'skill-library-sync/scripts/render.js'));
  const lib = path.join(vault, 'Lib');
  fs.mkdirSync(lib);
  fs.writeFileSync(path.join(vault, '_vault-autopilot-config.md'), '```yaml\nskill_library:\n  library_path: "Lib"\n```');
  const gone = path.join(lib, 'Skill \u2013 gone.md');
  const body = renderNote({ name: 'gone', suffix: '', description: 'd', herkunft: 'extern', ort: '/gone', plugin: '',
    status: 'referenz', created: '2026-07-05 15:45', lastModified: '2026-07-05 15:45' }, '');
  fs.writeFileSync(gone, body);
  const run = () => applyPlan(vault, { write: true, inventory: [{ name: 'alpha', herkunft: 'eigen', ort: '/a', plugin: '', description: 'd' }] });
  const store = process.env.OVA_SNAPSHOT_DIR;
  blockStore();
  assert.throws(run, /snapshot/i);
  assert.strictEqual(fs.readFileSync(gone, 'utf8'), body);
  process.env.OVA_SNAPSHOT_DIR = store;
  run();
  assert.ok(!fs.existsSync(gone), 'the run removed nothing, the test proves nothing');
  assert.strictEqual(fs.readFileSync(path.join(snaps()[0].path, 'Lib', path.basename(gone)), 'utf8'), body);
});
