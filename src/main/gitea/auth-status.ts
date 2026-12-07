import { requestJsonAtBase } from './api-request'
import { getGiteaAuthConfig } from './auth-config'
import {
  getGiteaCliState,
  giteaCliAccountLabel,
  giteaCliAuthFields,
  type GiteaCliAuthFields
} from './cli-logins'
import { giteaEnvToken } from './transport'

export type GiteaAuthStatus = {
  configured: boolean
  authenticated: boolean
  account: string | null
  baseUrl: string | null
  baseUrlFromEnv?: boolean
  tokenConfigured: boolean
} & GiteaCliAuthFields

export async function getGiteaAuthStatus(
  options: { force?: boolean } = {}
): Promise<GiteaAuthStatus> {
  const cli = await getGiteaCliState(options)
  if (cli.logins.length > 0) {
    return {
      configured: true,
      authenticated: true,
      account: giteaCliAccountLabel(cli.logins),
      baseUrl: cli.logins[0].url,
      baseUrlFromEnv: getGiteaAuthConfig().apiBaseUrlFromEnv === true,
      tokenConfigured: giteaEnvToken() !== null,
      ...giteaCliAuthFields(cli)
    }
  }
  return { ...(await getGiteaTokenAuthStatus()), ...giteaCliAuthFields(cli) }
}

type GiteaTokenAuthStatus = Omit<GiteaAuthStatus, keyof GiteaCliAuthFields>

async function getGiteaTokenAuthStatus(): Promise<GiteaTokenAuthStatus> {
  const config = getGiteaAuthConfig()
  const tokenConfigured = config.token !== null
  const baseUrlFromEnv = config.apiBaseUrlFromEnv === true
  if (!config.apiBaseUrl) {
    return {
      configured: false,
      authenticated: false,
      account: null,
      baseUrl: null,
      baseUrlFromEnv,
      tokenConfigured
    }
  }

  if (!tokenConfigured) {
    const version = await requestJsonAtBase<{ version?: string }>(config.apiBaseUrl, '/version', {
      timeoutMs: 4000
    })
    return {
      configured: version !== null,
      authenticated: false,
      account: null,
      baseUrl: config.apiBaseUrl,
      baseUrlFromEnv,
      tokenConfigured
    }
  }

  const user = await requestJsonAtBase<{
    login?: string | null
    username?: string | null
    full_name?: string | null
  }>(config.apiBaseUrl, '/user', { timeoutMs: 4000 })
  return {
    configured: true,
    authenticated: user !== null,
    account: user?.login ?? user?.username ?? user?.full_name ?? null,
    baseUrl: config.apiBaseUrl,
    baseUrlFromEnv,
    tokenConfigured
  }
}
