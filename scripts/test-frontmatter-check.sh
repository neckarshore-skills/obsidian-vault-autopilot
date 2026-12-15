#!/usr/bin/env bash
# CI bridge: runs the frontmatter-check node:test suites (checker, quoting rule, CLI,
# PostToolUse hook). Picked up by the scripts/test-*.sh loop in .github/workflows/test.yml.
# Explicit *.test.js glob: on Node v26 `node --test <dir>/` is resolved as a module.
set -euo pipefail
cd "$(dirname "$0")/.."
node --test tests/frontmatter-check/*.test.js
