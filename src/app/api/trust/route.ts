// ============================================================
// AGENTIC OS GRID — /api/trust
// Trust scoring: view tenant credibility profiles.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const orgId = url.searchParams.get("orgId");

    const { getTenantTrust, getAllTenantTrusts } = await import("@/lib/rl/trustEngine");

    if (orgId) {
      const trust = await getTenantTrust(orgId);
      return NextResponse.json<ApiResponse<typeof trust>>({
        success: true,
        data: trust,
        timestamp: Date.now(),
      });
    }

    const allTrusts = await getAllTenantTrusts();
    return NextResponse.json<ApiResponse<typeof allTrusts>>({
      success: true,
      data: allTrusts,
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to fetch trust data",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
