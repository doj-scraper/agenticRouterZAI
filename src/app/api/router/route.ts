// ============================================================
// AGENTIC OS GRID — /api/router
// Main intelligence entry point.
// Accepts a task + context, routes to optimal provider, returns result.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { RouterRequest, ApiResponse } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body: RouterRequest = await req.json();

    if (!body.task || typeof body.task !== "string") {
      return NextResponse.json<ApiResponse<null>>(
        {
          success: false,
          error: "Missing required field: task (string)",
          timestamp: Date.now(),
        },
        { status: 400 }
      );
    }

    // Dynamic import to avoid initialization issues
    const { routeModel } = await import("@/lib/core/router");
    const result = await routeModel(body);

    return NextResponse.json<ApiResponse<typeof result>>({
      success: true,
      data: result,
      timestamp: Date.now(),
    });
  } catch (error: any) {
    console.error("[API /router] Error:", error);
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Internal server error",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
