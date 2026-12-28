// `bots.chats.prune`: a bot's quiet automation chats, previewed by default, deleted with `apply`. A bot
// prunes only its own; the owner names any bot; another agent only previews. Each delete is
// deleteOrcaChat, behind the selection's fixed holds, so agentSession.delete stays owner-only.
import type { Bot } from '#shared/bot-types'
import {
  BOT_CHATS_PRUNE_DEFAULT_DAYS,
  type BotChatsPruneResult
} from '#shared/bots/bot-chats-prune'
import { BotChatsPrune } from '#shared/rpc-contract/bots-chats-prune-params'
import { BOT_TOKEN_ENDED, botOfCaller, botOfToken } from '../../../../../bots/access/bot-of-caller'
import { LOOK_AROUND_REFUSAL } from '../../../../../bots/bot-look-around-policy'
import {
  automationChatPruneDeps,
  pruneAutomationChats
} from '../../../../../native-chat/chat-deletion/automation-chat-prune/automation-chat-prune'
import { isAgentRpcCaller } from '../../../callers/rpc-caller-identity'
import { InvalidArgumentError, notShared, type RpcContext } from '../../../core'
import { defineLayoutWriteMethod } from '../../../layout-write-method'

/** Who asks: a bot (from its chat, a run token, or a Look around), the owner, or another agent. */
export type BotChatsPruneCaller =
  | { kind: 'owner' }
  | { kind: 'bot'; bot: Bot; lookAround: boolean }
  | { kind: 'agent' }

const AGENT_PREVIEW_ONLY =
  'Only a bot (its own chats) or its owner deletes chats; run it without --yes to preview.'

function botNamed(bots: readonly Bot[], selector: string): Bot {
  const key = selector.toLowerCase()
  const bot =
    bots.find((entry) => entry.id === selector) ??
    bots.find((entry) => entry.name.toLowerCase() === key)
  if (!bot) {
    throw new InvalidArgumentError(`No bot named ${selector}`)
  }
  return bot
}

/** The bot whose chats this caller may prune; throws when it may not prune those, or not delete. */
export function botChatsPruneTarget(
  bots: readonly Bot[],
  caller: BotChatsPruneCaller,
  selector: string | undefined,
  apply: boolean
): Bot {
  if (caller.kind === 'bot') {
    if (selector !== undefined && botNamed(bots, selector).id !== caller.bot.id) {
      throw new InvalidArgumentError(
        `A bot prunes only its own chats: leave out --bot, or name ${caller.bot.name}.`
      )
    }
    if (apply && caller.lookAround) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
    return caller.bot
  }
  if (apply && caller.kind === 'agent') {
    throw new InvalidArgumentError(AGENT_PREVIEW_ONLY)
  }
  if (selector === undefined) {
    throw new InvalidArgumentError('Name the bot with --bot, or run this from the bot’s chat.')
  }
  return botNamed(bots, selector)
}

/** A bot by its run token, else by the chat it runs in; no claim on a person's client or terminal. */
export function botChatsPruneCaller(
  params: { callerSessionId?: string; botToken?: string },
  context: Pick<RpcContext, 'runtime' | 'caller' | 'pairedDeviceId'>
): BotChatsPruneCaller {
  const { runtime, pairedDeviceId } = context
  const token = botOfToken(runtime, params.botToken, pairedDeviceId)
  if (token.kind === 'ended') {
    throw new InvalidArgumentError(BOT_TOKEN_ENDED)
  }
  const sessionBot = botOfCaller(runtime, params.callerSessionId, pairedDeviceId)
  const bot = token.kind === 'bot' ? token.bot : sessionBot
  if (bot) {
    const look = params.callerSessionId
      ? runtime.lookAround.botOfLook(params.callerSessionId)
      : null
    return { kind: 'bot', bot, lookAround: look !== null && pairedDeviceId === undefined }
  }
  // An agent's CLI that names its own non-bot chat, or one calling over a pairing, is not the owner.
  const agentChat = pairedDeviceId === undefined && params.callerSessionId !== undefined
  return isAgentRpcCaller(context.caller) && (agentChat || pairedDeviceId !== undefined)
    ? { kind: 'agent' }
    : { kind: 'owner' }
}

export const BOT_CHATS_PRUNE_METHOD = defineLayoutWriteMethod({
  name: 'bots.chats.prune',
  ...notShared('workspace'),
  callers: { phone: 'refused', teammate: 'refused' },
  params: BotChatsPrune,
  handler: async (params, context): Promise<BotChatsPruneResult> => {
    const { runtime } = context
    runtime.bots.assertEnabled()
    const caller = botChatsPruneCaller(params, context)
    const apply = params.apply === true
    const bot = botChatsPruneTarget(runtime.bots.list(), caller, params.bot, apply)
    return pruneAutomationChats(
      runtime,
      {
        bot,
        automation: params.automation ?? null,
        olderThanDays: params.olderThanDays ?? BOT_CHATS_PRUNE_DEFAULT_DAYS,
        apply
      },
      automationChatPruneDeps(runtime)
    )
  }
})
