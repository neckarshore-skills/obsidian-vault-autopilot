#!/usr/bin/env bash
# scripts/test-stay-in-the-vault.sh
#
# Regression test for issue #146 (found 2026-12-10 in a live run inside Obsidian via
# Claudian, permission mode Auto): to judge whether a note was obsolete,
# note-quality-check called `gh pr view` on another repository because the note
# mentioned a pull request. Nothing in any SKILL.md forbade it, and with an
# auto-approving permission mode no one was asked.
#
# What it asserts:
#   A. references/stay-in-the-vault.md exists and carries the rule sentence (its one
#      home) and names the call classes it covers.
#   B. Every skills/*/SKILL.md points to it (literal token `stay-in-the-vault.md`).
#   C. No SKILL.md tells the model to make a network call itself (gh, curl, wget,
#      git fetch/pull/push/clone, WebFetch, WebSearch).
#
# Exit 0 on PASS, 1 on the first defect class with file context.
set -uo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REF="$REPO_ROOT/references/stay-in-the-vault.md"
fail=0

# A
if [ ! -f "$REF" ]; then
  echo "FAIL A: $REF missing"; fail=1
else
  grep -q "Judge a note from the vault alone" "$REF" || { echo "FAIL A: rule sentence missing in $REF"; fail=1; }
  for term in '`gh`' '`curl`' 'web' 'MCP' 'unmeasured'; do
    grep -qi -- "$term" "$REF" || { echo "FAIL A: $REF does not name $term"; fail=1; }
  done
fi

# B
n=0
for f in "$REPO_ROOT"/skills/*/SKILL.md; do
  n=$((n+1))
  grep -q "stay-in-the-vault.md" "$f" || { echo "FAIL B: ${f#$REPO_ROOT/} does not point to references/stay-in-the-vault.md"; fail=1; }
done
[ "$n" -gt 0 ] || { echo "FAIL B: no skills/*/SKILL.md found (wrong tree?)"; fail=1; }

# C
hits=$(grep -n -E '(^|[^a-z-])(gh (pr|issue|api|repo)|curl |wget |git (fetch|pull|push|clone)|WebFetch|WebSearch)' "$REPO_ROOT"/skills/*/SKILL.md || true)
[ -z "$hits" ] || { echo "FAIL C: a SKILL.md instructs a network call:"; echo "$hits"; fail=1; }

if [ "$fail" -eq 0 ]; then echo "PASS: stay-in-the-vault rule present and referenced by $n skills; no skill instructs a network call"; fi
exit "$fail"
