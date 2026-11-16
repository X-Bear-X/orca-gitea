import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

export const QUNLI_IPC_CHANNELS = [
  'qunli:connect',
  'qunli:disconnect',
  'qunli:status',
  'qunli:testConnection',
  'qunli:metadata',
  'qunli:listTasks',
  'qunli:getTask',
  'qunli:taskComments',
  'qunli:updateTaskStatus'
] as const

export function registerLazyQunliHandlers(): void {
  registerLazyIpcHandleGroup(QUNLI_IPC_CHANNELS, async (ipc) => {
    const { registerQunliHandlers } = await import('./register-handlers')
    registerQunliHandlers(ipc)
  })
}
