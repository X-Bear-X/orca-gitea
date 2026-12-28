import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalBoolean, requiredString } from '../rpc-param-primitives'

export const QunliConnect = lazyZodSchema(() =>
  z.object({ apiKey: requiredString('API key is required') })
)

export const QunliMetadata = lazyZodSchema(() => z.object({ force: OptionalBoolean }).optional())

export const QunliListTasks = lazyZodSchema(() =>
  z.object({ filter: z.unknown().optional() }).optional()
)

export const QunliTaskRef = lazyZodSchema(() =>
  z.object({ ref: requiredString('Task ref is required') })
)

export const QunliUpdateTaskStatus = lazyZodSchema(() =>
  z.object({
    ref: requiredString('Task ref is required'),
    statusId: requiredString('Status is required')
  })
)
