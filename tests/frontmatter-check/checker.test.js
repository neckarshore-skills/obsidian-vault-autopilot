'use strict';
// Checker and writer-rule tests. Every fixture is synthetic: one per defect class measured
// in a real vault on 2026-12-09, never a copy of a real note.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkNote, quoteValue } = require('../../scripts/lib/frontmatter-check.js');

const note = (fm) => `---\n${fm}\n---\n\n# Body\n`;
const ok = (fm) => assert.equal(checkNote(note(fm)).ok, true, `expected valid:\n${fm}`);
const bad = (fm) => assert.equal(checkNote(note(fm)).ok, false, `expected invalid:\n${fm}`);

test('defect classes from the 2026-05-01 property runs are rejected', () => {
  bad('title: Dossier: Example GmbH');                  // colon-space in a plain value
  bad('title: **Bold heading**');                        // leading * (read as an alias)
  bad("description: 'A team's weekly review'"); // undoubled apostrophe
  bad('title: [Checklist: launch](https://example.com)'); // markdown link parsed as a list
  bad('description: Overview — three areas: A, B, C');   // colon-space mid-sentence
  bad('created: 2025-12-06tags:');                       // lost line break, trailing colon
});

test('other measured defect classes are rejected', () => {
  bad('"title:" Reply to a request');                   // quoted key without a colon after it
  bad('description: "Tagline: it\\\'s fine"');            // invalid escape \' in double quotes
  bad('related: ["[[Note A, "[[Note B]]"]');              // unclosed quote inside brackets
  bad('tags:\n  - a\n -b, \n - c');                       // list at a second indent
  bad("title: 'never closes\nstatus: draft");             // quote never closes
  bad('a: [x, y\nb: c');                                  // bracket never closes (continuation not indented)
  bad('title:\tvalue\n\tstatus: draft');                  // tab indentation
  bad('title: x\nplain line without a key');              // stray line
  bad('title: %percent');                                 // reserved indicator
  bad('title: @handle');
  bad('title: `code`');
  bad('title: - dash');
  bad('title: !custom tag');
});

test('valid frontmatter shapes are accepted', () => {
  ok('title: Plain title');
  ok("title: 'Dossier: Example GmbH'");
  ok("description: 'A team''s weekly review'");
  ok('title: "Double: quoted \\"inner\\""');
  ok('created: 2024-06-15\nmodified: 2026-04-13 10:20');
  ok('tags:\n  - Finance\n  - Quarterly');
  ok('tags:\n- indentless\n- list\ntitle: after');
  ok('tags: [a, b, c]');
  ok('up: [[Parent Note]]');
  ok('related: ["[[Note A]]", "[[Note B]]"]');
  ok('description: |\n  line one: with colon\n  line two');
  ok('description: >-\n  folded: text\n  more');
  ok('"description": Standard quoted key');
  ok('"created:": 2024-03-14');                           // shape beta parses (yaml-sanity flags it)
  ok('title: a#b and a - b and http://x.y');
  ok('title: value # a comment');
  ok('nested:\n  - - inner\n    - list');
  ok('obj:\n  key: value\n  other: 1');
  ok('count: 12\nflag: true\nempty:');
  ok('title: Long value\n  continued on the next line');
  ok('anchor: &a value\nref: *a');
});

test('notes without frontmatter pass, unclosed frontmatter fails', () => {
  assert.equal(checkNote('# Just a body\n').ok, true);
  assert.equal(checkNote('---\ntitle: x\n\n# never closed\n').ok, false);
  // frontmatter: true, so a fence detection that skipped BOM or CRLF notes would fail here.
  assert.deepEqual(checkNote('﻿---\ntitle: BOM\n---\n'), { ok: true, frontmatter: true });
  assert.deepEqual(checkNote('---\r\ntitle: CRLF\r\n---\r\n'), { ok: true, frontmatter: true });
  assert.deepEqual(checkNote('# Just a body\n'), { ok: true, frontmatter: false });
});

test('the reported line is the 1-based file line of the defect', () => {
  const r = checkNote('---\ntitle: fine\ndescription: bad: value\n---\n');
  assert.equal(r.ok, false);
  assert.equal(r.line, 3);
});

test('quoteValue: every free-text value it produces parses and round-trips its text', () => {
  const samples = [
    'Dossier: Example GmbH', '**Bold heading**', "A team's weekly review", "'already quoted'",
    '[Link: x](https://example.com)', 'a # not a comment', '- dash', '@handle', '%pct', '`code`',
    'Tagline: "inner" and \\backslash', '', 'emoji ✓ and umlauts äöü', "it''s doubled already",
  ];
  for (const s of samples) {
    const q = quoteValue(s);
    assert.equal(checkNote(note(`title: ${q}`)).ok, true, `quoted value must parse: ${q}`);
    assert.ok(q.startsWith("'") && q.endsWith("'"));
    assert.equal(q.slice(1, -1).replace(/''/g, "'"), s);   // single-quote unescape restores the text
  }
});

test('quoteValue collapses line breaks and control characters to one space', () => {
  assert.equal(quoteValue('line one\nline two'), "'line one line two'");
  assert.equal(quoteValue('a\r\n\tb'), "'a b'");
});

// CodeRabbit review on #133, each case confirmed against PyYAML 6.0.3 on 2026-12-10.
test('escapes: hex digits after \\x, \\u, \\U are checked, in values and in quoted keys', () => {
  bad('description: "\\xQZ"');
  bad('description: "\\u12G4"');
  ok('description: "\\x41"');
  ok('description: "\\U0001F600"');
  bad('"bad\\q": value');
});
test('flow collections: an empty entry is rejected, a trailing comma and compact quoted keys are not', () => {
  bad('tags: [a,, b]');
  ok('tags: [a, b,]');
  ok('related: {"name":"alpha"}');
});
test('a comment inside a multi-line flow collection is valid', () => {
  ok('related: [A, # keep\n  B]');
});
test('a quoted key in a mapping inside a block list is a mapping', () => {
  ok('items:\n  - "name": alpha');
});
test('a block scalar with an explicit indentation indicator keeps that indent', () => {
  ok('description: |2\n    indented\n  second: text');
});

// Duplicate keys. PyYAML accepts them silently (last one wins), so the calibration against
// PyYAML did not cover them; references/yaml-sanity.md classes them as defects, and a
// recipe (c) that misses a quoted key ("description":) appends a second one.
test('a key that appears twice in one mapping is rejected, quoted or plain', () => {
  bad('description: a\n"description": b');
  bad("'title': a\ntitle: b");
  bad('tags:\n  - a\ntags:\n  - b');
  bad('description: same\ndescription: same');
  const r = checkNote(note('title: a\nstatus: x\n"title": b'));
  assert.match(r.reason, /duplicate key "title"/);
});
test('the same key in two different mappings is fine', () => {
  ok('a:\n  x: 1\nb:\n  x: 2');
  ok('items:\n  - name: a\n  - name: b');
  ok('"description": only once');
});
