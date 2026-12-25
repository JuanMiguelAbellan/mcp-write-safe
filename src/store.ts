import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import type { AuditEntry, StoreData, Task, TrashedTask } from './types.js'

export class TaskNotFoundError extends Error {
  constructor(id: string) {
    super(`no task with id "${id}"`)
  }
}

export class NotInTrashError extends Error {
  constructor(id: string) {
    super(`no trashed task with id "${id}" (it may still be active, or already purged)`)
  }
}

/** Every write goes through here, in memory, then (if a file was given) is persisted as one JSON blob.
 *  Deletes never remove a task outright: `moveToTrash` is the only way out of `tasks`, and the only
 *  way out of `trash` is `restore` (back to `tasks`) or `purge` (gone for good). */
export class TaskStore {
  private constructor(
    private readonly tasks: Map<string, Task>,
    private readonly trash: Map<string, TrashedTask>,
    private audit: AuditEntry[],
    private readonly file: string | undefined,
  ) {}

  static async load(file?: string): Promise<TaskStore> {
    if (!file) return new TaskStore(new Map(), new Map(), [], undefined)
    try {
      const data = JSON.parse(await readFile(file, 'utf8')) as StoreData
      return new TaskStore(new Map(data.tasks.map((t) => [t.id, t])), new Map(data.trash.map((t) => [t.id, t])), data.audit, file)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new TaskStore(new Map(), new Map(), [], file)
      throw e
    }
  }

  private async persist(): Promise<void> {
    if (!this.file) return
    const data: StoreData = { tasks: [...this.tasks.values()], trash: [...this.trash.values()], audit: this.audit }
    await writeFile(this.file, JSON.stringify(data, null, 2) + '\n')
  }

  private record(tool: string, taskId: string, summary: string): void {
    this.audit.push({ ts: new Date().toISOString(), tool, taskId, summary })
  }

  list(): Task[] {
    return [...this.tasks.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  get(id: string): Task | undefined {
    return this.tasks.get(id)
  }

  async create(title: string, notes = ''): Promise<Task> {
    const now = new Date().toISOString()
    const task: Task = { id: randomUUID(), title, done: false, notes, createdAt: now, updatedAt: now }
    this.tasks.set(task.id, task)
    this.record('create_task', task.id, `created "${title}"`)
    await this.persist()
    return task
  }

  async update(id: string, patch: { title?: string; done?: boolean; notes?: string }): Promise<Task> {
    const task = this.tasks.get(id)
    if (!task) throw new TaskNotFoundError(id)
    const updated: Task = { ...task, ...patch, updatedAt: new Date().toISOString() }
    this.tasks.set(id, updated)
    const changed = Object.keys(patch).join(', ') || 'nothing'
    this.record('update_task', id, `changed ${changed}`)
    await this.persist()
    return updated
  }

  /** The only way a task leaves `tasks`. Never erases it. */
  async moveToTrash(id: string): Promise<TrashedTask> {
    const task = this.tasks.get(id)
    if (!task) throw new TaskNotFoundError(id)
    this.tasks.delete(id)
    const trashed: TrashedTask = { ...task, deletedAt: new Date().toISOString() }
    this.trash.set(id, trashed)
    this.record('delete_task', id, `moved "${task.title}" to trash`)
    await this.persist()
    return trashed
  }

  async restore(id: string): Promise<Task> {
    const trashed = this.trash.get(id)
    if (!trashed) throw new NotInTrashError(id)
    this.trash.delete(id)
    const { deletedAt: _deletedAt, ...task } = trashed
    this.tasks.set(id, task)
    this.record('restore_task', id, `restored "${task.title}" from trash`)
    await this.persist()
    return task
  }

  /** The only irreversible operation in this store. */
  async purge(id: string): Promise<void> {
    const trashed = this.trash.get(id)
    if (!trashed) throw new NotInTrashError(id)
    this.trash.delete(id)
    this.record('purge_trash', id, `permanently deleted "${trashed.title}"`)
    await this.persist()
  }

  listTrash(): TrashedTask[] {
    return [...this.trash.values()].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
  }

  auditLog(limit = 50): AuditEntry[] {
    return this.audit.slice(-limit).reverse()
  }
}
