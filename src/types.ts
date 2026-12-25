export interface Task {
  id: string
  title: string
  done: boolean
  notes: string
  createdAt: string
  updatedAt: string
}

export interface TrashedTask extends Task {
  deletedAt: string
}

export interface AuditEntry {
  ts: string
  tool: string
  taskId: string
  summary: string
}

export interface StoreData {
  tasks: Task[]
  trash: TrashedTask[]
  audit: AuditEntry[]
}
