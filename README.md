# mcp-write-safe

A task-manager [MCP](https://modelcontextprotocol.io) server that supports writes, safely.

[docs-search-mcp](https://github.com/JuanMiguelAbellan/docs-search-mcp) is read-only by constraint — there was
nothing to protect against because it never changes anything. A server that lets an agent create, edit, and delete
real data needs a different answer to "what stops the model from doing something destructive by mistake?". This one
has three parts:

1. **Destructive actions need `confirm: true`.** Call `delete_task` or `purge_trash` without it and nothing happens —
   the tool describes exactly what it would do and asks you to resend with `confirm: true`. An agent that is not sure
   the user actually asked for a deletion gets a dry run, not a side effect.
2. **Deletes are recoverable by default.** `delete_task` doesn't erase a task, it moves it to a trash. `restore_task`
   brings it back. The one operation that is genuinely irreversible — `purge_trash` — only works on something already
   in the trash, and still needs its own `confirm: true`.
3. **Every write is logged.** `list_audit_log` shows what changed, when, and through which tool — not an undo button,
   but enough to answer "wait, who deleted this?" after the fact.

## Tools

| Tool | Reads/writes | Notes |
|---|---|---|
| `list_tasks`, `get_task` | read | |
| `create_task`, `update_task` | write | no confirmation needed — nothing is lost |
| `delete_task` | write, destructive | needs `confirm: true`; moves to trash |
| `restore_task` | write | undoes `delete_task` |
| `list_trash` | read | |
| `purge_trash` | write, destructive | needs `confirm: true`; only on trashed tasks; cannot be undone |
| `list_audit_log` | read | every write, most recent first |

## Running it

```bash
npm install
npm run typecheck
npm test                              # 21 tests: store logic + a real MCP client/server over an in-memory transport
npm run build
npm start -- --file ./tasks.json      # persists across restarts; omit --file to run in-memory only
```

Point an MCP client (Claude Desktop, Claude Code, your own agent) at the built server
(`node dist/cli.js --file ./tasks.json`) the same way you'd point one at `docs-search-mcp`.

## Design notes

- **The store and the server are separate layers.** `TaskStore` (`src/store.ts`) is the safe primitive: `moveToTrash`
  is its only way to remove a task from the active list, and `purge` is its only way to remove one for good — both
  always logged. The confirmation gate lives one layer up, in `server.ts`, because *when* to ask for confirmation is
  an MCP/agent concern, not a data-layer one.
- **Tool annotations are accurate, not decorative.** `delete_task` and `purge_trash` carry `destructiveHint: true`;
  everything else is `false`. A client that reads annotations (to warn a user, or to auto-approve only non-destructive
  calls) gets the right signal.
- **Tested against a real MCP client**, over `InMemoryTransport` — same approach as `docs-search-mcp`'s test suite —
  so the confirmation flow and the trash/restore/purge lifecycle are exercised through the actual protocol, not just
  as plain function calls.

## Stack

TypeScript, `@modelcontextprotocol/sdk`, zod for input validation, Node's built-in test runner.
