// The agent CLI's own transcript of a deleted chat's conversations: Claude's
// <config>/projects/<project>/<id>.jsonl (and the <id>/ folder beside it), Codex's rollout-*-<id>.jsonl.
// Only a conversation named by the deleted chat is touched, and only inside that CLI's history folder.
import { lstat, readdir, realpath, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isLegacyAgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { BotChatPruneTranscript } from '../../../../shared/bots/bot-chats-prune'

/** A provider conversation and the CLI config folder its history was written under. */
export type TranscriptConversation = { provider: string; providerSessionId: string; home: string }

const PROVIDER_HOMES: Record<string, { variable: string; fallback: string }> = {
  claude: { variable: 'CLAUDE_CONFIG_DIR', fallback: '.claude' },
  codex: { variable: 'CODEX_HOME', fallback: '.codex' }
}
const CODEX_ROOTS = ['sessions', 'archived_sessions']

// Claude and Codex name conversations by UUID; anything else is never turned into a path.
const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODEX_WALK_DEPTH = 4

export const conversationKey = (c: { provider: string; providerSessionId: string }): string =>
  `${c.provider}\0${c.providerSessionId}`

/** Every conversation these records name, with the config folder each was written under. */
export function recordConversations(
  records: readonly AgentSessionRecord[],
  home: string = homedir()
): TranscriptConversation[] {
  const found = new Map<string, TranscriptConversation>()
  for (const record of records) {
    const spec = PROVIDER_HOMES[record.provider]
    if (!spec) {
      continue
    }
    const account = record.accountHome
    const configHome =
      isLegacyAgentSessionAccountHome(account) &&
      account.variable === spec.variable &&
      isAbsolute(account.path)
        ? account.path
        : join(home, spec.fallback)
    for (const link of record.providerHandleChain) {
      const providerSessionId = link.handle.nativeId
      if (providerSessionId) {
        const conversation = { provider: record.provider, providerSessionId, home: configHome }
        found.set(conversationKey(conversation), conversation)
      }
    }
  }
  return [...found.values()]
}

const within = (root: string, path: string): boolean => {
  const rel = relative(root, path)
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(sep)
}

async function realDir(path: string): Promise<string | null> {
  try {
    const real = await realpath(path)
    return (await stat(real)).isDirectory() ? real : null
  } catch {
    return null
  }
}

/** Size of a file, or of every file under a folder; symlinks count as themselves, never followed. */
async function sizeOf(path: string): Promise<number> {
  const info = await lstat(path)
  if (!info.isDirectory()) {
    return info.size
  }
  let total = 0
  for (const entry of await readdir(path)) {
    total += await sizeOf(join(path, entry))
  }
  return total
}

/** A real (not symlinked) entry directly inside `parent`, which itself lies inside `root`. */
async function ownedEntry(root: string, parent: string, name: string): Promise<string | null> {
  const path = join(parent, name)
  try {
    const info = await lstat(path)
    if (info.isSymbolicLink()) {
      return null
    }
  } catch {
    return null
  }
  return within(root, path) ? path : null
}

async function claudeFiles(conversation: TranscriptConversation): Promise<string[]> {
  const root = await realDir(join(conversation.home, 'projects'))
  if (!root) {
    return []
  }
  const found: string[] = []
  for (const project of await readdir(root, { withFileTypes: true })) {
    if (!project.isDirectory()) {
      continue
    }
    const parent = join(root, project.name)
    for (const name of [
      `${conversation.providerSessionId}.jsonl`,
      conversation.providerSessionId
    ]) {
      const path = await ownedEntry(root, parent, name)
      if (path) {
        found.push(path)
      }
    }
  }
  return found
}

async function codexFiles(conversation: TranscriptConversation): Promise<string[]> {
  const suffix = `-${conversation.providerSessionId}.jsonl`
  const found: string[] = []
  const walk = async (root: string, dir: string, depth: number): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && depth < CODEX_WALK_DEPTH) {
        await walk(root, join(dir, entry.name), depth + 1)
      } else if (
        entry.isFile() &&
        entry.name.startsWith('rollout-') &&
        entry.name.endsWith(suffix)
      ) {
        const path = await ownedEntry(root, dir, entry.name)
        if (path) {
          found.push(path)
        }
      }
    }
  }
  for (const name of CODEX_ROOTS) {
    const root = await realDir(join(conversation.home, name))
    if (root) {
      await walk(root, root, 0)
    }
  }
  return found
}

/** The transcript files of these conversations, with their sizes; a provider without one is skipped. */
export async function findTranscriptFiles(
  conversations: readonly TranscriptConversation[]
): Promise<BotChatPruneTranscript[]> {
  const files: BotChatPruneTranscript[] = []
  for (const conversation of conversations) {
    if (!CONVERSATION_ID.test(conversation.providerSessionId) || !isAbsolute(conversation.home)) {
      continue
    }
    const paths =
      conversation.provider === 'claude'
        ? await claudeFiles(conversation)
        : conversation.provider === 'codex'
          ? await codexFiles(conversation)
          : []
    for (const path of paths) {
      files.push({
        provider: conversation.provider,
        providerSessionId: conversation.providerSessionId,
        path,
        bytes: await sizeOf(path).catch(() => 0)
      })
    }
  }
  return files
}

/** Removes the files; each failure is returned, never thrown, and nothing is put back. */
export async function removeTranscriptFiles(
  files: readonly BotChatPruneTranscript[]
): Promise<string[]> {
  const errors: string[] = []
  for (const file of files) {
    try {
      await rm(file.path, { recursive: true, force: true })
    } catch (error) {
      errors.push(`${file.path}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return errors
}
