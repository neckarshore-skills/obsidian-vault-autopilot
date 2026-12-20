'use strict';
// Writers snapshot the vault first; keep the tests' snapshots out of the real store.
process.env.OVA_SNAPSHOT_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'ova-snapstore-'));
{ const store = process.env.OVA_SNAPSHOT_DIR; process.on('exit', () => require('node:fs').rmSync(store, { recursive: true, force: true })); }
// The in-code guard in OVA's own Node writers: a plan that would break a parseable note's
// frontmatter writes nothing; a note that was already invalid stays the user's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyToVault } = require('../../skills/tag-manage/scripts/cli.js');
const { cleanPath } = require('../../skills/ai-paste-cleanup/scripts/clean.js');
const { assertWritable, FrontmatterWriteError } = require('../../scripts/lib/frontmatter-check.js');
// Each writer loads its own bundled copy of the check (issue #148), so its error class is that copy's.
const TagManageError = require('../../skills/tag-manage/scripts/lib/frontmatter-check.js').FrontmatterWriteError;
const PasteCleanupError = require('../../skills/ai-paste-cleanup/scripts/lib/frontmatter-check.js').FrontmatterWriteError;

const VALID = "---\ntitle: 'Ok: quoted'\ntags:\n  - A\n---\n\nBody\n";
const BROKEN_BY_WRITE = '---\ntitle: Ok: unquoted\ntags:\n  - A\n---\n\nBody\n';
const ALREADY_INVALID = '---\ntitle: Old: unquoted\n---\n\nBody\n';

function vault(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ova-writers-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

test('assertWritable: refuses breaking a valid note or writing a new invalid one; allows pre-existing invalid', () => {
  assert.throws(() => assertWritable('n.md', VALID, BROKEN_BY_WRITE), FrontmatterWriteError);
  assert.throws(() => assertWritable('n.md', null, BROKEN_BY_WRITE), FrontmatterWriteError);
  assert.doesNotThrow(() => assertWritable('n.md', VALID, VALID.replace('Body', 'Body 2')));
  assert.doesNotThrow(() => assertWritable('n.md', ALREADY_INVALID, ALREADY_INVALID + 'more\n'));
});

test('tag-manage applyToVault: a transform that breaks frontmatter aborts the whole batch before any write', () => {
  const dir = vault({ 'a.md': VALID, 'b.md': VALID });
  const transform = (text) => ({ text: text.replace("'Ok: quoted'", 'Ok: unquoted'), changed: true });
  assert.throws(() => applyToVault(dir, [], { write: true, transform }), TagManageError);
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), VALID);
  assert.equal(fs.readFileSync(path.join(dir, 'b.md'), 'utf8'), VALID);
});

test('ai-paste-cleanup cleanPath: a transform that breaks frontmatter writes nothing', () => {
  const dir = vault({ 'a.md': VALID });
  const transform = (text) => ({ text: text.replace("'Ok: quoted'", 'Ok: unquoted'), changed: true, perRule: {} });
  assert.throws(() => cleanPath(dir, { write: true, transform }), PasteCleanupError);
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), VALID);
});

test('ai-paste-cleanup cleanPath: a body-only change on an already-invalid note still goes through', () => {
  const dir = vault({ 'a.md': ALREADY_INVALID });
  const transform = (text) => ({ text: text.replace('Body', 'Body cleaned'), changed: true, perRule: {} });
  cleanPath(dir, { write: true, transform });
  assert.match(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), /Body cleaned/);
});
