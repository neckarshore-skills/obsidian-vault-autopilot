'use strict';
// Writers snapshot the vault first; keep the tests' snapshots out of the real store.
process.env.OVA_SNAPSHOT_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'ova-snapstore-'));
{ const store = process.env.OVA_SNAPSHOT_DIR; process.on('exit', () => require('node:fs').rmSync(store, { recursive: true, force: true })); }
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeFindings } = require('../scripts/cli.js');

const RESULT = {
  created: ['/v/a.md'], relocated: [], moved: ['/v/Entfallen/b.md'],
  renamed: ['Skill – c (eigen)'], unchanged: 12, conflicts: [],
};

test('the ledger lands at the documented path', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find-'));
  const out = writeFindings(v, RESULT, { now: new Date('2026-08-26T12:00:00Z') });
  assert.strictEqual(out, path.join(v, '_vault-autopilot', 'findings', '2026-08-26-skill-library-sync.md'));
  assert.ok(fs.existsSync(out));
});

test('the ledger carries the machine schema, not title/description/tags', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find2-'));
  const text = fs.readFileSync(writeFindings(v, RESULT, { now: new Date('2026-08-26T12:00:00Z') }), 'utf8');
  assert.match(text, /^date: 2026-08-26$/m);
  assert.match(text, /^skill: skill-library-sync$/m);
  assert.match(text, /^counts:$/m);
  assert.doesNotMatch(text, /^description:/m);
});

test('a second run on the same day appends rather than overwrites', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find3-'));
  const now = new Date('2026-08-26T12:00:00Z');
  writeFindings(v, RESULT, { now });
  const out = writeFindings(v, { ...RESULT, unchanged: 99 }, { now });
  const text = fs.readFileSync(out, 'utf8');
  assert.match(text, /unchanged: 12/);
  assert.match(text, /unchanged: 99/);
});

// --- Extension: the conflicts channel (RULING, overrides the brief) ---

test('a conflict is named in the ledger, not silently dropped', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find4-'));
  const result = {
    ...RESULT,
    conflicts: [{ kind: 'unstammable-note-typo-guard', detail: { path: '/v/library/broken.md', missing: ['title'] } }],
  };
  const text = fs.readFileSync(writeFindings(v, result, { now: new Date('2026-08-26T12:00:00Z') }), 'utf8');
  assert.match(text, /^  conflicts: 1$/m);
  assert.match(text, /unstammable-note-typo-guard/);
  assert.match(text, /\/v\/library\/broken\.md/);
});

test('a conflict whose detail lacks the rendered field does not print "undefined"', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find5-'));
  const result = {
    ...RESULT,
    conflicts: [{ kind: 'mystery-kind', detail: {} }, { kind: 'no-detail-at-all' }],
  };
  const text = fs.readFileSync(writeFindings(v, result, { now: new Date('2026-08-26T12:00:00Z') }), 'utf8');
  assert.doesNotMatch(text, /undefined/);
  assert.match(text, /mystery-kind/);
  assert.match(text, /no-detail-at-all/);
});

test('a zero-conflict run still renders a conflicts count of 0', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find6-'));
  const text = fs.readFileSync(writeFindings(v, RESULT, { now: new Date('2026-08-26T12:00:00Z') }), 'utf8');
  assert.match(text, /^  conflicts: 0$/m);
});

// --- Fix round 1 findings ---

// FINDING 1a: an unrecognized conflict kind -- one describeConflict has no
// dedicated branch for, and whose detail has no field in the locator chain
// (path/from/to/title) -- must still render its detail, not just the bare
// kind. The old fallback (JSON.stringify(c.detail), unguarded) printed this
// correctly but crashed on a missing detail; the naive fix (locator-only,
// bare kind otherwise) lost this case entirely.
test('an unrecognized conflict kind with an unmatched detail field renders via JSON.stringify', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find7-'));
  const result = { ...RESULT, conflicts: [{ kind: 'future-kind', detail: { source: '/v/y.md' } }] };
  const text = fs.readFileSync(writeFindings(v, result, { now: new Date('2026-08-26T12:00:00Z') }), 'utf8');
  assert.match(text, /future-kind/);
  assert.match(text, /\/v\/y\.md/);
  assert.doesNotMatch(text, /undefined/);
});

// FINDING 1b: unstampable-note's `missing` field is the diagnosis of WHY the
// note was refused (apply.test.js:473,504 confirm it is load-bearing for
// this kind). A locator match on `detail.path` alone drops it -- the ledger
// must still surface `missing`.
test('unstampable-note renders both the path and the missing field', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find8-'));
  const result = {
    ...RESULT,
    conflicts: [{ kind: 'unstampable-note', detail: { path: '/v/library/broken.md', missing: 'status' } }],
  };
  const text = fs.readFileSync(writeFindings(v, result, { now: new Date('2026-08-26T12:00:00Z') }), 'utf8');
  assert.match(text, /unstampable-note/);
  assert.match(text, /\/v\/library\/broken\.md/);
  assert.match(text, /missing: status/);
});

// FINDING 2: append must be structural (fs.appendFileSync), not a
// read-whole-file/rewrite-whole-file shape resting on a blanket try/catch.
// A visible symptom of the old shape: run it three times on the same day
// and the header must appear exactly once -- a rewrite-based bug that
// silently re-triggers "first run today" would duplicate it.
test('three runs on the same day still carry exactly one frontmatter header', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find9-'));
  const now = new Date('2026-08-26T12:00:00Z');
  writeFindings(v, RESULT, { now });
  writeFindings(v, RESULT, { now });
  const out = writeFindings(v, RESULT, { now });
  const text = fs.readFileSync(out, 'utf8');
  const headerCount = (text.match(/^---$/gm) || []).length;
  assert.strictEqual(headerCount, 2, 'exactly one --- ... --- frontmatter block, not one per run');
  assert.strictEqual((text.match(/## Run/g) || []).length, 3);
});

// RULING 4a (task-10): the run heading is `## Run HH:MM` per
// references/findings-file.md -- the date is already carried in the
// frontmatter, so it must not be repeated in the heading.
test('the run heading is HH:MM, not a repeated date', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find10-'));
  const text = fs.readFileSync(writeFindings(v, RESULT, { now: new Date('2026-08-26T12:34:00') }), 'utf8');
  assert.match(text, /^## Run 12:34$/m);
  assert.doesNotMatch(text, /## Run 2026-08-26/);
});

// FIX (round 1, Finding 2): the ledger used to read `result.written.length`
// for its `created:` count, which merged create-kind and relocate-kind
// writes into one number labelled "created". A mixed batch must render both
// counts separately -- created must not include what was actually relocated.
test('the ledger reports created and relocated as two distinct counts', () => {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'sls-find11-'));
  const result = {
    ...RESULT,
    created: ['/v/lib/Eigene Skills/Skill – a.md'],
    relocated: ['/v/lib/Eigene Skills/Skill – b.md', '/v/lib/Externe Plugins/Skill – c.md'],
  };
  const text = fs.readFileSync(writeFindings(v, result, { now: new Date('2026-08-26T12:00:00Z') }), 'utf8');
  assert.match(text, /^  created: 1$/m);
  assert.match(text, /^  relocated: 2$/m);
});
