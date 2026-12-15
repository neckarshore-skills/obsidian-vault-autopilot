#!/usr/bin/env node
'use strict';
// PostToolUse hook (Write|Edit|MultiEdit): reports a vault note whose frontmatter does not
// parse after the write. It reports and never undoes: the write has already happened.
// The skill that wrote the note restores the content it read before the write.
//
// Scope: this hook merges into every session where OVA is enabled, so it scopes itself.
// It checks a .md file only when the file lies inside $OBSIDIAN_VAULT_PATH, or, when that
// variable is unset, inside a folder that has an .obsidian directory above it. Anything
// else: exit 0 at once. Variable unset and no .obsidian folder found: exit 0 without any
// check, plus a one-time notice per session on stdout. It never checks all .md files.
//
// Not covered here: writes made through Bash (Python or Node scripts run by a skill, sed,
// heredocs). Those paths call scripts/check-frontmatter.js themselves (SKILL.md) or check
// in code before writing (OVA's Node writers).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkNote } = require('../scripts/lib/frontmatter-check.js');

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function real(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

function inside(child, parent) {
  const rel = path.relative(parent, child);
  // A parent segment is '..' itself or '../'; a name such as '..draft' is a child.
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function findObsidianRoot(file) {
  let dir = path.dirname(file);
  for (;;) {
    try { if (fs.statSync(path.join(dir, '.obsidian')).isDirectory()) return dir; } catch { /* keep walking */ }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function noticeOnce(sessionId, msg) {
  const tag = String(sessionId || 'nosession').replace(/[^A-Za-z0-9_-]/g, '');
  const marker = path.join(os.tmpdir(), `ova-fm-hook-notice-${tag}`);
  try { fs.writeFileSync(marker, '', { flag: 'wx' }); } catch { return; }
  process.stdout.write(msg + '\n');
}

function main() {
  let payload;
  try { payload = JSON.parse(readStdin() || '{}'); } catch { return 0; }
  const input = payload.tool_input || {};
  const file = input.file_path;
  if (typeof file !== 'string' || !file.toLowerCase().endsWith('.md')) return 0;

  const abs = real(file);
  const vaultVar = process.env.OBSIDIAN_VAULT_PATH;
  if (vaultVar && vaultVar.trim() !== '') {
    if (!inside(abs, real(vaultVar))) return 0;
  } else if (findObsidianRoot(abs) === null) {
    noticeOnce(payload.session_id, 'OVA frontmatter check: OBSIDIAN_VAULT_PATH is unset and no .obsidian folder sits above the written note, so no check ran. Set OBSIDIAN_VAULT_PATH to enable it.');
    return 0;
  }

  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch { return 0; }
  // Every Write and Edit is checked. An earlier version skipped Edits whose new text did not
  // appear in the frontmatter, which missed a deletion inside it (new_string ""). A body-only
  // edit on a note that was already invalid stays silent through the originalFile test below.
  const r = checkNote(text);
  if (r.ok) return 0;
  // Claude Code passes the content before the write as tool_response.originalFile (null for
  // a new file; measured on 2.1.341). A note that was already invalid before this write was
  // not broken by it: stay silent instead of nagging about a pre-existing defect.
  const original = payload.tool_response && payload.tool_response.originalFile;
  if (typeof original === 'string' && !checkNote(original).ok) return 0;
  process.stderr.write(
    `OVA frontmatter check: the frontmatter of ${file} does not parse (line ${r.line}: ${r.reason}). ` +
    'If you changed this frontmatter in this step, restore the note content you read before the write and report the note to the user. ' +
    'If it was already invalid before your write, leave it unchanged and name it to the user. ' +
    'Free-text values are written single-quoted, apostrophes doubled (references/yaml-edits.md, "Quoting written values").\n'
  );
  return 2;
}

process.exit(main());
