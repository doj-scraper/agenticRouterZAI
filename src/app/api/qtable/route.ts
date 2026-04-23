// ============================================================
// AGENTIC OS GRID — /api/qtable
// Q-Table visualization: view learned routing policies.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const { getQTable, getQTableSize } = await import("@/lib/rl/qTable");
    const url = new URL(req.url);
    const orgId = url.searchParams.get("orgId") || undefined;
    const environment = url.searchParams.get("environment") || undefined;

    const [table, size] = await Promise.all([
      getQTable(orgId, environment),
      getQTableSize(orgId, environment),
    ]);

    return NextResponse.json<ApiResponse<{ table: Record<string, number>; size: number }>>({
      success: true,
      data: { table, size },
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to fetch Q-table",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const orgId = url.searchParams.get("orgId");
    const environment = url.searchParams.get("environment") || "dev";

    if (!orgId) {
      return NextResponse.json<ApiResponse<null>>(
        { success: false, error: "Missing orgId parameter", timestamp: Date.now() },
        { status: 400 }
      );
    }

    const { clearQTable } = await import("@/lib/rl/qTable");
    await clearQTable(orgId, environment);

    return NextResponse.json<ApiResponse<{ ok: boolean }>>({
      success: true,
      data: { ok: true },
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to clear Q-table",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
