import { expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { RpcContext } from '../core'
import { botChatsPruneCaller, botChatsPruneTarget } from './bots-chats-prune'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the target reads only id and name.
const bots = [
  { id: 'b1', name: 'Ranger' },
  { id: 'b2', name: 'Scout' }
] as Bot[]
const [ranger, scout] = bots

// Who may delete which bot's chats is the boundary that keeps agentSession.delete owner-only.
it('lets a bot prune only its own chats, the owner any bot, and other agents only preview', () => {
  const asRanger = { kind: 'bot' as const, bot: ranger!, lookAround: false }
  expect(botChatsPruneTarget(bots, asRanger, undefined, true)).toBe(ranger)
  expect(botChatsPruneTarget(bots, asRanger, 'ranger', true)).toBe(ranger)
  expect(() => botChatsPruneTarget(bots, asRanger, 'Scout', false)).toThrow(/only its own/)
  expect(() =>
    botChatsPruneTarget(bots, { ...asRanger, lookAround: true }, undefined, true)
  ).toThrow()

  expect(botChatsPruneTarget(bots, { kind: 'owner' }, 'scout', true)).toBe(scout)
  expect(() => botChatsPruneTarget(bots, { kind: 'owner' }, undefined, false)).toThrow(/--bot/)

  expect(botChatsPruneTarget(bots, { kind: 'agent' }, 'Scout', false)).toBe(scout)
  expect(() => botChatsPruneTarget(bots, { kind: 'agent' }, 'Scout', true)).toThrow(/preview/)
})

it('treats a CLI naming a chat that is no bot as an agent, and a bare terminal as the owner', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the caller check reads only these runtime members.
  const runtime = {
    bots: { enabled: () => true, list: () => bots },
    lookAround: { botOfLook: () => null }
  } as unknown as RpcContext['runtime']
  const cli = { runtime, caller: { kind: 'local-cli' as const }, pairedDeviceId: undefined }
  expect(botChatsPruneCaller({ callerSessionId: 'not-a-bot-chat' }, cli)).toEqual({
    kind: 'agent'
  })
  expect(botChatsPruneCaller({}, cli)).toEqual({ kind: 'owner' })
  expect(
    botChatsPruneCaller(
      {},
      {
        runtime,
        caller: { kind: 'paired-device', deviceId: 'd', agent: true },
        pairedDeviceId: 'd'
      }
    )
  ).toEqual({ kind: 'agent' })
})
