'use strict';
// PostToolUse hook and CLI tests, run as real processes against a temporary vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'hooks', 'check-frontmatter-hook.js');
const CLI = path.join(ROOT, 'scripts', 'check-frontmatter.js');

const BAD = '---\ntitle: Dossier: Example GmbH\n---\n\nBody\n';
const GOOD = "---\ntitle: 'Dossier: Example GmbH'\n---\n\nBody\n";

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ova-fm-')); }

function vault() {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '.obsidian'));
  return dir;
}

function runHook(payload, env = {}) {
  const e = { ...process.env, ...env };
  if (env.OBSIDIAN_VAULT_PATH === undefined) delete e.OBSIDIAN_VAULT_PATH;
  return spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env: e, encoding: 'utf8' });
}

test('hook: an invalid note written inside the vault exits 2 and names file and line on stderr', () => {
  const v = vault();
  const f = path.join(v, 'note.md');
  fs.writeFileSync(f, BAD);
  const r = runHook({ tool_name: 'Write', tool_input: { file_path: f, content: BAD }, session_id: 't1' }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /does not parse \(line 2:/);
  assert.match(r.stderr, /note\.md/);
});

test('hook: a valid note exits 0 silently', () => {
  const v = vault();
  const f = path.join(v, 'note.md');
  fs.writeFileSync(f, GOOD);
  const r = runHook({ tool_name: 'Write', tool_input: { file_path: f, content: GOOD } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
});

test('hook: a file outside $OBSIDIAN_VAULT_PATH is never checked', () => {
  const v = vault();
  const other = tmp();
  const f = path.join(other, 'README.md');
  fs.writeFileSync(f, BAD);
  const r = runHook({ tool_name: 'Write', tool_input: { file_path: f } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 0);
});

test('hook: non-markdown files are never checked', () => {
  const v = vault();
  const f = path.join(v, 'data.yaml');
  fs.writeFileSync(f, BAD);
  assert.equal(runHook({ tool_name: 'Write', tool_input: { file_path: f } }, { OBSIDIAN_VAULT_PATH: v }).status, 0);
});

test('hook: variable unset, .obsidian above the note -> checked', () => {
  const v = vault();
  fs.mkdirSync(path.join(v, 'sub'));
  const f = path.join(v, 'sub', 'note.md');
  fs.writeFileSync(f, BAD);
  assert.equal(runHook({ tool_name: 'Write', tool_input: { file_path: f } }).status, 2);
});

test('hook: variable unset, no .obsidian anywhere above -> exit 0, notice once per session', () => {
  const d = tmp();
  const f = path.join(d, 'note.md');
  fs.writeFileSync(f, BAD);
  const sid = `once-${process.pid}-${Date.now()}`;
  const a = runHook({ tool_name: 'Write', tool_input: { file_path: f }, session_id: sid });
  const b = runHook({ tool_name: 'Write', tool_input: { file_path: f }, session_id: sid });
  assert.equal(a.status, 0);
  assert.equal(b.status, 0);
  assert.match(a.stdout, /no check ran/);
  assert.equal(b.stdout, '');
});

test('hook: an Edit in the body of an already-invalid note does not nag', () => {
  const v = vault();
  const f = path.join(v, 'note.md');
  fs.writeFileSync(f, BAD.replace('Body', 'Body edited'));
  // Claude Code passes the content before the edit as tool_response.originalFile.
  const r = runHook({ tool_name: 'Edit', tool_input: { file_path: f, old_string: 'Body', new_string: 'Body edited' }, tool_response: { originalFile: BAD } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 0);
});

test('hook: an Edit that deletes text inside the frontmatter is checked (new_string empty)', () => {
  const v = vault();
  const f = path.join(v, 'note.md');
  fs.writeFileSync(f, "---\ntitle: 'Dossier: Example \n---\n\nBody\n");
  const r = runHook({ tool_name: 'Edit', tool_input: { file_path: f, old_string: "GmbH'", new_string: '' }, tool_response: { originalFile: GOOD } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 2);
});

test('hook: a folder whose name starts with two dots is inside the vault, not a parent', () => {
  const v = vault();
  fs.mkdirSync(path.join(v, '..draft'));
  const f = path.join(v, '..draft', 'note.md');
  fs.writeFileSync(f, BAD);
  const r = runHook({ tool_name: 'Write', tool_input: { file_path: f } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 2);
});

test('hook: an Edit that lands in the frontmatter is checked', () => {
  const v = vault();
  const f = path.join(v, 'note.md');
  fs.writeFileSync(f, BAD);
  const r = runHook({ tool_name: 'Edit', tool_input: { file_path: f, old_string: 'title: x', new_string: 'title: Dossier: Example GmbH' } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 2);
});

test('hook: a note that was already invalid before the write (originalFile) stays silent', () => {
  const v = vault();
  const f = path.join(v, 'note.md');
  fs.writeFileSync(f, BAD);
  const r = runHook({ tool_name: 'Write', tool_input: { file_path: f }, tool_response: { originalFile: BAD.replace('Body', 'Old') } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 0);
});

test('hook: a valid note broken by this write (originalFile valid) is reported', () => {
  const v = vault();
  const f = path.join(v, 'note.md');
  fs.writeFileSync(f, BAD);
  const r = runHook({ tool_name: 'Edit', tool_input: { file_path: f, old_string: "'Dossier: Example GmbH'", new_string: 'Dossier: Example GmbH' }, tool_response: { originalFile: GOOD } }, { OBSIDIAN_VAULT_PATH: v });
  assert.equal(r.status, 2);
});

test('hook: garbage on stdin never blocks', () => {
  const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.equal(r.status, 0);
});

test('cli: exit 0 for valid notes, 1 with one INVALID line per bad note, 2 for unreadable', () => {
  const d = tmp();
  const g = path.join(d, 'good.md');
  const b = path.join(d, 'bad.md');
  fs.writeFileSync(g, GOOD);
  fs.writeFileSync(b, BAD);
  assert.equal(spawnSync(process.execPath, [CLI, g]).status, 0);
  const r = spawnSync(process.execPath, [CLI, g, b], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim().split('\n').length, 1);
  assert.match(r.stderr, /^INVALID .*bad\.md:2:/);
  assert.equal(spawnSync(process.execPath, [CLI, path.join(d, 'missing.md')]).status, 2);
});
