import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGiteaPullRequest, isGiteaReviewCreationAuthenticated } from './pull-request-creation'
import { _resetGiteaRepoRefCache } from './repository-ref'
import { _resetGiteaCliStateCache } from './cli-logins'
import { giteaAuthHeadersForBaseUrl } from './client'

const { gitExecFileAsyncMock, giteaCliExecFileAsyncMock } = vi.hoisted(() => ({
  gitExecFileAsyncMock: vi.fn(),
  giteaCliExecFileAsyncMock: vi.fn()
}))

vi.mock('../git/command-runner/git-exec-file', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  gitExecFileAsync: gitExecFileAsyncMock
}))

vi.mock('../git/command-runner/hosted-cli/gitea-cli-exec-file', () => ({
  giteaCliExecFileAsync: giteaCliExecFileAsyncMock
}))

/** gt answering --version and auth status with the given accounts; tea absent. */
function primeGtAccounts(accounts: unknown[]): void {
  giteaCliExecFileAsyncMock.mockImplementation(async (command: string, args: string[]) => {
    if (command === 'tea') {
      throw Object.assign(new Error('spawn tea ENOENT'), { code: 'ENOENT' })
    }
    return args[0] === '--version'
      ? { stdout: 'gt version 1.1.0 gitea.com/gitea/cli', stderr: '' }
      : { stdout: JSON.stringify(accounts), stderr: '' }
  })
}

vi.mock('../source-control/pull-request-template', () => ({
  readHostedPullRequestTemplate: vi.fn(async () => 'Template body')
}))

const OLD_ENV = process.env
const OLD_FETCH = globalThis.fetch

describe('Gitea pull request creation', () => {
  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      ORCA_GITEA_TOKEN: 'gitea-token',
      ORCA_GITEA_API_BASE_URL: 'https://git.example.com/code'
    }
    gitExecFileAsyncMock.mockReset()
    gitExecFileAsyncMock.mockResolvedValue({
      stdout: 'https://git.example.com/code/team/repo.git\n',
      stderr: ''
    })
    _resetGiteaRepoRefCache()
    _resetGiteaCliStateCache()
    giteaCliExecFileAsyncMock.mockReset()
    giteaCliExecFileAsyncMock.mockImplementation(async (command: string) => {
      throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' })
    })
  })

  afterEach(() => {
    process.env = OLD_ENV
    globalThis.fetch = OLD_FETCH
    _resetGiteaRepoRefCache()
  })

  it('requires a gt login for the repo host or the legacy token', async () => {
    await expect(isGiteaReviewCreationAuthenticated('/repo')).resolves.toBe(true)
    delete process.env.ORCA_GITEA_API_BASE_URL
    await expect(isGiteaReviewCreationAuthenticated('/repo')).resolves.toBe(false)
    delete process.env.ORCA_GITEA_TOKEN
    await expect(isGiteaReviewCreationAuthenticated('/repo')).resolves.toBe(false)

    _resetGiteaCliStateCache()
    primeGtAccounts([
      { host: 'https://other.example.com', user: 'ana', credential_available: true }
    ])
    await expect(isGiteaReviewCreationAuthenticated('/repo')).resolves.toBe(false)

    _resetGiteaCliStateCache()
    primeGtAccounts([
      { host: 'https://git.example.com/code', user: 'ana', credential_available: true }
    ])
    await expect(isGiteaReviewCreationAuthenticated('/repo')).resolves.toBe(true)
  })

  it('posts a pull request create body to the repository REST endpoint', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input))
      expect(url.origin).toBe('https://git.example.com')
      expect(url.pathname).toBe('/code/api/v1/repos/team/repo/pulls')
      expect(init).toBeDefined()
      const requestInit = init!
      expect(requestInit.method).toBe('POST')
      expect((requestInit.headers as Record<string, string>).Authorization).toBe(
        'token gitea-token'
      )
      expect(JSON.parse(String(requestInit.body))).toEqual({
        base: 'main',
        head: 'feature/gitea',
        title: 'Add Gitea create',
        body: 'Body',
        draft: true
      })
      return Response.json({
        number: 13,
        title: 'Add Gitea create',
        state: 'open',
        draft: true,
        html_url: 'https://git.example.com/code/team/repo/pulls/13',
        updated_at: '2026-06-01T00:00:00Z',
        mergeable: true,
        head: {
          ref: 'feature/gitea',
          sha: 'abc123'
        }
      })
    })
    globalThis.fetch = fetchMock as never

    await expect(
      createGiteaPullRequest(
        '/repo',
        {
          provider: 'gitea',
          base: 'origin/main',
          head: 'refs/heads/feature/gitea',
          title: 'Add Gitea create',
          body: 'Body',
          draft: true
        },
        'local'
      )
    ).resolves.toEqual({
      ok: true,
      number: 13,
      url: 'https://git.example.com/code/team/repo/pulls/13'
    })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('classifies validation failures from the REST API', async () => {
    globalThis.fetch = vi.fn(async () =>
      Response.json({ message: 'Validation failed' }, { status: 422 })
    ) as never

    await expect(
      createGiteaPullRequest(
        '/repo',
        {
          provider: 'gitea',
          base: 'main',
          head: 'feature/gitea',
          title: 'Add Gitea create'
        },
        'local'
      )
    ).resolves.toMatchObject({
      ok: false,
      code: 'validation',
      reason: 'rejected'
    })
  })

  function stubCreateResponse(createResponse: () => Response): void {
    globalThis.fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) =>
      init?.method === 'POST'
        ? createResponse()
        : Response.json([
            {
              number: 17,
              title: 'A change',
              state: 'open',
              html_url: 'https://git.example.com/code/team/repo/pulls/17',
              head: { ref: 'feature' }
            }
          ])
    ) as never
  }

  const changeInput = {
    provider: 'gitea',
    base: 'main',
    head: 'feature',
    title: 'A change'
  } as const

  it('reports the existing review when a successful create response is unreadable', async () => {
    stubCreateResponse(
      () =>
        new Response('{"number":', {
          status: 201,
          headers: { 'content-type': 'application/json;charset=utf-8' }
        })
    )

    await expect(createGiteaPullRequest('/repo', changeInput, 'local')).resolves.toMatchObject({
      ok: false,
      code: 'already_exists',
      existingReview: { number: 17, url: 'https://git.example.com/code/team/repo/pulls/17' }
    })
  })

  it('does not suggest creation completed when a success response is a non-JSON page', async () => {
    stubCreateResponse(
      () =>
        new Response('<html>Sign in</html>', {
          status: 203,
          headers: { 'content-type': 'text/html' }
        })
    )

    await expect(createGiteaPullRequest('/repo', changeInput, 'local')).resolves.toMatchObject({
      ok: false,
      code: 'unknown'
    })
  })
})

it('only attaches ORCA_GITEA_TOKEN when ORCA_GITEA_API_BASE_URL matches the request origin', () => {
  vi.stubEnv('ORCA_GITEA_TOKEN', 'secret-token')
  vi.stubEnv('ORCA_GITEA_API_BASE_URL', '')
  expect(giteaAuthHeadersForBaseUrl('https://attacker.example/api/v1')).toEqual({})

  vi.stubEnv('ORCA_GITEA_API_BASE_URL', 'https://gitea.example')
  expect(giteaAuthHeadersForBaseUrl('https://attacker.example/api/v1')).toEqual({})
  expect(giteaAuthHeadersForBaseUrl('https://gitea.example/api/v1')).toEqual({
    Authorization: 'token secret-token'
  })
  vi.unstubAllEnvs()
})
