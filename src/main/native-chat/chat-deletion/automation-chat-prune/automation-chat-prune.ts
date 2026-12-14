// `orca bot chats prune`: gathers what each of a bot's automation chats still holds (journal, items,
// Runs, dispatches, tabs), selects the quiet ones, and with `apply` deletes each through deleteOrcaChat,
// then the agent CLI's own transcripts of exactly the conversations its tombstone names.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../../../shared/bot-types'
import { botHomeRoots } from '../../../../shared/bots/bot-home-of'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import { BOT_ITEM_OPEN_STATUSES } from '../../../../shared/bots/bot-items'
import type {
  BotChatPruneDeleted,
  BotChatPruneKept,
  BotChatsPruneResult
} from '../../../../shared/bots/bot-chats-prune'
import type { OrcaChatDeleteResult } from '../../../../shared/agent-session/chat-deletion/orca-chat-delete'
import Database from '../../../sqlite/sync-database'
import { getProfileUserDataPath } from '../../../orca-profiles/profile-storage-paths'
import { journalDomainDatabasePath } from '../../agent-session-journal/database/journal-host-database'
import { getStructuredAgentSessionHost } from '../../agent-session-wire/host/structured-agent-session-registry'
import { createCanonicalOrcaSessionResolver } from '../../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { isBotBackgroundRun } from '../../../bots/bot-background-run-records'
import { botItemsFileExists, botItemsStoreFile } from '../../../bots/bot-items-input'
import type { OrcaRuntimeService } from '../../../runtime/orca-runtime'
import { deleteOrcaChat } from '../orca-chat-delete'
import { isThreadLinkedChat } from '../../../bots/bot-finished-chat-close'
import {
  readSessionJournalFacts,
  readTombstoneConversations
} from './automation-chat-journal-facts'
import {
  selectAutomationChats,
  type AutomationChatCandidate,
  type AutomationChatSources
} from './automation-chat-prune-select'
import {
  conversationKey,
  findTranscriptFiles,
  recordConversations,
  removeTranscriptFiles,
  type TranscriptConversation
} from './provider-transcript-files'

const DAY_MS = 24 * 60 * 60 * 1000
const OPEN_ITEMS_PAGE = 10_000

export type AutomationChatPruneRuntime = {
  ensureStructuredAgentSessionHost: () => Promise<unknown>
  bots: Pick<OrcaRuntimeService['bots'], 'list'>
  lookAround: Pick<OrcaRuntimeService['lookAround'], 'botOfLook' | 'botOfTidyUp'>
  getOrchestrationDb: () => { db: Database.Database }
} & Partial<Pick<OrcaRuntimeService, 'getExternalConversationSeam' | 'requireStore'>>

export type AutomationChatPruneRequest = {
  bot: Bot
  automation: string | null
  olderThanDays: number
  apply: boolean
  now?: number
}

export type AutomationChatPruneDeps = {
  deleteChat: (sessionId: string) => Promise<OrcaChatDeleteResult>
  openJournal: () => Database.Database
  /** Sessions an open item names; throws when the items can't be read, so nothing is deleted. */
  openItemChats: (sessionIds: readonly string[]) => Promise<Set<string>>
}

const ENDED_TASKS = `('completed','failed')`
const ENDED_DISPATCHES = `('completed','failed','circuit_broken')`

function sessionSet(rows: readonly Record<string, unknown>[]): Set<string> {
  return new Set(rows.flatMap((row) => (typeof row.sid === 'string' ? [row.sid] : [])))
}

/** Sessions coordinating a Run with unfinished tasks, and sessions in an unsettled dispatch. */
function readOrchestrationHolds(
  runtime: AutomationChatPruneRuntime,
  sessionIds: readonly string[]
): { runs: Set<string>; dispatches: Set<string> } {
  const db = runtime.getOrchestrationDb().db
  const ids = JSON.stringify(sessionIds)
  const runs = db
    .prepare(
      `SELECT DISTINCT r.coordinator_orca_session_id AS sid FROM runs r
       JOIN tasks t ON t.run_id = r.id
       WHERE r.coordinator_orca_session_id IN (SELECT value FROM json_each(?))
         AND t.status NOT IN ${ENDED_TASKS}`
    )
    .all(ids)
  const dispatches = db
    .prepare(
      `SELECT assignee_orca_session_id AS sid FROM dispatch_contexts
       WHERE assignee_orca_session_id IN (SELECT value FROM json_each(?1))
         AND status NOT IN ${ENDED_DISPATCHES}
       UNION SELECT creator_orca_session_id AS sid FROM dispatch_contexts
       WHERE creator_orca_session_id IN (SELECT value FROM json_each(?1))
         AND status NOT IN ${ENDED_DISPATCHES}`
    )
    .all(ids)
  return { runs: sessionSet(runs), dispatches: sessionSet(dispatches) }
}

/** Sessions any bot's open item names as its chat. Throws when the items can't be read. */
async function readOpenItemChats(
  runtime: Pick<OrcaRuntimeService, 'bots' | 'botItems'>,
  sessionIds: readonly string[]
): Promise<Set<string>> {
  const chats = new Set<string>()
  if (
    sessionIds.length === 0 ||
    !(await botItemsFileExists(botItemsStoreFile(getProfileUserDataPath())))
  ) {
    return chats
  }
  const store = runtime.botItems.store(false)
  for (const bot of runtime.bots.list()) {
    const { items } = await store.list({
      botId: bot.id,
      statuses: BOT_ITEM_OPEN_STATUSES,
      chatIds: sessionIds,
      limit: OPEN_ITEMS_PAGE
    })
    for (const item of items) {
      if (item.chatId) {
        chats.add(item.chatId)
      }
    }
  }
  return chats
}

/** Every conversation still named by a record that is not being deleted: its files are never touched. */
function conversationsInUse(excluding: ReadonlySet<string>): Set<string> {
  const records = getStructuredAgentSessionHost()?.deps.store.listRecords() ?? []
  return new Set(
    recordConversations(records.filter((record) => !excluding.has(record.sessionId))).map(
      conversationKey
    )
  )
}

async function transcriptsOf(
  conversations: readonly TranscriptConversation[],
  excluding: ReadonlySet<string>
) {
  const inUse = conversationsInUse(excluding)
  return findTranscriptFiles(conversations.filter((c) => !inUse.has(conversationKey(c))))
}

/** Deletes one chat; its transcripts follow only once the delete stands. */
async function deleteCandidate(
  candidate: AutomationChatCandidate,
  deps: AutomationChatPruneDeps,
  journal: Database.Database
): Promise<{ deleted: BotChatPruneDeleted } | { kept: BotChatPruneKept }> {
  const { records, ...row } = candidate
  const result = await deps.deleteChat(candidate.id)
  if (result.outcome !== 'deleted') {
    return { kept: { ...row, reasons: ['delete-refused'], detail: result.reason } }
  }
  // The tombstone is what the delete forgot; a conversation it doesn't name is left alone.
  const tombstone = readTombstoneConversations(journal, candidate.id)
  const named = new Set((tombstone ?? []).map(conversationKey))
  const conversations = recordConversations(records).filter((c) => named.has(conversationKey(c)))
  const transcripts = await transcriptsOf(conversations, new Set(row.sessionIds)).catch(
    (error: unknown) => {
      console.warn('[chat-prune] could not list transcripts of a deleted chat', error)
      return []
    }
  )
  const errors = await removeTranscriptFiles(transcripts)
  if (errors.length > 0) {
    console.warn('[chat-prune] some transcripts of a deleted chat stay', errors)
  }
  return {
    deleted: { ...row, transcripts, ...(errors.length > 0 ? { transcriptErrors: errors } : {}) }
  }
}

function sourcesFor(
  runtime: AutomationChatPruneRuntime,
  bot: Bot,
  journal: Database.Database,
  /** Only this chat's lineage, read again just before its delete. */
  onlyRoot?: string
): Omit<AutomationChatSources, 'openItemChats' | 'openRunCoordinators' | 'openDispatchSessions'> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    throw new Error('The chat host is not running.')
  }
  const resolve = createCanonicalOrcaSessionResolver(readAgentSessionRecordStore())
  const rootOf = (id: string) => (isOrcaSessionId(id) ? resolve(id) : id)
  const records: AgentSessionRecord[] = host.deps.store
    .listRecords()
    .filter(
      (record) =>
        botOfHomeWorkspace([bot], record.location.workspaceId) !== null &&
        !isBotBackgroundRun(runtime.lookAround, record) &&
        (onlyRoot === undefined || rootOf(record.sessionId) === onlyRoot)
    )
  const homeRoots = new Set(
    runtime.bots.list().flatMap((entry) => [...botHomeRoots(entry, rootOf).keys()])
  )
  return {
    records,
    rootOf,
    homeRoots,
    journal: (sessionId) => readSessionJournalFacts(journal, sessionId),
    loaded: host.hasSession,
    tabOpen: (sessionId) => host.isSessionTabVisible(sessionId),
    inBackground: (sessionId) => host.deps.store.isSessionInBackground(sessionId),
    explicitlyClosed: (sessionId) => host.deps.store.isSessionExplicitlyClosed(sessionId),
    threadLinked: (sessionIds) => isThreadLinkedChat(runtime, sessionIds)
  }
}

/** The real delete, and a read-only connection to this profile's chat database. */
export function automationChatPruneDeps(runtime: OrcaRuntimeService): AutomationChatPruneDeps {
  return {
    deleteChat: (sessionId) => deleteOrcaChat(runtime, sessionId),
    openItemChats: (sessionIds) => readOpenItemChats(runtime, sessionIds),
    openJournal: () =>
      new Database(journalDomainDatabasePath(getProfileUserDataPath()), {
        readonly: true,
        fileMustExist: true
      })
  }
}

/** Previews (or with `apply` performs) the prune of one bot's automation chats. */
export async function pruneAutomationChats(
  runtime: AutomationChatPruneRuntime,
  request: AutomationChatPruneRequest,
  deps: AutomationChatPruneDeps
): Promise<BotChatsPruneResult> {
  await runtime.ensureStructuredAgentSessionHost()
  const journal = deps.openJournal()
  try {
    const base = sourcesFor(runtime, request.bot, journal)
    const ids = base.records.map((record) => record.sessionId)
    const holds = readOrchestrationHolds(runtime, ids)
    const sources: AutomationChatSources = {
      ...base,
      openItemChats: await deps.openItemChats(ids),
      openRunCoordinators: holds.runs,
      openDispatchSessions: holds.dispatches
    }
    const now = request.now ?? Date.now()
    const filter = {
      botId: request.bot.id,
      automation: request.automation,
      cutoffMs: now - request.olderThanDays * DAY_MS
    }
    const { candidates, kept } = selectAutomationChats(sources, filter)
    const deleted: BotChatPruneDeleted[] = []
    for (const candidate of candidates) {
      if (request.apply) {
        // Earlier deletes took time: a chat opened, written to or resumed since then stays.
        const again = selectAutomationChats(
          { ...sources, ...sourcesFor(runtime, request.bot, journal, candidate.id) },
          filter
        )
        const fresh = again.candidates.find((entry) => entry.id === candidate.id)
        if (!fresh) {
          kept.push(...again.kept.filter((entry) => entry.id === candidate.id))
          continue
        }
        const outcome = await deleteCandidate(fresh, deps, journal)
        if ('deleted' in outcome) {
          deleted.push(outcome.deleted)
        } else {
          kept.push(outcome.kept)
        }
        continue
      }
      const { records, ...row } = candidate
      const transcripts = await transcriptsOf(recordConversations(records), new Set(row.sessionIds))
      deleted.push({ ...row, transcripts })
    }
    return {
      bot: request.bot.name,
      applied: request.apply,
      olderThanDays: request.olderThanDays,
      automation: request.automation,
      deleted,
      kept,
      transcriptBytes: deleted
        .flatMap((chat) => chat.transcripts)
        .reduce((total, file) => total + file.bytes, 0)
    }
  } finally {
    journal.close()
  }
}
