#!/usr/bin/env bash
# scripts/verify-bundle.sh — run from inside a skill folder's copy:
#   bash "${CLAUDE_SKILL_DIR}/scripts/verify-bundle.sh"
#
# Checks that every file the skill needs at run time (its BUNDLE.txt) is in
# the skill's folder. A skill runs this before its first write and stops on a
# non-zero exit: without its references and scripts it would write without
# the parse check and the birthtime restore (issue #148).
#
# Exit 0: complete. Exit 1: files missing (listed). The source lives at the
# repo root; skills/<name>/scripts/verify-bundle.sh is a generated copy.
set -u
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LIST="$SKILL_DIR/BUNDLE.txt"
INSTALL_HINT="Install Obsidian Vault Autopilot as a Claude Code plugin: /plugin marketplace add neckarshore-skills/neckarshore-plugins, then /plugin install obsidian-vault-autopilot@neckarshore-ai (see the README, Installation)"

if [ ! -f "$LIST" ]; then
  echo "STOP: $LIST is missing, so this skill cannot check its own files. Do not write anything. $INSTALL_HINT"
  exit 1
fi

missing=0; n=0
while IFS= read -r f; do
  case "$f" in ''|'#'*) continue ;; esac
  n=$((n+1))
  if [ ! -f "$SKILL_DIR/$f" ]; then echo "MISSING $f"; missing=$((missing+1)); fi
done < "$LIST"

if [ "$missing" -gt 0 ]; then
  echo "STOP: $missing of $n files this skill needs are missing from $SKILL_DIR. Do not write anything. $INSTALL_HINT"
  exit 1
fi

echo "OK bundle complete ($n files)"
echo "SKILL_DIR=$SKILL_DIR"
# Plugin or copied-alone folder? Claude Code does not export CLAUDE_PLUGIN_ROOT to Bash
# (measured 2026-12-15), so the plugin layout decides: skills/<name>/ two levels below a
# root that carries the plugin manifest and the hook.
PLUGIN_ROOT="$(cd "$SKILL_DIR/../.." 2>/dev/null && pwd)"
in_plugin=0
if [ -n "${CLAUDE_PLUGIN_ROOT:-}" ]; then in_plugin=1
elif [ -f "$PLUGIN_ROOT/hooks/hooks.json" ] && grep -q '"name": *"obsidian-vault-autopilot"' "$PLUGIN_ROOT/.claude-plugin/plugin.json" 2>/dev/null; then in_plugin=1
fi
if [ "$in_plugin" -eq 0 ]; then
  echo "NOTE: not running as a Claude Code plugin. The frontmatter hook (hooks/hooks.json) is not active here; the skill's own post-write parse check is the only check."
fi
exit 0
