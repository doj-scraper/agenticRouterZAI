// ============================================================
// AGENTIC OS GRID — /api/metrics
// Usage metrics: tokens, cost, latency, provider breakdown.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const { getMetrics, getRecentRequests } = await import("@/lib/core/meter");
    const url = new URL(req.url);
    const orgId = url.searchParams.get("orgId") || "default";
    const period = parseInt(url.searchParams.get("period") || "24");

    const [summary, recent] = await Promise.all([
      getMetrics(orgId, period),
      getRecentRequests(orgId, 50),
    ]);

    return NextResponse.json<ApiResponse<{ summary: typeof summary; recent: typeof recent }>>({
      success: true,
      data: { summary, recent },
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to fetch metrics",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
