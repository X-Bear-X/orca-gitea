import type { PRInfo } from '../../../../../../shared/github/pull-requests/pull-request-types'
import type {
  HostedReviewInfo,
  HostedReviewInfo as ChecksPanelReview,
  HostedReviewProvider
} from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { hostedReviewInfoFromGitHubPRInfo as gitHubPRToChecksPanelReview } from '../../../../../../shared/source-control/hosted-review/hosted-review-github'
import { isGitHubPRSuppressed } from '../../../../../../shared/worktree/hosted-review/github-pr-suppression'

export type ChecksPanelReviewSelectionInput = {
  hostedReview: HostedReviewInfo | null | undefined
  pr: PRInfo | null | undefined
  linkedPR: number | null
  suppressedGitHubPR: number | null
  linkedGitLabMR: number | null
  linkedBitbucketPR: number | null
  linkedAzureDevOpsPR: number | null
  linkedGiteaPR: number | null
}

export function isDetailedChecksPanelReviewProvider(provider: HostedReviewProvider): boolean {
  return provider === 'github' || provider === 'gitlab'
}

/** Gitea reads its Actions jobs and comments too, but has no review mutations in the panel. */
export function hasChecksPanelReviewDetails(provider: HostedReviewProvider): boolean {
  return isDetailedChecksPanelReviewProvider(provider) || provider === 'gitea'
}

export function selectChecksPanelReview({
  hostedReview,
  pr,
  linkedPR,
  suppressedGitHubPR,
  linkedGitLabMR,
  linkedBitbucketPR,
  linkedAzureDevOpsPR,
  linkedGiteaPR
}: ChecksPanelReviewSelectionInput): ChecksPanelReview | null {
  if (
    hostedReview &&
    hostedReview.provider !== 'github' &&
    hostedReview.provider !== 'unsupported'
  ) {
    return hostedReview
  }
  const hasNonGitHubLinkedReview =
    linkedGitLabMR !== null ||
    linkedBitbucketPR !== null ||
    linkedAzureDevOpsPR !== null ||
    linkedGiteaPR !== null
  if (hasNonGitHubLinkedReview) {
    return null
  }
  if (pr && linkedPR !== null && pr.number !== linkedPR) {
    return null
  }
  if (pr && isGitHubPRSuppressed({ linkedPR, suppressedGitHubPR }, pr.number)) {
    return null
  }
  return pr ? gitHubPRToChecksPanelReview(pr) : null
}

/** Refresh through the hosted-review card + details path for GitLab and Gitea, never the GitHub PR cache. */
export function isHostedDetailsRefreshContext({
  activeReview,
  linkedGitLabMR,
  linkedGiteaPR
}: {
  activeReview: ChecksPanelReview | null
  linkedGitLabMR: number | null
  linkedGiteaPR: number | null
}): boolean {
  return (
    activeReview?.provider === 'gitlab' ||
    activeReview?.provider === 'gitea' ||
    linkedGitLabMR !== null ||
    linkedGiteaPR !== null
  )
}
