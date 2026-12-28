import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalBoolean, OptionalString } from './rpc-param-primitives'

/** `orca bot chats prune`: a bot's quiet automation chats, previewed or (with `apply`) deleted. */
export const BotChatsPrune = lazyZodSchema(() =>
  z.object({
    /** The bot by id or name; from a bot's own chat it may only name that bot. */
    bot: OptionalString,
    callerSessionId: OptionalString,
    botToken: OptionalString,
    /** The automation by id or name; absent: every automation's chats. */
    automation: OptionalString,
    /** Only chats quiet for at least this many days. */
    olderThanDays: z.number().positive().max(3650).optional(),
    /** Delete; without it nothing is written. */
    apply: OptionalBoolean
  })
)
