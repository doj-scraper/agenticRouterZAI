// ============================================================
// AGENTIC OS GRID — Short-Term Memory (STM)
// Redis-backed conversation history with sliding window pruning.
// The "working context" for active sessions.
// ============================================================

import type { ShortTermMemoryEntry } from "@/lib/types";
import { STM_MAX_MESSAGES } from "@/lib/config";
import { REDIS_KEYS } from "@/lib/config";
import { redis } from "@/lib/db/redis";

/**
 * Add a message to a session's short-term memory.
 */
export async function addSTMMessage(
  sessionId: string,
  role: "user" | "assistant" | "system",
  content: string
): Promise<ShortTermMemoryEntry> {
  const entry: ShortTermMemoryEntry = {
    sessionId,
    role,
    content,
    timestamp: Date.now(),
    tokens: Math.ceil(content.length / 4),
  };

  const key = REDIS_KEYS.stmSession(sessionId);

  await redis.rpush(key, JSON.stringify(entry));

  // Sliding window: keep only last N messages
  const length = await redis.llen(key);
  if (length > STM_MAX_MESSAGES) {
    await redis.ltrim(key, -STM_MAX_MESSAGES, -1);
  }

  // Set TTL (24 hours of inactivity)
  await redis.expire(key, 86400);

  return entry;
}

/**
 * Get the last N messages from a session's STM.
 */
export async function getSTMMessages(
  sessionId: string,
  limit: number = STM_MAX_MESSAGES
): Promise<ShortTermMemoryEntry[]> {
  const key = REDIS_KEYS.stmSession(sessionId);

  try {
    const raw = await redis.lrange(key, -limit, -1);
    return (raw || [])
      .map((item: string) => {
        try {
          return JSON.parse(item) as ShortTermMemoryEntry;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as ShortTermMemoryEntry[];
  } catch {
    return [];
  }
}

/**
 * Clear a session's STM.
 */
export async function clearSTM(sessionId: string): Promise<void> {
  await redis.del(REDIS_KEYS.stmSession(sessionId));
}

/**
 * Get total token count for a session.
 */
export async function getSTMTokenCount(sessionId: string): Promise<number> {
  const messages = await getSTMMessages(sessionId);
  return messages.reduce((sum, m) => sum + m.tokens, 0);
}
