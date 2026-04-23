// ============================================================
// AGENTIC OS GRID — /api/providers
// Provider registry management: list, update, toggle.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { ProviderId, ApiResponse } from "@/lib/types";

export async function GET() {
  try {
    const { getAllProviders, getAllProviderStats } = await import("@/lib/core/registry");

    const providers = getAllProviders();
    const stats = getAllProviderStats();

    // Merge providers with their stats
    const enriched = providers.map((p) => ({
      ...p,
      stats: stats.find((s) => s.id === p.id) || null,
    }));

    return NextResponse.json<ApiResponse<typeof enriched>>({
      success: true,
      data: enriched,
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to fetch providers",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { updateProvider, toggleProvider } = await import("@/lib/core/registry");

    if (body.action === "toggle") {
      const { id, enabled } = body;
      if (!id) {
        return NextResponse.json<ApiResponse<null>>(
          { success: false, error: "Missing provider id", timestamp: Date.now() },
          { status: 400 }
        );
      }
      await toggleProvider(id as ProviderId, enabled);
      return NextResponse.json<ApiResponse<{ ok: boolean }>>({
        success: true,
        data: { ok: true },
        timestamp: Date.now(),
      });
    }

    if (body.id) {
      const updated = await updateProvider(body.id as ProviderId, body);
      return NextResponse.json<ApiResponse<typeof updated>>({
        success: true,
        data: updated,
        timestamp: Date.now(),
      });
    }

    return NextResponse.json<ApiResponse<null>>(
      { success: false, error: "Invalid request", timestamp: Date.now() },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to update provider",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
