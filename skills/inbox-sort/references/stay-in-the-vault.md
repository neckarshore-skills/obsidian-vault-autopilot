# Stay in the Vault

**Judge a note from the vault alone.** No skill of this plugin reaches outside the vault to decide something about a note, unless the user has said yes to that exact call in this conversation.

## Why

A skill runs with the user's full credentials: their GitHub login, their network, every MCP server they have connected. Some hosts approve tool calls on their own (Claude Code's auto modes, Claudian's "Auto"). Then nobody sees a call before it happens.

Found in a live run (issue #146): to judge whether an inbox note was obsolete, note-quality-check called `gh pr view` on another repository because the note mentioned a pull request. It was a read, and it failed only because the network was down. Nothing in the skill forbade it, and the same reasoning reaches a write as easily as a read.

## What it covers

Every call that reaches a network or a service outside the vault:

1. `gh`, `git fetch`, `git pull`, `git push`, `git clone`, and any other git remote operation.
2. `curl`, `wget`, and any other HTTP client, including from a script.
3. Web fetch and web search tools.
4. MCP servers other than the one serving this vault, such as mail, calendar, chat, GitHub or ticket systems.

Local file access outside the vault that a skill's own spec names is not covered by this rule: reads such as skill-library-sync reading a skill library folder or the plugin's own `scripts/` and `references/`, and scratch output such as obsidian-bases-generator's scan file in the temp folder. The same goes for the pre-write snapshot, which `scripts/vault-snapshot.js` writes to a local folder outside the vault. Their spec is their gate.

## What to do instead

1. Judge from what the vault holds: frontmatter, body, links, filenames, dates.
2. If the user wants a signal measured outside the vault (is this pull request merged, is this link still alive, is this event over), ask for that one call in the conversation, name it, and wait for a yes. A yes covers that call only, not the rest of the run. A call that was approved and succeeded is a measured signal and may be used like any other.
3. Without that yes, or when the approved call fails, report the signal as **unmeasured** in the preview or findings, with the reason. An unmeasured signal never counts toward Archive or Trash.
