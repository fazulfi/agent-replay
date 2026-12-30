# Agent Replay Engineering Guide

## Product

Agent Replay is a Step Code plugin. Step 5 uses MCP tools to create checkpoints,
explain diffs, and restore one file after user confirmation.

## Non-negotiables

- Local-only. No cloud sync, account, payment, or outbound network calls.
- Never persist secrets. Sensitive paths/content are excluded and
  non-restorable.
- Restore is destructive: safety checkpoint, conflict check, journal, `fsync`,
  and verification are mandatory.
- Fail closed on unsupported Windows path types, corrupted data, or missing
  encryption support.
- Do not claim runtime success without command output, logs, and screenshots.

## Layout

- `server/` — MCP server, storage, snapshot, diff, restore, web UI.
- `skills/agent-replay/SKILL.md` — teaches Step 5 when and how to call tools.
- `commands/replay.md` — `/replay` prompt.
- `tests/red/` — destructive-path tests written before restore implementation.
- `docs/` — plan, megaprompt, build queue, evidence.

## Validation

```bash
npm install
npm run build
npm test
npm run smoke
npm run package
```
