import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMainHttpClient, type MainHttpClient } from '../network/http-client'
import { createGiteaPullRequest, isGiteaReviewCreationAuthenticated } from './pull-request-creation'
import { _resetGiteaRepoRefCache } from './repository-ref'
import { _resetGiteaCliStateCache } from './cli-logins'
import { giteaAuthHeadersForBaseUrl } from './client'
import { giteaApiBaseUrlForRepo, setGiteaApiBaseUrlResolver } from './auth-config'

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
    setGiteaApiBaseUrlResolver(null)
    process.env = OLD_ENV
    setMainHttpClient(null)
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
      expect(new Headers(requestInit.headers).get('Authorization')).toBe('token gitea-token')
      expect(JSON.parse(String(requestInit.body))).toEqual({
        base: 'main',
        head: 'feature/gitea',
        title: 'WIP: Add Gitea create',
        body: 'Body'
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
    stubHttp(fetchMock)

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
    stubHttp(vi.fn(async () => Response.json({ message: 'Validation failed' }, { status: 422 })))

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

  function stubCreateResponse(createResponse: (init?: RequestInit) => Response): void {
    stubHttp(
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) =>
        init?.method === 'POST'
          ? createResponse(init)
          : Response.json([
              {
                number: 17,
                title: 'A change',
                state: 'open',
                html_url: 'https://git.example.com/code/team/repo/pulls/17',
                head: { ref: 'feature' }
              }
            ])
      )
    )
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

  it('creates the PR on the repository host, not a Settings server on another host', async () => {
    delete process.env.ORCA_GITEA_API_BASE_URL
    setGiteaApiBaseUrlResolver(() => 'https://settings.example')
    const requested: string[] = []
    stubHttp(async (input: string | URL | Request, init?: RequestInit) => {
      requested.push(String(input))
      return init?.method === 'POST'
        ? Response.json(
            {
              number: 23,
              title: 'A change',
              state: 'open',
              html_url: 'https://git.example.com/code/team/repo/pulls/23',
              head: { ref: 'feature' }
            },
            { status: 201 }
          )
        : Response.json([])
    })

    await expect(createGiteaPullRequest('/repo', changeInput, 'local')).resolves.toMatchObject({
      ok: true,
      number: 23
    })
    expect(requested.length).toBeGreaterThan(0)
    for (const url of requested) {
      expect(new URL(url).origin).toBe('https://git.example.com')
    }
  })

  it('uses the persisted Settings server URL when ORCA_GITEA_API_BASE_URL is unset', async () => {
    delete process.env.ORCA_GITEA_API_BASE_URL
    setGiteaApiBaseUrlResolver(() => 'https://git.example.com/code')
    expect(giteaAuthHeadersForBaseUrl('https://git.example.com/code/api/v1')).toEqual({
      Authorization: 'token gitea-token'
    })
    expect(giteaAuthHeadersForBaseUrl('https://attacker.example/api/v1')).toEqual({})
    await expect(isGiteaReviewCreationAuthenticated('/repo')).resolves.toBe(true)

    // Non-http(s) URLs are rejected.
    setGiteaApiBaseUrlResolver(() => 'file:///etc/passwd')
    expect(giteaAuthHeadersForBaseUrl('file:///etc/passwd')).toEqual({})
    await expect(isGiteaReviewCreationAuthenticated('/repo')).resolves.toBe(false)
  })

  it('marks a draft with the WIP: title prefix, since Gitea has no draft field', async () => {
    const sent: unknown[] = []
    stubCreateResponse((init) => {
      sent.push(JSON.parse(String(init?.body)))
      return Response.json({ number: 5, state: 'open' }, { status: 201 })
    })

    await createGiteaPullRequest('/repo', { ...changeInput, draft: true }, 'local')
    await createGiteaPullRequest(
      '/repo',
      { ...changeInput, title: '[wip] A change', draft: true },
      'local'
    )

    expect(sent).toEqual([
      { base: 'main', head: 'feature', title: 'WIP: A change', body: '' },
      { base: 'main', head: 'feature', title: '[wip] A change', body: '' }
    ])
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

it('only reroutes a repo through the Settings server URL when it is on that host', () => {
  const repo = { apiBaseUrl: 'https://gitea.example/api/v1' }
  vi.stubEnv('ORCA_GITEA_API_BASE_URL', '')

  setGiteaApiBaseUrlResolver(() => 'https://other.example')
  expect(giteaApiBaseUrlForRepo(repo)).toBe('https://gitea.example/api/v1')

  // Same host may correct protocol, port, or subpath inferred from an SSH remote.
  setGiteaApiBaseUrlResolver(() => 'http://gitea.example:3000/sub')
  expect(giteaApiBaseUrlForRepo(repo)).toBe('http://gitea.example:3000/sub/api/v1')

  // An explicit HTTP(S) remote already fixed those; never redirect it (STA-21868).
  expect(giteaApiBaseUrlForRepo({ ...repo, explicitHttpRemote: true })).toBe(
    'https://gitea.example/api/v1'
  )

  // The env override keeps its documented process-wide reach for uninferable remotes.
  vi.stubEnv('ORCA_GITEA_API_BASE_URL', 'https://env.gitea.example')
  expect(giteaApiBaseUrlForRepo(repo)).toBe('https://env.gitea.example/api/v1')
  vi.unstubAllEnvs()
})

function stubHttp(fetch: (...args: never[]) => Promise<Response>): void {
  setMainHttpClient({ fetch: fetch as MainHttpClient['fetch'], proxySession: () => null })
}
