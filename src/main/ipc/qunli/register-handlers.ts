import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  normalizeQunliTaskListFilter,
  normalizeQunliTaskRef
} from '../../../shared/qunli/qunli-task-ref'
import { connect, disconnect, getStatus, testConnection } from '../../qunli/client'
import {
  getMetadata,
  getTask,
  listComments,
  listTasks,
  updateTaskStatus
} from '../../qunli/qunli-tasks'
import { _resetPreflightCache } from '../../preflight/agent-detection'

export function registerQunliHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('qunli:connect', async (_event, args: { apiKey?: unknown }) => {
    const result = await connect(typeof args?.apiKey === 'string' ? args.apiKey : '')
    if (result.ok) {
      _resetPreflightCache()
    }
    return result
  })

  ipc.handle('qunli:disconnect', async () => {
    await disconnect()
    _resetPreflightCache()
  })

  ipc.handle('qunli:status', async () => getStatus())

  ipc.handle('qunli:testConnection', async () => testConnection())

  ipc.handle('qunli:metadata', async (_event, args?: { force?: unknown }) =>
    getMetadata({ force: args?.force === true })
  )

  ipc.handle('qunli:listTasks', async (_event, args?: { filter?: unknown }) =>
    listTasks(normalizeQunliTaskListFilter(args?.filter))
  )

  ipc.handle('qunli:getTask', async (_event, args: { ref?: unknown }) =>
    getTask(normalizeQunliTaskRef(args?.ref))
  )

  ipc.handle('qunli:taskComments', async (_event, args: { ref?: unknown }) =>
    listComments(normalizeQunliTaskRef(args?.ref))
  )

  ipc.handle(
    'qunli:updateTaskStatus',
    async (_event, args: { ref?: unknown; statusId?: unknown }) => {
      if (typeof args?.statusId !== 'string' || !args.statusId.trim()) {
        return { ok: false, error: 'A status is required.' }
      }
      return updateTaskStatus(normalizeQunliTaskRef(args.ref), args.statusId.trim())
    }
  )
}
