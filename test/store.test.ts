import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { NotInTrashError, TaskNotFoundError, TaskStore } from '../src/store.js'

test('create adds a task with timestamps and a fresh id', async () => {
  const store = await TaskStore.load()
  const task = await store.create('write the report')
  assert.equal(task.title, 'write the report')
  assert.equal(task.done, false)
  assert.ok(task.id)
  assert.equal(store.list().length, 1)
})

test('update changes only the given fields', async () => {
  const store = await TaskStore.load()
  const task = await store.create('draft', 'v1')
  const updated = await store.update(task.id, { done: true })
  assert.equal(updated.done, true)
  assert.equal(updated.title, 'draft')
  assert.equal(updated.notes, 'v1')
})

test('update on an unknown id throws TaskNotFoundError', async () => {
  const store = await TaskStore.load()
  await assert.rejects(() => store.update('nope', { done: true }), TaskNotFoundError)
})

test('moveToTrash removes the task from list() and adds it to listTrash()', async () => {
  const store = await TaskStore.load()
  const task = await store.create('temp')
  await store.moveToTrash(task.id)
  assert.equal(store.list().length, 0)
  assert.equal(store.listTrash().length, 1)
  assert.equal(store.listTrash()[0]!.id, task.id)
})

test('restore moves a task back out of the trash with its original id and content', async () => {
  const store = await TaskStore.load()
  const task = await store.create('temp', 'keep these notes')
  await store.moveToTrash(task.id)
  const restored = await store.restore(task.id)
  assert.equal(restored.id, task.id)
  assert.equal(restored.notes, 'keep these notes')
  assert.equal(store.list().length, 1)
  assert.equal(store.listTrash().length, 0)
})

test('restore on a task that was never trashed throws NotInTrashError', async () => {
  const store = await TaskStore.load()
  const task = await store.create('still active')
  await assert.rejects(() => store.restore(task.id), NotInTrashError)
})

test('purge removes a trashed task for good; it cannot be restored afterwards', async () => {
  const store = await TaskStore.load()
  const task = await store.create('temp')
  await store.moveToTrash(task.id)
  await store.purge(task.id)
  assert.equal(store.listTrash().length, 0)
  await assert.rejects(() => store.restore(task.id), NotInTrashError)
})

test('purge requires the task to already be in the trash — no shortcut from active to gone', async () => {
  const store = await TaskStore.load()
  const task = await store.create('active')
  await assert.rejects(() => store.purge(task.id), NotInTrashError)
})

test('every write is appended to the audit log, most recent first', async () => {
  const store = await TaskStore.load()
  const task = await store.create('a')
  await store.update(task.id, { done: true })
  await store.moveToTrash(task.id)
  const log = store.auditLog()
  assert.deepEqual(log.map((e) => e.tool), ['delete_task', 'update_task', 'create_task'])
})

test('persists across a reload when a file is given', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-write-safe-'))
  const file = join(dir, 'tasks.json')
  try {
    const store = await TaskStore.load(file)
    const task = await store.create('survives a restart')

    const reloaded = await TaskStore.load(file)
    assert.equal(reloaded.get(task.id)?.title, 'survives a restart')
    assert.equal(reloaded.auditLog().length, 1)

    const onDisk = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(onDisk.tasks.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
