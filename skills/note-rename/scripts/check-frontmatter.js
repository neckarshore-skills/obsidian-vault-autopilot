#!/usr/bin/env node
'use strict';
// Post-write parse check for notes a skill has written.
// Usage: node check-frontmatter.js <note.md> [<note.md> ...]
// Exit 0: every named note parses (or has no frontmatter).
// Exit 1: at least one note's frontmatter does not parse; one line per note on stderr.
// Exit 2: usage error or unreadable file.
// Skills call this after every write batch (references/yaml-edits.md, "Post-write parse check").
const fs = require('node:fs');
const { checkNote } = require('./lib/frontmatter-check.js');

const files = process.argv.slice(2);
if (files.length === 0) {
  process.stderr.write('usage: check-frontmatter.js <note.md> [<note.md> ...]\n');
  process.exit(2);
}
let bad = 0;
let unreadable = 0;
for (const f of files) {
  let text;
  try { text = fs.readFileSync(f, 'utf8'); } catch (e) {
    process.stderr.write(`UNREADABLE ${f}: ${e.code || e.message}\n`);
    unreadable++;
    continue;
  }
  const r = checkNote(text);
  if (!r.ok) {
    process.stderr.write(`INVALID ${f}:${r.line}: ${r.reason}\n`);
    bad++;
  }
}
process.stdout.write(`checked ${files.length}, invalid ${bad}, unreadable ${unreadable}\n`);
// exitCode, not process.exit(): exit() can drop stderr still queued on a pipe, and the
// restore step reads every INVALID line.
process.exitCode = unreadable ? 2 : bad ? 1 : 0;
