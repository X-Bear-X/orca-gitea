import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

const giteaRepoSelector = () => z.object({ repo: requiredString('Missing repo selector') })

export const GiteaPullRequestDetailsParams = lazyZodSchema(() =>
  giteaRepoSelector().extend({ prNumber: z.number().int().positive() })
)

export const GiteaJobLogParams = lazyZodSchema(() =>
  giteaRepoSelector().extend({ jobId: z.number().int().positive() })
)
