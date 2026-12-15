'use strict';
// Frontmatter parse check for Obsidian notes. Node built-ins only (no npm, no PyYAML).
//
// What this is: a strict checker for the YAML subset that Obsidian frontmatter uses
// (block mappings, block sequences, plain / single-quoted / double-quoted scalars,
// flow collections, block scalars). It rejects the defect classes that make a note's
// frontmatter unparseable: a ": " or a trailing ":" inside a plain value, a value that
// starts with a reserved indicator (* ! % @ ` - ? :), an undoubled apostrophe inside a
// single-quoted value, an invalid escape inside a double-quoted value, an unclosed
// quote or bracket, text after a closed quote or bracket, a line that is neither a key,
// a list item nor a continuation, and tab indentation.
//
// What this is NOT: a full YAML validator. It was calibrated against PyYAML on a real
// vault (see docs in references/yaml-edits.md, "Post-write parse check"). A note it
// accepts can in rare cases still be rejected by a full parser; a note it rejects is
// one a full parser rejects too, on every case measured.

const VALID_DQ_ESCAPES = new Set(['0', 'a', 'b', 't', '\t', 'n', 'v', 'f', 'r', 'e', ' ', '"', '/', '\\', 'N', '_', 'L', 'P', 'x', 'u', 'U']);
const STD_TAGS = /^!!(str|int|float|bool|null|timestamp|seq|map|binary|omap|pairs|set)(\s|$)/;

function splitLines(text) {
  return text.replace(/^﻿/, '').split(/\r?\n/);
}

// Returns { lines, start, end } where lines[start..end) are the frontmatter lines and
// start/end are 0-based file line indexes; null when there is no frontmatter.
// Returns { unclosed: true } when line 0 is --- and no closing --- exists.
function extractFrontmatter(text) {
  const lines = splitLines(text);
  if (lines.length === 0 || lines[0].trimEnd() !== '---') return null;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === '---') return { lines, start: 1, end: i };
  }
  return { lines, unclosed: true };
}

class FmError extends Error {
  constructor(lineIdx, reason) { super(reason); this.lineIdx = lineIdx; this.reason = reason; }
}

// Scan a quoted scalar starting at text[pos] (a quote char). Returns the index just past
// the closing quote, or -1 when the quote does not close in this text.
function scanQuoted(text, pos, onBadEscape) {
  const q = text[pos];
  let i = pos + 1;
  while (i < text.length) {
    const c = text[i];
    if (q === "'") {
      if (c === "'") {
        if (text[i + 1] === "'") { i += 2; continue; }
        return i + 1;
      }
    } else {
      if (c === '\\') {
        const n = text[i + 1];
        if (n === undefined) { i += 1; continue; } // escaped line break, continues on next line
        if (!VALID_DQ_ESCAPES.has(n)) onBadEscape(n);
        const hexLen = n === 'x' ? 2 : n === 'u' ? 4 : n === 'U' ? 8 : 0;
        if (hexLen) {
          const hex = text.slice(i + 2, i + 2 + hexLen);
          if (hex.length !== hexLen || !/^[0-9A-Fa-f]+$/.test(hex)) onBadEscape(n + hex);
          i += 2 + hexLen; continue;
        }
        i += 2; continue;
      }
      if (c === '"') return i + 1;
    }
    i++;
  }
  return -1;
}

// After a closed quoted scalar or flow collection, only whitespace or a comment may follow.
function assertTailEmpty(rest, lineIdx, what) {
  const t = rest.replace(/^[ \t]+/, '');
  if (t === '' || t.startsWith('#')) return;
  throw new FmError(lineIdx, `text after a closed ${what}: "${t.slice(0, 40)}"`);
}

// Find the end of a plain key on a line: the first ':' followed by space/tab or end of line.
function findKeyColon(s) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === ':' && (i + 1 === s.length || s[i + 1] === ' ' || s[i + 1] === '\t')) return i;
    if (s[i] === '#' && i > 0 && (s[i - 1] === ' ' || s[i - 1] === '\t')) return -1;
  }
  return -1;
}

function stripComment(s) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '#' && (i === 0 || s[i - 1] === ' ' || s[i - 1] === '\t')) return s.slice(0, i);
  }
  return s;
}

function checkFrontmatterLines(fm, base) {
  // fm: array of frontmatter lines; base: 0-based file index of fm[0].
  const anchors = new Set();
  const stack = []; // { type: 'map'|'seq', indent }
  let pendingParent = null; // indent of a key/item whose value is on the following lines
  let cont = null; // open multi-line construct: { kind, minIndent, ... }

  const L = (i) => base + i;

  for (let i = 0; i < fm.length; i++) {
    const raw = fm[i];
    if (/^\s*$/.test(raw)) { if (cont && cont.kind === 'plain') continue; continue; }
    const indentMatch = raw.match(/^[ \t]*/)[0];
    if (indentMatch.includes('\t') && !(cont && (cont.kind === 'dq' || cont.kind === 'sq' || cont.kind === 'block'))) {
      throw new FmError(L(i), 'tab used for indentation');
    }
    const indent = indentMatch.length;
    const content = raw.slice(indent);

    // Continuations of multi-line constructs.
    if (cont) {
      if (cont.kind === 'block') {
        if (cont.contentIndent === undefined && indent > cont.parentIndent) { cont.contentIndent = indent; continue; }
        if (cont.contentIndent !== undefined && indent >= cont.contentIndent) continue;
        cont = null;
      } else if (cont.kind === 'sq' || cont.kind === 'dq') {
        const end = scanQuoted((cont.kind === 'sq' ? "'" : '"') + content, 0, (n) => { throw new FmError(L(i), `invalid escape \\${n} in a double-quoted value`); });
        if (end === -1) continue;
        const rest = content.slice(end - 1);
        cont = null;
        assertTailEmpty(rest, L(i), 'quoted value');
        continue;
      } else if (cont.kind === 'flow') {
        if (indent <= cont.parentIndent) throw new FmError(L(i), 'bracket continues on a line that is not indented');
        cont.buf += ' ' + stripFlowComment(content);
        const r = scanFlow(cont.buf, 0, L(i), anchors);
        if (r === -1) continue;
        assertTailEmpty(cont.buf.slice(r), L(i), 'bracket');
        cont = null;
        continue;
      } else if (cont.kind === 'plain') {
        if (indent > cont.parentIndent) {
          if (content[0] === '#') { cont.commented = true; continue; }
          if (cont.commented) throw new FmError(L(i), 'value continues after a comment');
          const c = stripComment(content).trimEnd();
          if (c.length < content.trimEnd().length) cont.commented = true;
          if (findKeyColon(c) !== -1 || c.endsWith(':')) {
            throw new FmError(L(i), 'mapping inside a plain value (": " or trailing ":" in a value continued on this line)');
          }
          continue;
        }
        cont = null;
      }
    }

    if (content.startsWith('#')) continue;

    // Close deeper blocks.
    while (stack.length && stack[stack.length - 1].indent > indent) stack.pop();
    const top = stack[stack.length - 1];

    const isSeqItem = content === '-' || content.startsWith('- ') || content.startsWith('-\t');
    if (isSeqItem) {
      if (top && top.type === 'seq' && top.indent === indent) {
        // sibling item
      } else if (pendingParent !== null && indent >= pendingParent.indent && (indent > pendingParent.indent || pendingParent.type === 'map')) {
        stack.push({ type: 'seq', indent });
      } else {
        throw new FmError(L(i), 'list item at an unexpected indent');
      }
      pendingParent = null;
      let after = content.slice(1);
      let lead = after.match(/^[ \t]*/)[0].length;
      let itemText = after.slice(lead);
      let itemIndent = indent + 1 + lead;
      let owner = indent;
      // "- - x": a sequence nested inside a sequence item.
      while (itemText === '-' || itemText.startsWith('- ') || itemText.startsWith('-\t')) {
        stack.push({ type: 'seq', indent: itemIndent });
        const base = itemIndent;
        owner = base;
        after = itemText.slice(1);
        lead = after.match(/^[ \t]*/)[0].length;
        itemText = after.slice(lead);
        itemIndent = base + 1 + lead;
      }
      if (itemText === '' || itemText.startsWith('#')) { pendingParent = { indent: owner, type: 'seq' }; continue; }
      cont = handleNode(itemText, itemIndent, owner, i, true);
      continue;
    }

    // Mapping line?
    const keyEnd = parseKey(content, L(i));
    if (keyEnd === -1) {
      if (!top && i === firstContentLine(fm) && content[0] === '{') {
        cont = handleValue(content, indent, -1, i);
        continue;
      }
      if (pendingParent !== null && indent > pendingParent.indent) {
        // value of the previous key, written on its own line
        const ownerIndent = pendingParent.indent;
        pendingParent = null;
        cont = handleValue(content, indent, ownerIndent, i);
        continue;
      }
      throw new FmError(L(i), `not a key, list item or continuation: "${content.slice(0, 40)}"`);
    }
    if (top && top.type === 'map' && top.indent === indent) {
      // sibling key
    } else if (top && top.type === 'seq' && top.indent === indent && stack.length >= 2 && stack[stack.length - 2].type === 'map' && stack[stack.length - 2].indent === indent) {
      stack.pop(); // indentless sequence ends, back to its map
    } else if (!top && i === firstContentLine(fm)) {
      stack.push({ type: 'map', indent });
    } else if (pendingParent !== null && indent > pendingParent.indent) {
      stack.push({ type: 'map', indent });
    } else {
      throw new FmError(L(i), 'key at an unexpected indent');
    }
    pendingParent = null;
    registerKey(stack[stack.length - 1], content, keyEnd, i);
    let rest = content.slice(keyEnd + 1);
    const lead = rest.match(/^[ \t]*/)[0].length;
    rest = rest.slice(lead);
    if (rest === '' || rest.startsWith('#')) { pendingParent = { indent, type: 'map' }; continue; }
    cont = handleValue(rest, indent + keyEnd + 1 + lead, indent, i);
  }

  if (cont) {
    if (cont.kind === 'sq' || cont.kind === 'dq') throw new FmError(L(fm.length - 1), 'quoted value never closes');
    if (cont.kind === 'flow') throw new FmError(L(fm.length - 1), 'bracket never closes');
  }

  // Inner helpers close over state.
  // A key may appear once per mapping. "k":, 'k': and k: are the same key. PyYAML accepts
  // a duplicate silently (the last one wins), references/yaml-sanity.md treats it as a
  // defect, and Obsidian's handling of it is unmeasured: so the checker rejects it.
  function registerKey(map, content, keyEnd, i) {
    if (!map || map.type !== 'map') return;
    if (!map.keys) map.keys = new Map();
    const name = keyName(content, keyEnd);
    if (map.keys.has(name)) {
      throw new FmError(L(i), `duplicate key "${name}" (first on line ${map.keys.get(name) + 1})`);
    }
    map.keys.set(name, L(i));
  }

  function handleNode(text, col, parentIndent, i, inSeq) {
    // A list item's content may be a nested mapping "k: v".
    // A quoted scalar followed by ':' is a key ("name": alpha); parseKey returns -1 for a
    // standalone quoted item, so quotes need no exclusion here.
    if (inSeq && parseKey(text, L(i)) !== -1 && !/^[[{]/.test(text)) {
      const k = parseKey(text, L(i));
      stack.push({ type: 'map', indent: col });
      registerKey(stack[stack.length - 1], text, k, i);
      let rest = text.slice(k + 1);
      const lead = rest.match(/^[ \t]*/)[0].length;
      rest = rest.slice(lead);
      if (rest === '' || rest.startsWith('#')) { pendingParent = { indent: col, type: 'map' }; return null; }
      return handleValue(rest, col + k + 1 + lead, col, i);
    }
    return handleValue(text, col, parentIndent, i);
  }

  function handleValue(text, col, parentIndent, i) {
    let v = text;
    // Anchors and standard tags may prefix a value.
    for (;;) {
      if (v.startsWith('&')) {
        const m = v.match(/^&([^\s,[\]{}]+)(\s+|$)/);
        if (!m) throw new FmError(L(i), 'malformed anchor');
        anchors.add(m[1]);
        v = v.slice(m[0].length);
        if (v === '' || v.startsWith('#')) { pendingParent = { indent: parentIndent, type: 'map' }; return null; }
        continue;
      }
      if (v.startsWith('!')) {
        const m = v.match(STD_TAGS);
        if (!m) throw new FmError(L(i), `value starts with "!" (an unknown YAML tag): "${v.slice(0, 30)}"`);
        v = v.slice(m[0].length).replace(/^[ \t]+/, '');
        continue;
      }
      break;
    }
    const c0 = v[0];
    if (c0 === '"' || c0 === "'") {
      const end = scanQuoted(v, 0, (n) => { throw new FmError(L(i), `invalid escape \\${n} in a double-quoted value`); });
      if (end === -1) return { kind: c0 === "'" ? 'sq' : 'dq' };
      assertTailEmpty(v.slice(end), L(i), 'quoted value');
      return null;
    }
    if (c0 === '[' || c0 === '{') {
      v = stripFlowComment(v);
      const r = scanFlow(v, 0, L(i), anchors);
      if (r === -1) return { kind: 'flow', buf: v, parentIndent };
      assertTailEmpty(v.slice(r), L(i), 'bracket');
      return null;
    }
    if (c0 === '|' || c0 === '>') {
      const hdr = stripComment(v).trimEnd();
      if (!/^[|>][+-]?[0-9]?$|^[|>][0-9][+-]$/.test(hdr)) throw new FmError(L(i), `malformed block scalar header "${hdr}"`);
      // An explicit indentation indicator (|2) fixes the content indent relative to the
      // parent; only without one is the indent inferred from the first content line.
      const digit = hdr.match(/[1-9]/);
      return { kind: 'block', parentIndent, contentIndent: digit ? Math.max(parentIndent, 0) + Number(digit[0]) : undefined };
    }
    if (c0 === '*') {
      const m = v.match(/^\*([^\s,[\]{}]+)/);
      if (!m || !anchors.has(m[1])) throw new FmError(L(i), `value starts with "*" (read as a YAML alias): "${v.slice(0, 30)}"`);
      assertTailEmpty(v.slice(m[0].length), L(i), 'alias');
      return null;
    }
    if (c0 === '%' || c0 === '@' || c0 === '`') throw new FmError(L(i), `value starts with the reserved character "${c0}"`);
    if ((c0 === '-' || c0 === '?' || c0 === ':') && (v.length === 1 || v[1] === ' ' || v[1] === '\t')) {
      throw new FmError(L(i), `value starts with "${c0} "`);
    }
    if (c0 === ',' || c0 === ']' || c0 === '}') throw new FmError(L(i), `value starts with "${c0}"`);
    const body = stripComment(v).trimEnd();
    checkPlain(body, L(i));
    return { kind: 'plain', parentIndent, commented: body.length < v.trimEnd().length };
  }
}

function firstContentLine(fm) {
  for (let k = 0; k < fm.length; k++) if (!/^\s*$/.test(fm[k]) && !/^\s*#/.test(fm[k])) return k;
  return -1;
}

// The key text of a mapping line, unquoted: 'it''s' -> it's, "k" -> k. Escapes inside a
// double-quoted key are left as written; a key that differs only by an escape is not
// matched as the same key (a gap, and a rare shape for a frontmatter key).
function keyName(content, keyEnd) {
  const q = content[0];
  if (q === '"' || q === "'") {
    const end = scanQuoted(content, 0, () => {});
    const inner = content.slice(1, end - 1);
    return q === "'" ? inner.replace(/''/g, "'") : inner;
  }
  return stripComment(content).slice(0, keyEnd).trimEnd();
}

function checkPlain(s, lineIdx) {
  if (findKeyColon(s) !== -1) throw new FmError(lineIdx, `": " inside an unquoted value: "${s.slice(0, 50)}"`);
}

// Parse a key at the start of `content`; returns the index of its ':' or -1 if the line
// is not a mapping entry.
function parseKey(content, lineIdx) {
  const c0 = content[0];
  if (c0 === '"' || c0 === "'") {
    const end = scanQuoted(content, 0, (n) => { throw new FmError(lineIdx, `invalid escape \\${n} in a double-quoted key`); });
    if (end === -1) return -1;
    const m = content.slice(end).match(/^[ \t]*:(?=[ \t]|$)/);
    if (!m) return -1;
    return end + m[0].length - 1;
  }
  if (c0 === '[' || c0 === '{' || c0 === '#') return -1;
  const s = stripComment(content);
  return findKeyColon(s);
}

// Scan a flow collection starting at s[pos] ('[' or '{'). Returns index past the matching
// close, or -1 when it does not close within s. Throws on malformed content.
function scanFlow(s, pos, lineIdx, anchors) {
  const stack = [];
  let i = pos;
  let expectItem = true;
  let prev = null; // last token: 'open' | 'comma' | 'colon' | 'item'
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '[' || c === '{') { stack.push(c); i++; expectItem = true; prev = 'open'; continue; }
    if (c === ']' || c === '}') {
      const open = stack.pop();
      if ((c === ']' && open !== '[') || (c === '}' && open !== '{')) throw new FmError(lineIdx, `mismatched "${c}"`);
      i++;
      expectItem = false;
      prev = 'item';
      if (stack.length === 0) return i;
      continue;
    }
    if (c === ',') {
      // [a,, b] and [, a] have an empty entry; [a, b,] (trailing comma) is valid.
      if (prev === 'comma' || prev === 'open') throw new FmError(lineIdx, 'empty entry between commas inside brackets');
      i++; expectItem = true; prev = 'comma'; continue;
    }
    if (c === ':' && (s[i + 1] === ' ' || s[i + 1] === ',' || s[i + 1] === ']' || s[i + 1] === '}' || i + 1 === s.length)) { i++; expectItem = true; prev = 'colon'; continue; }
    if (c === '#' && (s[i - 1] === ' ' || s[i - 1] === '\t')) throw new FmError(lineIdx, 'comment inside brackets');
    if (!expectItem) throw new FmError(lineIdx, `expected "," or a closing bracket, found "${s.slice(i, i + 20)}"`);
    if (c === '"' || c === "'") {
      const end = scanQuoted(s, i, (n) => { throw new FmError(lineIdx, `invalid escape \\${n} in a double-quoted value`); });
      if (end === -1) return -1;
      i = end;
      expectItem = false;
      prev = 'item';
      // {"name":"alpha"}: after a quoted key the ':' needs no following space.
      if (s[i] === ':') { i++; expectItem = true; prev = 'colon'; }
      continue;
    }
    if (c === '*' || c === '!' || c === '%' || c === '@' || c === '`' || c === '|' || c === '>') {
      if (c === '*') {
        const m = s.slice(i).match(/^\*([^\s,[\]{}]+)/);
        if (m && anchors.has(m[1])) { i += m[0].length; expectItem = false; prev = 'item'; continue; }
      }
      throw new FmError(lineIdx, `item inside brackets starts with "${c}"`);
    }
    // plain scalar inside a flow: runs until , [ ] { } or ": "
    let j = i;
    while (j < s.length) {
      const d = s[j];
      if (d === ',' || d === '[' || d === ']' || d === '{' || d === '}') break;
      if (d === ':' && (s[j + 1] === ' ' || s[j + 1] === ',' || s[j + 1] === ']' || s[j + 1] === '}' || j + 1 === s.length)) break;
      if (d === '#' && (s[j - 1] === ' ' || s[j - 1] === '\t')) throw new FmError(lineIdx, 'comment inside brackets');
      j++;
    }
    if (s[j] === '[' || s[j] === '{') throw new FmError(lineIdx, `"${s[j]}" inside an unquoted item in brackets`);
    i = j;
    expectItem = false;
    prev = 'item';
  }
  return -1;
}

// Cut a comment off one line of a flow collection: a '#' outside quotes that starts the
// line or follows whitespace. Comments are valid between flow entries on separate lines.
function stripFlowComment(line) {
  let q = null;
  for (let k = 0; k < line.length; k++) {
    const c = line[k];
    if (q === "'") { if (c === "'") { if (line[k + 1] === "'") k++; else q = null; } continue; }
    if (q === '"') { if (c === '\\') k++; else if (c === '"') q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '#' && (k === 0 || line[k - 1] === ' ' || line[k - 1] === '\t')) return line.slice(0, k).trimEnd();
  }
  return line;
}

// Public: check a whole note's text. Returns { ok: true, frontmatter: bool } or
// { ok: false, line: <1-based file line>, reason }.
function checkNote(text) {
  const fm = extractFrontmatter(text);
  if (fm === null) return { ok: true, frontmatter: false };
  if (fm.unclosed) return { ok: false, line: 1, reason: 'frontmatter opens with --- and never closes' };
  try {
    checkFrontmatterLines(fm.lines.slice(fm.start, fm.end), fm.start);
    return { ok: true, frontmatter: true };
  } catch (e) {
    if (e instanceof FmError) return { ok: false, line: e.lineIdx + 1, reason: e.reason };
    throw e;
  }
}

// Writer rule (references/yaml-edits.md, "Quoting written values"): a free-text value a
// skill writes is single-quoted with apostrophes doubled. Line breaks and control
// characters are collapsed to one space, because a quoted line break is folded by YAML
// and would not round-trip.
function quoteValue(value) {
  const flat = String(value).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return `'${flat.replace(/'/g, "''")}'`;
}

// In-code write guard for OVA's own Node writers (enforced on that path). Refuses a write
// that would turn a parseable note (or a new file) into one whose frontmatter does not
// parse. A note that was already invalid before stays the user's: it is not refused here,
// the same rule the PostToolUse hook applies. `before` is the current content, or null.
class FrontmatterWriteError extends Error {
  constructor(file, check) {
    super(`refusing to write ${file}: its frontmatter would not parse (line ${check.line}: ${check.reason})`);
    this.name = 'FrontmatterWriteError';
    this.file = file;
    this.line = check.line;
    this.reason = check.reason;
  }
}


function assertWritable(file, before, after) {
  const next = checkNote(after);
  if (next.ok) return;
  if (typeof before === 'string' && !checkNote(before).ok) return;
  throw new FrontmatterWriteError(file, next);
}

module.exports = { checkNote, extractFrontmatter, quoteValue, assertWritable, FrontmatterWriteError };
