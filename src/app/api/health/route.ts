// ============================================================
// AGENTIC OS GRID — /api/health
// Grid health check: overall system status and connectivity.
// ============================================================

import { NextResponse } from "next/server";
import type { ApiResponse } from "@/lib/types";

export async function GET() {
  try {
    const { getGridHealth } = await import("@/lib/core/router");
    const health = await getGridHealth();

    // Check Redis connectivity
    let redisOk = false;
    try {
      const { redis } = await import("@/lib/db/redis");
      await redis.ping();
      redisOk = true;
    } catch { /* redis not connected */ }

    // Check Turso connectivity
    let tursoOk = false;
    try {
      const { turso } = await import("@/lib/db/turso");
      await turso.execute("SELECT 1");
      tursoOk = true;
    } catch { /* turso not connected */ }

    return NextResponse.json<ApiResponse<typeof health & { redis: boolean; turso: boolean }>>({
      success: true,
      data: {
        ...health,
        redis: redisOk,
        turso: tursoOk,
      },
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Health check failed",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
