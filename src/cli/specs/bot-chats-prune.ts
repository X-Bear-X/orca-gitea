import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_CHATS_PRUNE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'chats', 'prune'],
    summary: "Delete a bot's quiet automation chats; previews unless --yes",
    usage:
      'orca bot chats prune [--bot <name>] [--automation <name-or-id>] [--older-than <days>] [--yes] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'automation', 'older-than', 'yes'],
    notes: [
      'Only chats an automation run started are considered: each is deleted like Delete chat, and the agent CLI transcripts it named (~/.claude/projects/<project>/<id>.jsonl and its folder; Codex rollouts) go with it.',
      'A chat stays while it is a Home or group chat, is open, running or busy, a person wrote in it, an open item names it, a Run it coordinates has unfinished tasks, or it was active within --older-than days (default 1).',
      "Without --yes it only lists what would go and what stays, with each reason. Run from a bot's chat it prunes that bot's own chats only; another agent may only preview.",
      '--automation takes the automation id or its name.'
    ],
    examples: [
      'orca bot chats prune --bot ranger --automation "Inbox sweep"',
      'orca bot chats prune --older-than 3 --yes'
    ]
  }
]
