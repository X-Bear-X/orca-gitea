// What a chat's journal says about it, for `orca bot chats prune`: which automation started it, whether
// a person wrote in it, and whether anything in it is still in flight. Read-only SQL on the domain DB.
import type Database from '../../../sqlite/sync-database'

export type AutomationChatJournalFacts = {
  /** The automation whose run sent the chat's first prompt; null when a person or anything else did. */
  automation: { id: string; name: string | null; botId: string | null } | null
  /** A visible prompt that came neither from an automation nor from an agent's mail. */
  personSpoke: boolean
  /** A running or pending item, an unconfirmed send, or a waiting queued message. */
  busy: boolean
  lastActivityAt: number
}

const FIRST_PROMPT_SQL = `SELECT payload_json FROM journal_items
WHERE session_id=? AND epoch=? AND prompt=1
ORDER BY sequence, sequence_index, ordinal LIMIT 1`

// Every epoch, so an older epoch's rows a retire has not removed yet still count.
const PERSON_PROMPT_SQL = `SELECT 1 FROM journal_items
WHERE session_id=? AND prompt=1 AND hidden=0
  AND (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.body.origin') END) IS NULL
  AND (CASE WHEN json_valid(payload_json) THEN json_type(payload_json,'$.body.from') END) IS NULL
LIMIT 1`

const BUSY_SQL = `SELECT 1 WHERE EXISTS (SELECT 1 FROM journal_items
    WHERE session_id=?1 AND hidden=0 AND (lifecycle_state IN ('running','pending') OR live_work=1))
  OR EXISTS (SELECT 1 FROM journal_submission_attempts
    WHERE session_id=?1 AND current=1 AND dispatch_state IN ('pending','unknown'))
  OR EXISTS (SELECT 1 FROM journal_queue_cards
    WHERE session_id=?1 AND state IN ('waiting','returned'))`

const CHAT_STATE_SQL = `SELECT epoch, last_activity_at FROM journal_chat_state WHERE session_id=?`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** `value[key]` when value is an object; undefined otherwise. */
const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null

function parsed(payload: unknown): unknown {
  if (typeof payload !== 'string') {
    return undefined
  }
  try {
    return JSON.parse(payload)
  } catch {
    return undefined
  }
}

function automationOf(payload: unknown): AutomationChatJournalFacts['automation'] {
  const body = field(parsed(payload), 'body')
  if (field(body, 'origin') !== 'automation-run') {
    return null
  }
  const automation = field(field(body, 'automationRun'), 'automation')
  const id = text(field(automation, 'id'))
  return id
    ? {
        id,
        name: text(field(automation, 'name')),
        botId: text(field(field(automation, 'bot'), 'botId'))
      }
    : null
}

/** One session's facts; null when the journal has no chat state for it (nothing to judge by). */
export function readSessionJournalFacts(
  db: Database.Database,
  sessionId: string
): AutomationChatJournalFacts | null {
  const state = db.prepare(CHAT_STATE_SQL).get(sessionId)
  if (!state) {
    return null
  }
  const epoch = typeof state.epoch === 'string' ? state.epoch : null
  const first = epoch ? db.prepare(FIRST_PROMPT_SQL).get(sessionId, epoch) : undefined
  return {
    automation: automationOf(first?.payload_json),
    personSpoke: db.prepare(PERSON_PROMPT_SQL).get(sessionId) !== undefined,
    busy: db.prepare(BUSY_SQL).get(sessionId) !== undefined,
    lastActivityAt: Number(state.last_activity_at ?? 0)
  }
}

/** The tombstone a delete wrote for this chat: the provider conversations it named. */
export function readTombstoneConversations(
  db: Database.Database,
  chatId: string
): { provider: string; providerSessionId: string }[] | null {
  const row = db
    .prepare('SELECT value FROM agent_session_store_meta WHERE key=?')
    .get(`chat.deleted:${chatId}`)
  if (!row) {
    return null
  }
  const conversations = field(parsed(row.value), 'conversations')
  if (!Array.isArray(conversations)) {
    return null
  }
  return conversations.flatMap((entry: unknown) => {
    const provider = text(field(entry, 'provider'))
    const providerSessionId = text(field(entry, 'providerSessionId'))
    return provider && providerSessionId ? [{ provider, providerSessionId }] : []
  })
}
