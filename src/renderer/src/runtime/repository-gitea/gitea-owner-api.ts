import type { GiteaJobLogResult, GiteaPullRequestDetails } from '#shared/gitea-review-details'
import { callRuntimeRpc } from '../rpc/calls/runtime-rpc-call'
import {
  forgeCredentialTarget,
  type ForgeRepoSelector
} from '../source-control/forge/forge-credential-target'
import { mapRepoPathArg } from '../source-control/forge/runtime-repo-selector-params'

const GITEA_DETAILS_RPC_TIMEOUT_MS = 30_000
// Job logs can take main's full 30 s deadline; leave room so its own error reaches the caller.
const GITEA_JOB_LOG_RPC_TIMEOUT_MS = 65_000

type GiteaRepoSelectorArgs = { repoPath: string; repoId?: string | null }

export type GiteaApi = {
  prDetails: (
    args: GiteaRepoSelectorArgs & { prNumber: number }
  ) => Promise<GiteaPullRequestDetails>
  jobLog: (args: GiteaRepoSelectorArgs & { jobId: number }) => Promise<GiteaJobLogResult>
}

/** The Gitea reads on the machine that owns the repo, like gitLabApiFor: its runtime answers. */
export function giteaApiFor(selector: ForgeRepoSelector): GiteaApi {
  let target: ReturnType<typeof forgeCredentialTarget>
  try {
    target = forgeCredentialTarget(selector)
  } catch (error) {
    // Why: callers await the result; an unknown owner must reject, not throw synchronously.
    return { prDetails: () => Promise.reject(error), jobLog: () => Promise.reject(error) }
  }
  return {
    prDetails: (args) =>
      callRuntimeRpc<GiteaPullRequestDetails>(target, 'gitea.prDetails', mapRepoPathArg(args), {
        timeoutMs: GITEA_DETAILS_RPC_TIMEOUT_MS
      }),
    jobLog: (args) =>
      callRuntimeRpc<GiteaJobLogResult>(target, 'gitea.jobLog', mapRepoPathArg(args), {
        timeoutMs: GITEA_JOB_LOG_RPC_TIMEOUT_MS
      })
  }
}
