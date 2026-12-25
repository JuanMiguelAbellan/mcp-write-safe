import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { TaskStore } from '../src/store.js'
import { VERSION } from '../src/server.js'
import { connectedClient, textOf } from './helpers.js'

type Structured = Record<string, any>

test('advertises all nine tools, with the destructive ones annotated and confirm-gated', async () => {
  const { client, close } = await connectedClient()
  const { tools } = await client.listTools()
  assert.deepEqual(
    tools.map((t) => t.name).sort(),
    ['create_task', 'delete_task', 'get_task', 'list_audit_log', 'list_tasks', 'list_trash', 'purge_trash', 'restore_task', 'update_task'],
  )
  const byName = new Map(tools.map((t) => [t.name, t]))
  assert.equal(byName.get('delete_task')!.annotations?.destructiveHint, true)
  assert.equal(byName.get('purge_trash')!.annotations?.destructiveHint, true)
  assert.equal(byName.get('list_tasks')!.annotations?.readOnlyHint, true)
  await close()
})

test('server version matches package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(VERSION, pkg.version)
})

test('create_task then list_tasks and get_task round-trip the same task', async () => {
  const { client, close } = await connectedClient()
  const created = (await client.callTool({ name: 'create_task', arguments: { title: 'ship it', notes: 'before Friday' } }))
    .structuredContent as Structured
  const id = created.task.id

  const list = (await client.callTool({ name: 'list_tasks', arguments: {} })).structuredContent as Structured
  assert.equal(list.tasks.length, 1)
  assert.equal(list.tasks[0].id, id)

  const got = await client.callTool({ name: 'get_task', arguments: { id } })
  assert.match(textOf(got), /before Friday/)
  await close()
})

test('get_task on an unknown id is an error, not an empty success', async () => {
  const { client, close } = await connectedClient()
  const r = await client.callTool({ name: 'get_task', arguments: { id: 'nope' } })
  assert.equal(r.isError, true)
  assert.match(textOf(r), /no task with id/)
  await close()
})

test('delete_task without confirm does nothing and explains what it would do', async () => {
  const { client, close } = await connectedClient()
  const created = (await client.callTool({ name: 'create_task', arguments: { title: 'keep me' } })).structuredContent as Structured
  const id = created.task.id

  const dryRun = await client.callTool({ name: 'delete_task', arguments: { id } })
  assert.equal((dryRun.structuredContent as Structured).trashed, false)
  assert.match(textOf(dryRun), /confirm: true/)

  const list = (await client.callTool({ name: 'list_tasks', arguments: {} })).structuredContent as Structured
  assert.equal(list.tasks.length, 1, 'the task was not deleted')
  await close()
})

test('delete_task with confirm moves the task to the trash, and restore_task brings it back', async () => {
  const { client, close } = await connectedClient()
  const created = (await client.callTool({ name: 'create_task', arguments: { title: 'temp' } })).structuredContent as Structured
  const id = created.task.id

  await client.callTool({ name: 'delete_task', arguments: { id, confirm: true } })
  const afterDelete = (await client.callTool({ name: 'list_tasks', arguments: {} })).structuredContent as Structured
  assert.equal(afterDelete.tasks.length, 0)
  const trash = (await client.callTool({ name: 'list_trash', arguments: {} })).structuredContent as Structured
  assert.equal(trash.trash.length, 1)

  await client.callTool({ name: 'restore_task', arguments: { id } })
  const afterRestore = (await client.callTool({ name: 'list_tasks', arguments: {} })).structuredContent as Structured
  assert.equal(afterRestore.tasks.length, 1)
  await close()
})

test('purge_trash refuses an active (non-trashed) task even with confirm: true', async () => {
  const { client, close } = await connectedClient()
  const created = (await client.callTool({ name: 'create_task', arguments: { title: 'active' } })).structuredContent as Structured
  const r = await client.callTool({ name: 'purge_trash', arguments: { id: created.task.id, confirm: true } })
  assert.equal(r.isError, true)
  await close()
})

test('purge_trash without confirm leaves the trashed task recoverable', async () => {
  const { client, close } = await connectedClient()
  const created = (await client.callTool({ name: 'create_task', arguments: { title: 'temp' } })).structuredContent as Structured
  const id = created.task.id
  await client.callTool({ name: 'delete_task', arguments: { id, confirm: true } })

  const dryRun = await client.callTool({ name: 'purge_trash', arguments: { id } })
  assert.equal((dryRun.structuredContent as Structured).purged, false)
  assert.match(textOf(dryRun), /cannot be undone/)

  const restored = await client.callTool({ name: 'restore_task', arguments: { id } })
  assert.equal(restored.isError, undefined)
  await close()
})

test('purge_trash with confirm is permanent: restore_task fails afterwards', async () => {
  const { client, close } = await connectedClient()
  const created = (await client.callTool({ name: 'create_task', arguments: { title: 'temp' } })).structuredContent as Structured
  const id = created.task.id
  await client.callTool({ name: 'delete_task', arguments: { id, confirm: true } })
  await client.callTool({ name: 'purge_trash', arguments: { id, confirm: true } })

  const restoreAttempt = await client.callTool({ name: 'restore_task', arguments: { id } })
  assert.equal(restoreAttempt.isError, true)
  await close()
})

test('list_audit_log records writes but not reads, most recent first', async () => {
  const { client, close } = await connectedClient()
  const created = (await client.callTool({ name: 'create_task', arguments: { title: 'a' } })).structuredContent as Structured
  await client.callTool({ name: 'list_tasks', arguments: {} })
  await client.callTool({ name: 'update_task', arguments: { id: created.task.id, done: true } })

  const log = (await client.callTool({ name: 'list_audit_log', arguments: {} })).structuredContent as Structured
  assert.deepEqual(log.entries.map((e: Structured) => e.tool), ['update_task', 'create_task'])
  await close()
})

test('the same TaskStore instance is shared across calls within one server connection', async () => {
  const store = await TaskStore.load()
  const { client, close } = await connectedClient(store)
  await client.callTool({ name: 'create_task', arguments: { title: 'via mcp' } })
  assert.equal(store.list().length, 1)
  await close()
})
