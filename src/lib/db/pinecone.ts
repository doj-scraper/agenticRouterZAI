// ============================================================
// AGENTIC OS GRID — Pinecone Vector Database Client
// Used for: Long-Term Memory (LTM) / Semantic Search / RAG
// Embedding: Cohere v4, 1024 dimensions, via AWS Bedrock
// ============================================================

import { Pinecone } from "@pinecone-database/pinecone";

let _pinecone: Pinecone | null = null;
let _indexName: string | null = null;

export function getPinecone(): Pinecone {
  if (!_pinecone) {
    const apiKey = process.env.PINECONE_API_KEY;

    if (!apiKey) {
      throw new Error("Missing PINECONE_API_KEY environment variable");
    }

    _pinecone = new Pinecone({
      apiKey,
    });
  }

  return _pinecone;
}

export function getPineconeIndexName(): string {
  if (!_indexName) {
    _indexName = process.env.PINECONE_INDEX_NAME || "agentic-os-memory";
  }
  return _indexName;
}

export async function getPineconeIndex() {
  const pc = getPinecone();
  const indexName = getPineconeIndexName();
  return pc.index(indexName);
}

/**
 * Initialize the Pinecone index if it doesn't exist.
 */
export async function initPineconeIndex(): Promise<void> {
  const pc = getPinecone();
  const indexName = getPineconeIndexName();
  const dimension = parseInt(process.env.PINECONE_DIMENSION || "1024");

  try {
    const { indexes } = await pc.listIndexes();
    const exists = indexes?.some((idx) => idx.name === indexName);

    if (!exists) {
      await pc.createIndex({
        name: indexName,
        dimension,
        metric: "cosine",
        spec: {
          serverless: {
            cloud: "aws",
            region: "us-east-1",
          },
        },
      });

      console.log(`[Pinecone] Created index: ${indexName} (dim=${dimension})`);
    } else {
      console.log(`[Pinecone] Index exists: ${indexName}`);
    }
  } catch (error) {
    console.error("[Pinecone] Failed to initialize index:", error);
    throw error;
  }
}

export const PINECONE_EMBEDDING_MODEL = "cohere-v4";
export const PINECONE_DIMENSION = 1024;
