// What `orca bot chats prune` reports: each automation chat it deletes or keeps, and why it keeps one.

export const BOT_CHATS_PRUNE_DEFAULT_DAYS = 1

export type BotChatPruneKeepReason =
  | 'too-recent'
  | 'other-bot-automation'
  | 'home'
  | 'group'
  | 'lease-live'
  | 'loaded'
  | 'tab-open'
  | 'background-open'
  | 'close-unsettled'
  | 'thread-linked'
  | 'journal-busy'
  | 'journal-unreadable'
  | 'open-items'
  | 'open-run-tasks'
  | 'open-dispatch'
  | 'owner-spoke'
  | 'delete-refused'

export type BotChatPruneTranscript = {
  provider: string
  providerSessionId: string
  path: string
  bytes: number
}

export type BotChatPruneRow = {
  /** The chat's /clear root, as `orca bot chats` lists it. */
  id: string
  title: string | null
  createdAt: number
  lastActivityAt: number
  automation: { id: string; name: string | null }
  sessionIds: string[]
}

export type BotChatPruneKept = BotChatPruneRow & {
  reasons: BotChatPruneKeepReason[]
  /** Set with delete-refused: deleteOrcaChat's own reason. */
  detail?: string
}

export type BotChatPruneDeleted = BotChatPruneRow & {
  transcripts: BotChatPruneTranscript[]
  /** Transcript files that could not be removed; the chat itself is deleted. */
  transcriptErrors?: string[]
}

export type BotChatsPruneResult = {
  bot: string
  applied: boolean
  olderThanDays: number
  automation: string | null
  /** Previewed: would go. Applied: went. */
  deleted: BotChatPruneDeleted[]
  kept: BotChatPruneKept[]
  transcriptBytes: number
}

export const BOT_CHAT_PRUNE_REASON_TEXT: Record<BotChatPruneKeepReason, string> = {
  'too-recent': 'active more recently than --older-than',
  'other-bot-automation': "started by another bot's automation",
  home: 'a Home Chat',
  group: 'a group member chat',
  'lease-live': 'its agent lease is still held',
  loaded: 'open in the chat host (may be running)',
  'tab-open': 'its tab is open',
  'background-open': 'still open in the background (the 7-day quiet close closes it first)',
  'close-unsettled': 'Orca has not yet settled whether it is closed',
  'thread-linked': 'linked to an external conversation thread',
  'journal-busy': 'a turn, send or queued message is still in flight',
  'journal-unreadable': 'its journal could not be read',
  'open-items': 'an item linked to it is not done or canceled',
  'open-run-tasks': 'a Run it coordinates has unfinished tasks',
  'open-dispatch': 'a worker dispatch it is part of is still open',
  'owner-spoke': 'a person wrote in it',
  'delete-refused': 'Orca refused to delete it'
}
