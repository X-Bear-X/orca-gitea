import type { QunliTaskListFilter } from '#shared/qunli/qunli-types'
import { connect, disconnect, getStatus, testConnection } from '../../../qunli/client'
import {
  getMetadata,
  getTask,
  listComments,
  listTasks,
  updateTaskStatus
} from '../../../qunli/qunli-tasks'
import { _resetPreflightCache } from '../../../preflight/agent-detection'

export class RuntimeQunliCommands {
  async qunliConnect(apiKey: string): ReturnType<typeof connect> {
    const result = await connect(apiKey)
    if (result.ok) {
      _resetPreflightCache()
    }
    return result
  }

  async qunliDisconnect(): Promise<{ ok: true }> {
    await disconnect()
    _resetPreflightCache()
    return { ok: true }
  }

  qunliStatus(): ReturnType<typeof getStatus> {
    return getStatus()
  }

  qunliTestConnection(): ReturnType<typeof testConnection> {
    return testConnection()
  }

  qunliMetadata(force?: boolean): ReturnType<typeof getMetadata> {
    return getMetadata({ force })
  }

  qunliListTasks(filter: QunliTaskListFilter): ReturnType<typeof listTasks> {
    return listTasks(filter)
  }

  qunliGetTask(ref: string): ReturnType<typeof getTask> {
    return getTask(ref)
  }

  qunliTaskComments(ref: string): ReturnType<typeof listComments> {
    return listComments(ref)
  }

  qunliUpdateTaskStatus(ref: string, statusId: string): ReturnType<typeof updateTaskStatus> {
    return updateTaskStatus(ref, statusId)
  }
}
