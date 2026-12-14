// Which of a bot's automation chats `orca bot chats prune` may delete. A chat qualifies only when an
// automation run sent its first prompt and nothing about it is still live, owed or a person's: every
// session of its /clear lineage is judged, and any one reason keeps the whole chat.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import type {
  BotChatPruneKeepReason,
  BotChatPruneKept,
  BotChatPruneRow
} from '../../../../shared/bots/bot-chats-prune'
import type { AutomationChatJournalFacts } from './automation-chat-journal-facts'

export type AutomationChatSources = {
  /** Every record in the bot's home (background runs left out). */
  records: readonly AgentSessionRecord[]
  rootOf: (sessionId: string) => string
  /** The /clear roots of every bot's Homes, the owner's and teammates'. */
  homeRoots: ReadonlySet<string>
  journal: (sessionId: string) => AutomationChatJournalFacts | null
  loaded: (sessionId: string) => boolean
  tabOpen: (sessionId: string) => boolean
  /** Tabless but still open; the quiet close, not prune, ends these. */
  inBackground: (sessionId: string) => boolean
  /** Neither in a tab nor in the background, and the background list has settled. */
  explicitlyClosed: (sessionId: string) => boolean
  threadLinked: (sessionIds: readonly string[]) => boolean
  /** Sessions an item that is not done or canceled names as its chat. */
  openItemChats: ReadonlySet<string>
  /** Sessions coordinating a Run with a task not completed or failed. */
  openRunCoordinators: ReadonlySet<string>
  /** Sessions that created or work on a dispatch not yet settled. */
  openDispatchSessions: ReadonlySet<string>
}

export type AutomationChatFilter = {
  botId: string
  /** An automation id or name (any case); null: any automation. */
  automation: string | null
  /** Chats active at or after this time stay. */
  cutoffMs: number
}

export type AutomationChatCandidate = BotChatPruneRow & { records: AgentSessionRecord[] }

/** Not continued by a committed /clear: the session running the chat now. */
const isHead = (record: AgentSessionRecord): boolean =>
  !(
    record.conversationCommand?.command === 'clear' &&
    record.conversationCommand.phase === 'committed' &&
    record.conversationCommand.replacementSessionId
  )

const automationMatches = (
  automation: { id: string; name: string | null },
  selector: string | null
): boolean =>
  selector === null ||
  automation.id === selector ||
  automation.name?.toLowerCase() === selector.toLowerCase()

function lineages(sources: AutomationChatSources): Map<string, AgentSessionRecord[]> {
  const byRoot = new Map<string, AgentSessionRecord[]>()
  for (const record of sources.records) {
    const root = sources.rootOf(record.sessionId)
    byRoot.set(root, [...(byRoot.get(root) ?? []), record])
  }
  return byRoot
}

function keepReasons(
  sources: AutomationChatSources,
  filter: AutomationChatFilter,
  root: string,
  records: readonly AgentSessionRecord[],
  facts: readonly (AutomationChatJournalFacts | null)[],
  row: BotChatPruneRow,
  automationBotId: string | null
): BotChatPruneKeepReason[] {
  const ids = records.map((record) => record.sessionId)
  const any = (test: (id: string) => boolean) => ids.some(test)
  const checks: [BotChatPruneKeepReason, boolean][] = [
    ['too-recent', row.lastActivityAt >= filter.cutoffMs],
    ['other-bot-automation', automationBotId !== null && automationBotId !== filter.botId],
    ['home', sources.homeRoots.has(root) || any((id) => sources.homeRoots.has(id))],
    ['group', any(isBotGroupMemberSession)],
    ['lease-live', records.some((record) => record.lease.claimStatus !== 'released')],
    ['loaded', any(sources.loaded)],
    ['tab-open', any(sources.tabOpen)],
    ['background-open', any(sources.inBackground)],
    [
      'close-unsettled',
      any(
        (id) => !sources.tabOpen(id) && !sources.inBackground(id) && !sources.explicitlyClosed(id)
      )
    ],
    ['thread-linked', sources.threadLinked([root, ...ids])],
    ['journal-unreadable', facts.some((fact) => fact === null)],
    ['journal-busy', facts.some((fact) => fact?.busy === true)],
    ['open-items', any((id) => sources.openItemChats.has(id))],
    ['open-run-tasks', any((id) => sources.openRunCoordinators.has(id))],
    ['open-dispatch', any((id) => sources.openDispatchSessions.has(id))],
    ['owner-spoke', facts.some((fact) => fact?.personSpoke === true)]
  ]
  return checks.flatMap(([reason, keep]) => (keep ? [reason] : []))
}

/** The bot's automation chats the filter names: those to delete, and those kept with every reason. */
export function selectAutomationChats(
  sources: AutomationChatSources,
  filter: AutomationChatFilter
): { candidates: AutomationChatCandidate[]; kept: BotChatPruneKept[] } {
  const candidates: AutomationChatCandidate[] = []
  const kept: BotChatPruneKept[] = []
  for (const [root, unordered] of lineages(sources)) {
    const records = [...unordered].sort((a, b) => a.createdAt - b.createdAt)
    const first = records.find((record) => record.sessionId === root) ?? records[0]
    // Only a chat an automation started is ever a candidate; any other chat is not this command's.
    const rootFacts = first ? sources.journal(first.sessionId) : null
    const automation = rootFacts?.automation
    if (!first || !automation || !automationMatches(automation, filter.automation)) {
      continue
    }
    const facts = records.map((record) =>
      record === first ? rootFacts : sources.journal(record.sessionId)
    )
    const head = records.find(isHead) ?? records.at(-1) ?? first
    const lastActivityAt = Math.max(
      ...records.flatMap((record) => [
        record.createdAt,
        record.updatedAt,
        record.lastTurn?.at ?? 0,
        record.reopenedAt ?? 0
      ]),
      ...facts.map((fact) => fact?.lastActivityAt ?? 0)
    )
    const row: BotChatPruneRow = {
      id: root,
      title: head.conversationName ?? first.conversationName ?? null,
      createdAt: first.createdAt,
      lastActivityAt,
      automation: { id: automation.id, name: automation.name },
      sessionIds: records.map((record) => record.sessionId)
    }
    const reasons = keepReasons(sources, filter, root, records, facts, row, automation.botId)
    if (reasons.length > 0) {
      kept.push({ ...row, reasons })
    } else {
      candidates.push({ ...row, records })
    }
  }
  const newestFirst = (a: BotChatPruneRow, b: BotChatPruneRow) => b.createdAt - a.createdAt
  return { candidates: candidates.sort(newestFirst), kept: kept.sort(newestFirst) }
}
