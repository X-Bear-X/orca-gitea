// `orca bot chats prune`: previews by default; --yes deletes. Text lists each chat it deletes (or
// would), each it keeps with why, and the agent transcripts that go too.
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalNumberFlag, getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_CHAT_ID_PREFIX } from '../../shared/bots/bot-chat-row'
import {
  BOT_CHAT_PRUNE_REASON_TEXT,
  type BotChatPruneRow,
  type BotChatsPruneResult
} from '../../shared/bots/bot-chats-prune'
import { ago, oneLine } from '../workspaces/worktree-ps-format'

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`
}

const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`

function chatLine(chat: BotChatPruneRow, now: number): string {
  const title = oneLine(chat.title)
  return [
    `${BOT_CHAT_ID_PREFIX}${chat.id}`,
    title ? JSON.stringify(title) : '(untitled)',
    `created ${new Date(chat.createdAt).toLocaleString()}`,
    `active ${ago(chat.lastActivityAt, now) ?? 'just now'}`,
    `automation ${chat.automation.name ?? chat.automation.id}`
  ].join('  ')
}

export function formatBotChatsPrune(result: BotChatsPruneResult, now = Date.now()): string {
  const transcripts = result.deleted.flatMap((chat) => chat.transcripts)
  const scope = `${result.automation ? `automation ${result.automation}, ` : ''}quiet ${result.olderThanDays}+ days`
  const lines = [
    result.applied
      ? `Deleted ${result.deleted.length} of ${result.bot}'s automation chats (${scope}); kept ${result.kept.length}.`
      : `Preview: ${result.deleted.length} of ${result.bot}'s automation chats would be deleted (${scope}); ${result.kept.length} stay. Nothing was changed; add --yes to delete.`,
    `Agent transcripts ${result.applied ? 'removed' : 'that go too'}: ${files(transcripts.length)}, ${formatBytes(result.transcriptBytes)}.`
  ]
  if (result.deleted.length > 0) {
    lines.push('', result.applied ? 'Deleted:' : 'Would delete:')
    for (const chat of result.deleted) {
      const bytes = chat.transcripts.reduce((total, file) => total + file.bytes, 0)
      lines.push(`  ${chatLine(chat, now)}`)
      lines.push(`    transcripts: ${files(chat.transcripts.length)}, ${formatBytes(bytes)}`)
      for (const error of chat.transcriptErrors ?? []) {
        lines.push(`    could not remove ${error}`)
      }
    }
  }
  if (result.kept.length > 0) {
    lines.push('', 'Kept:')
    for (const chat of result.kept) {
      lines.push(`  ${chatLine(chat, now)}`)
      const why = chat.reasons.map((reason) =>
        reason === 'delete-refused' && chat.detail
          ? `${BOT_CHAT_PRUNE_REASON_TEXT[reason]} (${chat.detail})`
          : BOT_CHAT_PRUNE_REASON_TEXT[reason]
      )
      lines.push(`    kept: ${why.join('; ')}`)
    }
  }
  return lines.join('\n')
}

export const BOT_CHATS_PRUNE_HANDLERS: Record<string, CommandHandler> = {
  'bot chats prune': async ({ flags, client, json }) => {
    const olderThanDays = getOptionalNumberFlag(flags, 'older-than')
    if (olderThanDays !== undefined && !(olderThanDays > 0)) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--older-than takes a number of days above 0'
      )
    }
    const bot = getOptionalStringFlag(flags, 'bot')
    const automation = getOptionalStringFlag(flags, 'automation')
    const botToken = readInjectedBotToken()
    const result = await client.call<BotChatsPruneResult>('bots.chats.prune', {
      ...callerChat(),
      ...(botToken ? { botToken } : {}),
      ...(bot ? { bot } : {}),
      ...(automation ? { automation } : {}),
      ...(olderThanDays !== undefined ? { olderThanDays } : {}),
      ...(flags.has('yes') ? { apply: true } : {})
    })
    printResult(result, json, (value) => formatBotChatsPrune(value))
  }
}
