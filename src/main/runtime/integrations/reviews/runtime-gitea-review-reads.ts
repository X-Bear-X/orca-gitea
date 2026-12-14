import type { Repo } from '../../../../shared/repository/repo-types'
import { getGiteaJobLog, getGiteaPullRequestDetails } from '../../../gitea/pull-request-details'
import { hostedReviewSshConnectionId } from '../../../source-control/hosted-review-execution-host'
import type { HostedReviewExecutionOptions } from '../../../source-control/hosted-review-git-options'
import { getStoredRepoExecutionHostId } from '../../../workspaces/execution-host/repo-execution-host'

type GiteaReviewReadDeps = {
  resolveRepo: (selector: string) => Promise<Repo>
  getExecutionOptions: (repo: Repo) => HostedReviewExecutionOptions | undefined
}

/** Gitea checks-panel reads run on the repo's owner host, so remote-runtime workspaces see them too. */
export function createGiteaReviewReads(deps: GiteaReviewReadDeps) {
  const target = async (repoSelector: string) => {
    const repo = await deps.resolveRepo(repoSelector)
    const connectionId = hostedReviewSshConnectionId(getStoredRepoExecutionHostId(repo))
    return { path: repo.path, connectionId, options: deps.getExecutionOptions(repo) ?? {} }
  }
  return {
    getGiteaPullRequestDetails: async (repoSelector: string, prNumber: number) => {
      const t = await target(repoSelector)
      return getGiteaPullRequestDetails(t.path, prNumber, t.connectionId, t.options)
    },
    getGiteaJobLog: async (repoSelector: string, jobId: number) => {
      const t = await target(repoSelector)
      return getGiteaJobLog(t.path, jobId, t.connectionId, t.options)
    }
  }
}

export type GiteaReviewReads = ReturnType<typeof createGiteaReviewReads>
