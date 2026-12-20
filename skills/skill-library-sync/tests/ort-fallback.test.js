'use strict';
// Writers snapshot the vault first; keep the tests' snapshots out of the real store.
process.env.OVA_SNAPSHOT_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'ova-snapstore-'));
{ const store = process.env.OVA_SNAPSHOT_DIR; process.on('exit', () => require('node:fs').rmSync(store, { recursive: true, force: true })); }
// #98: a skill the library already carries under a different herkunft must be
// matched by its recorded location, not created a second time.
//
// The inventory gives every source_roots skill the herkunft `org-plugin`, and
// the library matches by (name, herkunft). A hand-filed note such as
// `Projekt-lokal/Skill – ogc-reply (projekt-lokal).md` therefore found no
// partner: it fell to the retirement path (held back there by #92's ort check)
// and the same skill appeared in `created`, so apply --write added a duplicate.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { diffLibrary } = require('../scripts/diff.js');

const inv = (name, herkunft, ort) => ({ name, herkunft, ort, plugin: '', description: 'd' });
const note = (name, suffix, ort, herkunft = suffix) => ({
  title: suffix ? `Skill – ${name} (${suffix})` : `Skill – ${name}`,
  name, suffix, frontmatter: { ort, herkunft, status: 'aktiv' },
});

test('#98: a note filed under another herkunft is matched by ort, not duplicated', () => {
  const n = note('ogc-reply', 'projekt-lokal', '/r/ogc-autopilot/skills/ogc-reply');
  const d = diffLibrary([inv('ogc-reply', 'org-plugin', '/r/ogc-autopilot/skills/ogc-reply')], [n]);
  assert.strictEqual(d.created.length, 0, 'no second note for a skill the library already has');
  assert.strictEqual(d.retired.length, 0, 'the existing note is claimed, not sent to retirement');
  assert.strictEqual(d.unchanged.length, 1);
  assert.strictEqual(d.unchanged[0].note, n);
});

test('#98: the matched entry takes the note\'s herkunft and suffix, so nothing rewrites the user\'s filing', () => {
  const n = note('ogc-triage', 'projekt-lokal', '/r/skills/ogc-triage');
  const d = diffLibrary([inv('ogc-triage', 'org-plugin', '/r/skills/ogc-triage')], [n]);
  assert.strictEqual(d.unchanged[0].herkunft, 'projekt-lokal');
  assert.strictEqual(d.unchanged[0].suffix, 'projekt-lokal');
});

test('#98: ort is compared the way the retirement check reads it (~ expanded, trailing slash ignored)', () => {
  const abs = path.join(os.homedir(), 'r', 'skills', 'ogc-reply');
  const d = diffLibrary(
    [inv('ogc-reply', 'org-plugin', abs)],
    [note('ogc-reply', 'projekt-lokal', '~/r/skills/ogc-reply/')]);
  assert.strictEqual(d.created.length, 0);
  assert.strictEqual(d.retired.length, 0);
  assert.strictEqual(d.unchanged.length, 1, 'a matched note is unchanged, so no write touches it');
});

test('#98: a different ort is still a different skill (the fallback does not loosen identity)', () => {
  const d = diffLibrary([inv('x', 'org-plugin', '/a')], [note('x', 'projekt-lokal', '/b')]);
  assert.strictEqual(d.created.length, 1);
  assert.strictEqual(d.retired.length, 1);
});

test('#98: two notes for one skill at one ort are surfaced as a conflict, never guessed', () => {
  const a = note('y', 'projekt-lokal', '/r/y');
  const b = note('y', 'extern', '/r/y');
  const d = diffLibrary([inv('y', 'org-plugin', '/r/y')], [a, b]);
  assert.strictEqual(d.created.length, 0, 'creating would add a third note');
  assert.strictEqual(d.retired.length, 0, 'neither note is retired on ambiguous data');
  assert.strictEqual(d.unchanged.length, 0);
  const c = d.conflicts.filter((k) => k.kind === 'ambiguous-ort-match');
  assert.strictEqual(c.length, 1);
  assert.deepStrictEqual(new Set(c[0].detail.notes), new Set([a, b]));
});

test('#98: a direct (name, herkunft) match is never taken away by the ort fallback, in either inventory order', () => {
  // `z (eigen)` matches its entry directly. The org-plugin entry shares the
  // eigen note's ort, but that note is already claimed; the fallback may only
  // look at notes nothing else claimed.
  const eigenNote = note('z', 'eigen', '/same');
  const entries = [inv('z', 'eigen', '/same'), inv('z', 'org-plugin', '/same')];
  for (const order of [entries, [...entries].reverse()]) {
    const d = diffLibrary(order, [eigenNote]);
    const claimedBy = [...d.unchanged, ...d.relocated].filter((e) => e.note === eigenNote);
    assert.strictEqual(claimedBy.length, 1, 'one note, one claimant');
    assert.strictEqual(claimedBy[0].herkunft, 'eigen');
  }
});

test('#98: every note still lands in exactly one bucket', () => {
  const notes = [
    note('ogc-reply', 'projekt-lokal', '/r/ogc-reply'),
    note('y', 'projekt-lokal', '/r/y'), note('y', 'extern', '/r/y'),
    note('gone', '', '/gone'),
  ];
  const d = diffLibrary(
    [inv('ogc-reply', 'org-plugin', '/r/ogc-reply'), inv('y', 'org-plugin', '/r/y')], notes);
  const seen = [
    ...d.unchanged.map((e) => e.note), ...d.relocated.map((e) => e.note), ...d.retired,
    ...d.conflicts.flatMap((c) => c.detail.notes || []),
  ];
  assert.strictEqual(seen.length, notes.length);
  assert.strictEqual(new Set(seen).size, notes.length);
});

test('#98 apply --write: no second file, and the hand-filed note is left byte-for-byte as it was', () => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-ort-home-'));
  const { applyPlan } = require('../scripts/cli.js');
  const { renderNote } = require('../scripts/render.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-ort-'));
  const vault = path.join(root, 'vault');
  const lib = path.join(vault, 'Library', 'Skill Library');
  const sub = path.join(lib, 'Projekt-lokal');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(vault, '_vault-autopilot-config.md'),
    ['```yaml', 'skill_library:', '  library_path: "Library/Skill Library"', '```'].join('\n'));
  const ort = path.join(root, 'ogc-autopilot', 'skills', 'ogc-reply');
  const body = renderNote({
    name: 'ogc-reply', suffix: 'projekt-lokal', description: 'd', herkunft: 'projekt-lokal', ort,
    plugin: '', status: 'aktiv', created: '2026-07-05 15:45', lastModified: '2026-07-05 15:45',
  }, '\n\nVon Hand abgelegt.\n');
  const file = path.join(sub, 'Skill – ogc-reply (projekt-lokal).md');
  fs.writeFileSync(file, body);

  applyPlan(vault, { write: true, inventory: [inv('ogc-reply', 'org-plugin', ort)] });

  const all = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.startsWith('Skill')) all.push(p);
  } };
  walk(lib);
  assert.deepStrictEqual(all, [file], 'exactly the one hand-filed note, nothing beside it');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), body);
});

test('#98: a whitespace-only ort never matches (it would resolve to the working directory)', () => {
  const d = diffLibrary(
    [inv('z', 'org-plugin', process.cwd())],
    [note('z', 'projekt-lokal', '   ')]);
  assert.strictEqual(d.unchanged.length, 0, 'a blank ort is no evidence of location');
  assert.strictEqual(d.created.length, 1);
});
