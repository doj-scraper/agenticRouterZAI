// ============================================================
// AGENTIC OS GRID — /api/circuit
// Circuit breaker control: view states, manually override.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { ProviderId, ApiResponse } from "@/lib/types";

export async function GET() {
  try {
    const { getAllCircuitStates } = await import("@/lib/core/circuitBreaker");
    const states = getAllCircuitStates();

    return NextResponse.json<ApiResponse<typeof states>>({
      success: true,
      data: states,
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to fetch circuit states",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const { provider, action } = await req.json();

    if (!provider || !action) {
      return NextResponse.json<ApiResponse<null>>(
        {
          success: false,
          error: "Missing provider or action",
          timestamp: Date.now(),
        },
        { status: 400 }
      );
    }

    const { toggleCircuit } = await import("@/lib/core/circuitBreaker");
    await toggleCircuit(provider as ProviderId, action);

    return NextResponse.json<ApiResponse<{ ok: boolean }>>({
      success: true,
      data: { ok: true },
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to toggle circuit",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
