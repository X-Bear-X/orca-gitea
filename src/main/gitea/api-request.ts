import { giteaRequest } from './transport'

const REQUEST_TIMEOUT_MS = 5000

export type GiteaRequestOptions = {
  searchParams?: Record<string, string | number>
  timeoutMs?: number
  // Why: only a single-resource fetch may read 404 as "absent". See requestJsonAtBase.
  allowNotFound?: true | 'api'
}

function isApiNotFoundBody(text: string): boolean {
  try {
    const error: { message?: unknown; url?: unknown } | null = JSON.parse(text)
    return typeof error?.message === 'string' && typeof error.url === 'string'
  } catch {
    return false
  }
}

export async function requestJsonAtBase<T>(
  baseUrl: string,
  path: string,
  options: GiteaRequestOptions = {},
  // Creation needs transport/auth failures distinguished from confirmed absence.
  throwOnFailure = false
): Promise<T | null> {
  try {
    const response = await giteaRequest(baseUrl, path, {
      searchParams: options.searchParams,
      timeoutMs: options.timeoutMs ?? REQUEST_TIMEOUT_MS
    })
    if (response.status < 200 || response.status >= 300) {
      // Older servers return a router 404 for the missing exact-lookup route.
      if (
        response.status === 404 &&
        options.allowNotFound === 'api' &&
        isApiNotFoundBody(response.text)
      ) {
        return null
      }
      // Why: listing 404s still signal repository or access failures.
      if (throwOnFailure && !(options.allowNotFound === true && response.status === 404)) {
        throw new Error(`Gitea request failed: HTTP ${response.status}`)
      }
      return null
    }
    const data: T | null = JSON.parse(response.text)
    if (data === null && throwOnFailure) {
      throw new Error('Gitea returned an empty response')
    }
    return data
  } catch (error) {
    if (throwOnFailure) {
      throw error
    }
    return null
  }
}
