// ============================================================
// AGENTIC OS GRID — /api/init
// One-time initialization: creates Turso tables, initializes
// provider registry, and sets up circuit breakers.
// ============================================================

import { NextResponse } from "next/server";
import type { ApiResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const results: string[] = [];

  try {
    // 1. Initialize Turso schema
    const { initTursoSchema } = await import("@/lib/db/turso");
    await initTursoSchema();
    results.push("Turso schema initialized");
  } catch (error: any) {
    results.push(`Turso init: ${error?.message || "failed"}`);
  }

  try {
    // 2. Initialize provider registry
    const { initRegistry } = await import("@/lib/core/registry");
    await initRegistry();
    results.push("Provider registry initialized");
  } catch (error: any) {
    results.push(`Registry init: ${error?.message || "failed"}`);
  }

  try {
    // 3. Initialize circuit breakers
    const { initCircuitBreakers } = await import("@/lib/core/circuitBreaker");
    const { DEFAULT_PROVIDERS } = await import("@/lib/config");
    await initCircuitBreakers(DEFAULT_PROVIDERS.map((p) => p.id));
    results.push("Circuit breakers initialized");
  } catch (error: any) {
    results.push(`Circuit init: ${error?.message || "failed"}`);
  }

  try {
    // 4. Initialize Pinecone index
    const { initPineconeIndex } = await import("@/lib/db/pinecone");
    await initPineconeIndex();
    results.push("Pinecone index verified");
  } catch (error: any) {
    results.push(`Pinecone init: ${error?.message || "skipped"}`);
  }

  return NextResponse.json<ApiResponse<{ results: string[] }>>({
    success: true,
    data: { results },
    timestamp: Date.now(),
  });
}
