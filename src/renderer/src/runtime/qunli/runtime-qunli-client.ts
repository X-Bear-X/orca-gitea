import type {
  QunliAccountMetadata,
  QunliComment,
  QunliConnectionStatus,
  QunliConnectResult,
  QunliMutationResult,
  QunliTaskPage,
  QunliTaskDetail,
  QunliTaskListFilter
} from '#shared/qunli/qunli-types'
import { callRuntimeRpc } from '../rpc/calls/runtime-rpc-call'
import { rowLessSourceTarget, type RowLessSource } from '../hosts/selection/default-creation-host'

const NETWORK_TIMEOUT_MS = 30_000

type QunliMethod =
  | 'connect'
  | 'disconnect'
  | 'getTask'
  | 'listTasks'
  | 'metadata'
  | 'status'
  | 'taskComments'
  | 'testConnection'
  | 'updateTaskStatus'

function call<T>(source: RowLessSource, method: QunliMethod, params?: unknown): Promise<T> {
  return callRuntimeRpc<T>(rowLessSourceTarget(source), `qunli.${method}`, params, {
    timeoutMs: NETWORK_TIMEOUT_MS
  })
}

export function qunliStatus(source: RowLessSource): Promise<QunliConnectionStatus> {
  return call(source, 'status')
}

export function qunliConnect(source: RowLessSource, apiKey: string): Promise<QunliConnectResult> {
  return call(source, 'connect', { apiKey })
}

export async function qunliDisconnect(source: RowLessSource): Promise<void> {
  await call<unknown>(source, 'disconnect')
}

export function qunliTestConnection(source: RowLessSource): Promise<QunliConnectResult> {
  return call(source, 'testConnection')
}

export function qunliMetadata(source: RowLessSource, force = false): Promise<QunliAccountMetadata> {
  return call(source, 'metadata', { force })
}

export function qunliListTasks(
  source: RowLessSource,
  filter: QunliTaskListFilter
): Promise<QunliTaskPage> {
  return call(source, 'listTasks', { filter })
}

export function qunliGetTask(source: RowLessSource, ref: string): Promise<QunliTaskDetail | null> {
  return call(source, 'getTask', { ref })
}

export function qunliTaskComments(source: RowLessSource, ref: string): Promise<QunliComment[]> {
  return call(source, 'taskComments', { ref })
}

export function qunliUpdateTaskStatus(
  source: RowLessSource,
  ref: string,
  statusId: string
): Promise<QunliMutationResult<QunliTaskDetail>> {
  return call(source, 'updateTaskStatus', { ref, statusId })
}
