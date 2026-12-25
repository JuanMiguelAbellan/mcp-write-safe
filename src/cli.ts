#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { TaskStore } from './store.js'
import { createServer, VERSION } from './server.js'

const HELP = `mcp-write-safe ${VERSION} — a task-manager MCP server with confirmation, a recoverable trash, and an audit log.

usage: mcp-write-safe [options]

  --file <path>   persist tasks/trash/audit log as JSON here (default: in-memory, lost on exit)
  -h, --help
`

// stdout is the MCP protocol channel: anything else printed there would corrupt it. All logging goes to stderr.
const log = (msg: string) => process.stderr.write(`[mcp-write-safe] ${msg}\n`)

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('-h') || args.includes('--help')) {
    process.stderr.write(HELP)
    process.exit(0)
  }

  const file = option('file')
  if (!file) log('no --file given: tasks, trash, and the audit log will not survive a restart.')
  const store = await TaskStore.load(file)
  log(`${store.list().length} task(s) loaded${file ? ` from ${file}` : ''}`)
  await createServer(store).connect(new StdioServerTransport())
}

main().catch((e) => {
  log(`fatal: ${e instanceof Error ? e.message : e}`)
  process.exit(1)
})
