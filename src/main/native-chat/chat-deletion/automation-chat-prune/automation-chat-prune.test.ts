import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../../../shared/bot-types'
import Database from '../../../sqlite/sync-database'
import { openJournalDomainDatabase } from '../../agent-session-journal/database/journal-domain-database'
import { writeDeletedChat } from '../../agent-session-journal/journal-deleted-chats'
import type { StructuredAgentSessionHost } from '../../agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../agent-session-wire/host/structured-agent-session-registry'
import { readSessionJournalFacts } from './automation-chat-journal-facts'
import { pruneAutomationChats, type AutomationChatPruneRuntime } from './automation-chat-prune'
import { selectAutomationChats } from './automation-chat-prune-select'

const HOME_WS = 'folder:bot-home'
const AUTOMATION = 'auto-1'
const DAY = 24 * 60 * 60 * 1000
const NOW = 1_800_000_000_000
const OLD = NOW - 3 * DAY
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const cleanup: (() => void)[] = []
afterEach(() => {
  setStructuredAgentSessionHost(null)
  for (const step of cleanup.splice(0).toReversed()) {
    step()
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'chat-prune-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function openDomain(dir: string) {
  const path = join(dir, 'agent-session-domain.db')
  const { db } = openJournalDomainDatabase(path)
  cleanup.push(() => db.close())
  return { db, path }
}

type Prompt = 'automation' | 'person' | 'mail'

/** One chat's journal: its prompts in order, and whether an item is still running. */
function seedJournal(
  db: Database.Database,
  sessionId: string,
  prompts: Prompt[],
  opts: { running?: boolean; at?: number } = {}
): void {
  db.prepare(
    `INSERT INTO journal_chat_state(session_id, workspace_id, epoch, last_activity_at)
     VALUES (?, ?, 'e1', ?)`
  ).run(sessionId, HOME_WS, opts.at ?? OLD)
  const insert = db.prepare(
    `INSERT INTO journal_items(session_id, epoch, item_id, ordinal, revision, sequence,
       sequence_index, owner_fence, prompt, lifecycle_state, payload_json)
     VALUES (?, 'e1', ?, ?, 0, ?, 0, 1, ?, ?, ?)`
  )
  prompts.forEach((kind, index) => {
    const body =
      kind === 'automation'
        ? {
            kind: 'message',
            origin: 'automation-run',
            automationRun: { automation: { id: AUTOMATION, name: 'Inbox sweep' } }
          }
        : kind === 'mail'
          ? { kind: 'message', from: { kind: 'agent' } }
          : { kind: 'message', typedBy: { by: 'host' } }
    insert.run(sessionId, `p${index}`, index, index + 1, 1, null, JSON.stringify({ body }))
  })
  if (opts.running) {
    insert.run(sessionId, 'turn', 99, 99, 0, 'running', '{}')
  }
}

function record(
  sessionId: string,
  opts: { claim?: string; at?: number; nativeIds?: string[]; claudeHome?: string } = {}
): AgentSessionRecord {
  const at = opts.at ?? OLD
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the prune reads only these fields of a record.
  return {
    sessionId,
    provider: 'claude',
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: opts.claudeHome ?? '/nonexistent' },
    location: { workspaceId: HOME_WS },
    lease: { claimStatus: opts.claim ?? 'released' },
    providerHandleChain: (opts.nativeIds ?? []).map((nativeId) => ({ handle: { nativeId } })),
    conversationName: `chat ${sessionId.slice(-2)}`,
    createdAt: at,
    updatedAt: at
  } as unknown as AgentSessionRecord
}

// The selection is the safety boundary an agent may invoke: each hold must keep its chat.
it('selects only quiet automation chats, keeping each held one with its reason', () => {
  const { db } = openDomain(tempDir())
  const ids = Array.from({ length: 13 }, (_, n) => uuid(n + 1))
  const [
    quiet,
    spoke,
    busy,
    item,
    run,
    recent,
    live,
    home,
    manual,
    mailed,
    background,
    unsettled,
    linked
  ] = ids
  for (const id of [quiet, item, run, live, home, background, unsettled, linked]) {
    seedJournal(db, id, ['automation'])
  }
  seedJournal(db, spoke, ['automation', 'mail', 'person'])
  seedJournal(db, busy, ['automation'], { running: true })
  seedJournal(db, recent, ['automation'], { at: NOW - 1000 })
  seedJournal(db, manual, ['person', 'automation'])
  seedJournal(db, mailed, ['automation', 'mail'])

  const result = selectAutomationChats(
    {
      records: ids.map((id) => record(id, id === live ? { claim: 'live' } : {})),
      rootOf: (id) => id,
      homeRoots: new Set([home]),
      journal: (id) => readSessionJournalFacts(db, id),
      loaded: () => false,
      tabOpen: () => false,
      inBackground: (id) => id === background,
      explicitlyClosed: (id) => id !== background && id !== unsettled,
      threadLinked: (chatIds) => chatIds.includes(linked),
      openItemChats: new Set([item]),
      openRunCoordinators: new Set([run]),
      openDispatchSessions: new Set()
    },
    { botId: 'bot-1', automation: 'inbox SWEEP', cutoffMs: NOW - DAY }
  )

  expect(result.candidates.map((chat) => chat.id).sort()).toEqual([quiet, mailed].sort())
  expect(Object.fromEntries(result.kept.map((chat) => [chat.id, chat.reasons]))).toEqual({
    [spoke]: ['owner-spoke'],
    [busy]: ['journal-busy'],
    [item]: ['open-items'],
    [run]: ['open-run-tasks'],
    [recent]: ['too-recent'],
    [live]: ['lease-live'],
    [home]: ['home'],
    [background]: ['background-open'],
    [unsettled]: ['close-unsettled'],
    [linked]: ['thread-linked']
  })
})

function fingerprint(paths: string[]): string {
  const hash = createHash('sha256')
  for (const path of paths) {
    hash.update(path).update(existsSync(path) ? readFileSync(path) : 'missing')
  }
  return hash.digest('hex')
}

it('previews without writing, then deletes only the transcripts its tombstone names', async () => {
  const dir = tempDir()
  const { db, path } = openDomain(dir)
  const claudeHome = join(dir, '.claude')
  const projects = join(claudeHome, 'projects')
  const [chat, other, convChat, convShared, convOther] = [1, 2, 11, 12, 13].map(uuid)
  const write = (file: string, text = 'x'.repeat(10)) => {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, text)
  }
  const own = [
    join(projects, '-p-a', `${convChat}.jsonl`),
    join(projects, '-p-a', convChat, 'subagents', 'agent.jsonl')
  ]
  const kept = [
    join(projects, '-p-a', `${convOther}.jsonl`),
    // A fork still running names this conversation too.
    join(projects, '-p-b', `${convShared}.jsonl`),
    join(dir, 'elsewhere', `${convChat}.jsonl`)
  ]
  for (const file of [...own, ...kept]) {
    write(file)
  }
  seedJournal(db, chat, ['automation'])
  seedJournal(db, other, ['automation', 'person'])
  let records = [
    record(chat, { claudeHome, nativeIds: [convChat, convShared] }),
    record(other, { claudeHome, nativeIds: [convOther, convShared] })
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the prune reads only these host members.
  const host = {
    deps: {
      store: {
        listRecords: () => records,
        listConversations: () => records,
        getConversation: (id: string) => records.find((entry) => entry.sessionId === id),
        getVisibleSessionTabIndex: () => -1,
        isSessionInBackground: () => false,
        isSessionExplicitlyClosed: () => true
      }
    },
    hasSession: () => false,
    isSessionTabVisible: () => false
  } as unknown as StructuredAgentSessionHost
  setStructuredAgentSessionHost(host)
  const orchestration = new Database(':memory:')
  cleanup.push(() => orchestration.close())
  orchestration.exec(`CREATE TABLE runs(id TEXT, coordinator_orca_session_id TEXT);
    CREATE TABLE tasks(run_id TEXT, status TEXT);
    CREATE TABLE dispatch_contexts(assignee_orca_session_id TEXT, creator_orca_session_id TEXT, status TEXT);`)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the prune reads only these fields of a bot.
  const bot = { id: 'bot-1', name: 'Ranger', folderWorkspaceId: 'bot-home' } as Bot
  const runtime: AutomationChatPruneRuntime = {
    ensureStructuredAgentSessionHost: async () => {},
    bots: { list: () => [bot] },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    getOrchestrationDb: () => ({ db: orchestration })
  }
  const deleteChat = vi.fn(async (sessionId: string) => {
    writeDeletedChat(db, {
      chatId: sessionId,
      sessionIds: [sessionId],
      conversations: [convChat, convShared].map((id) => ({
        provider: 'claude',
        providerSessionId: id
      }))
    })
    records = records.filter((entry) => entry.sessionId !== sessionId)
    return { outcome: 'deleted' as const }
  })
  const deps = {
    deleteChat,
    openJournal: () => new Database(path, { readonly: true }),
    openItemChats: async () => new Set<string>()
  }
  const request = { bot, automation: null, olderThanDays: 1, now: NOW }
  const watched = [path, `${path}-wal`, ...own, ...kept]
  const before = fingerprint(watched)

  const preview = await pruneAutomationChats(runtime, { ...request, apply: false }, deps)

  expect(deleteChat).not.toHaveBeenCalled()
  expect(fingerprint(watched)).toBe(before)
  expect(preview.deleted.map((entry) => entry.id)).toEqual([chat])
  expect(preview.deleted[0]?.transcripts.map((file) => file.path).sort()).toEqual(
    [own[0], join(projects, '-p-a', convChat)].sort()
  )
  expect(preview.transcriptBytes).toBe(20)
  expect(preview.kept.map((entry) => [entry.id, entry.reasons])).toEqual([[other, ['owner-spoke']]])

  const applied = await pruneAutomationChats(runtime, { ...request, apply: true }, deps)

  expect(deleteChat.mock.calls).toEqual([[chat]])
  expect(applied.deleted.map((entry) => entry.id)).toEqual([chat])
  expect(own.filter(existsSync)).toEqual([])
  expect(existsSync(join(projects, '-p-a', convChat))).toBe(false)
  expect(kept.filter(existsSync)).toEqual(kept)
})
