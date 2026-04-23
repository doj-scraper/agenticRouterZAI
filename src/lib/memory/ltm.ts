// ============================================================
// AGENTIC OS GRID — Long-Term Memory (LTM)
// Pinecone-backed semantic search for persistent knowledge.
// Embedding: Cohere v4, 1024 dims, via AWS Bedrock.
// ============================================================

import type { LongTermMemoryEntry, MemoryQuery } from "@/lib/types";
import { getPineconeIndex, PINECONE_DIMENSION } from "@/lib/db/pinecone";
import { v4 as uuid } from "uuid";

/**
 * Store a document in long-term memory.
 */
export async function storeLTMEntry(
  orgId: string,
  content: string,
  metadata: Record<string, string> = {},
  embedding?: number[]
): Promise<string> {
  const index = await getPineconeIndex();
  const id = uuid();

  const record: LongTermMemoryEntry = {
    id,
    orgId,
    content,
    embedding,
    metadata: {
      ...metadata,
      org_id: orgId,
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  // If embedding not provided, we'd need to call an embedding API
  // For now, use a zero vector (placeholder — real impl would use Bedrock Cohere)
  const vector = embedding || new Array(PINECONE_DIMENSION).fill(0);

  await index.upsert([
    {
      id,
      values: vector,
      metadata: {
        org_id: orgId,
        content: content.substring(0, 1000), // Pinecone metadata limit
        created_at: record.createdAt.toString(),
        updated_at: record.updatedAt.toString(),
        ...metadata,
      },
    },
  ]);

  return id;
}

/**
 * Query long-term memory using semantic search.
 */
export async function queryLTM(
  query: MemoryQuery,
  queryEmbedding?: number[]
): Promise<LongTermMemoryEntry[]> {
  const index = await getPineconeIndex();
  const topK = query.topK || 5;

  // Build filter
  const filter: Record<string, any> = { org_id: query.orgId };
  if (query.filter) {
    Object.assign(filter, query.filter);
  }

  // Use zero vector if no embedding provided (placeholder)
  const vector = queryEmbedding || new Array(PINECONE_DIMENSION).fill(0);

  try {
    const queryResponse = await index.query({
      vector,
      topK,
      includeMetadata: true,
      filter,
    });

    return (queryResponse.matches || []).map((match) => ({
      id: match.id || "",
      orgId: query.orgId,
      content: (match.metadata?.content as string) || "",
      metadata: (match.metadata as Record<string, string>) || {},
      createdAt: parseInt((match.metadata?.created_at as string) || "0"),
      updatedAt: parseInt((match.metadata?.updated_at as string) || "0"),
    }));
  } catch (error) {
    console.error("[LTM] Query failed:", error);
    return [];
  }
}

/**
 * Delete an entry from long-term memory.
 */
export async function deleteLTMEntry(id: string): Promise<void> {
  const index = await getPineconeIndex();
  await index.deleteOne(id);
}

/**
 * Get stats about the LTM index.
 */
export async function getLTMStats(orgId?: string): Promise<{
  totalEntries: number;
}> {
  try {
    const index = await getPineconeIndex();
    const desc = await index.describeIndexStats();

    return {
      totalEntries: desc.totalRecordCount || 0,
    };
  } catch (error) {
    console.error("[LTM] Failed to get stats:", error);
    return { totalEntries: 0 };
  }
}
