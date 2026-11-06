import { ExternalLink, Terminal } from 'lucide-react'
import { GiteaIcon } from '../../icons/GiteaIcon'
import { Button } from '@/components/ui/button'
import { IntegrationCardShell } from '../presentation/integration-card-shell'
import { useIntegrationCommandRowClass } from '../presentation/integration-card-presentation'
import {
  integrationStatusLabel,
  ProviderAccountScopeDetails,
  RecheckButton
} from './cli-source-control-integration-cards'
import {
  usePreflightCardStatuses,
  type ReviewProviderCardProps
} from './source-control-preflight-card-status'
import { GiteaServerUrlForm } from './GiteaServerUrlForm'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

const GT_INSTALL_URL = 'https://gitea.com/gitea/cli#installation'
const GT_LOGIN_DOCS_URL = 'https://gitea.com/gitea/cli#log-in-to-gitea-from-gt'

export function GiteaIntegrationCard({
  hostScope,
  pickedPreflight
}: ReviewProviderCardProps): React.JSX.Element {
  const t = useTranslate()
  const { statuses, unavailable, unreachableNote, canRecheck, host, refresh } =
    usePreflightCardStatuses('gitea', pickedPreflight)
  const status = unavailable ? 'unavailable' : statuses.giteaStatus
  const connected = status === 'connected'
  const commandRowClass = useIntegrationCommandRowClass()
  const target = host?.target ?? null
  const hostKey = !target
    ? 'pending'
    : target.kind === 'environment'
      ? `environment:${target.environmentId}`
      : 'local'
  const reCheckLabel = t(
    'auto.components.settings.cli.source.control.integration.cards.d5b3be8ecd',
    'Re-check'
  )

  return (
    <IntegrationCardShell
      icon={<GiteaIcon className="size-5" />}
      name="Gitea"
      actions={
        unreachableNote ? <RecheckButton onClick={canRecheck === false ? null : refresh} /> : null
      }
      description={
        unreachableNote ?? (
          <>
            {t(
              'auto.components.settings.cli.source.control.integration.cards.giteaViaPrefix',
              'Pull requests, Actions jobs, and comments via the'
            )}{' '}
            <span className="font-mono text-[11px]">
              {statuses.giteaCli === 'tea' ? 'tea' : 'gt'}
            </span>{' '}
            {t('auto.components.settings.cli.source.control.integration.cards.a47f71e357', 'CLI.')}
            {connected && statuses.giteaAccount ? (
              <span className="block">{statuses.giteaAccount}</span>
            ) : null}
          </>
        )
      }
      checking={status === 'checking'}
      statusTone={connected ? 'connected' : 'attention'}
      statusLabel={integrationStatusLabel(status, t)}
    >
      <ProviderAccountScopeDetails host={host} hostScope={hostScope}>
        {status !== 'checking' && !connected && !unreachableNote ? (
          status === 'unavailable' ? (
            <>
              <p className="text-xs text-muted-foreground">
                {t(
                  'auto.components.settings.cli.source.control.integration.cards.giteaUnavailable',
                  'Gitea CLI status is not available in this runtime yet.'
                )}
              </p>
              <Button variant="ghost" size="sm" onClick={refresh}>
                {reCheckLabel}
              </Button>
            </>
          ) : status === 'not-installed' ? (
            <>
              <p className="text-xs text-muted-foreground">
                {t(
                  'auto.components.settings.cli.source.control.integration.cards.giteaInstallHint',
                  'Install the Gitea CLI (gt) to enable pull requests, Actions jobs, and comments.'
                )}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={(event) => openAppHttpLink(GT_INSTALL_URL, { event })}
                >
                  <ExternalLink className="size-3.5 mr-1.5" />
                  {t(
                    'auto.components.settings.cli.source.control.integration.cards.giteaInstall',
                    'Install Gitea CLI'
                  )}
                </Button>
                <Button variant="ghost" size="sm" onClick={refresh}>
                  {reCheckLabel}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                {t(
                  'auto.components.settings.cli.source.control.integration.cards.giteaLoginHint',
                  'The Gitea CLI is installed but has no login for your server. Run this command in a terminal:'
                )}
              </p>
              <div className={commandRowClass}>
                <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                {t(
                  'auto.components.settings.cli.source.control.integration.cards.giteaLoginCommand',
                  'gt auth login --host <gitea-url>'
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={(event) => openAppHttpLink(GT_LOGIN_DOCS_URL, { event })}
                >
                  <ExternalLink className="size-3.5 mr-1.5" />
                  {t(
                    'auto.components.settings.cli.source.control.integration.cards.8cbc39f862',
                    'Learn more'
                  )}
                </Button>
                <Button variant="ghost" size="sm" onClick={refresh}>
                  {reCheckLabel}
                </Button>
              </div>
            </>
          )
        ) : null}
        {status !== 'checking' && status !== 'unavailable' && !unreachableNote ? (
          <GiteaServerUrlForm
            key={hostKey}
            target={target}
            envOverrideActive={statuses.giteaBaseUrlFromEnv}
            onSaved={refresh}
          />
        ) : null}
      </ProviderAccountScopeDetails>
    </IntegrationCardShell>
  )
}
