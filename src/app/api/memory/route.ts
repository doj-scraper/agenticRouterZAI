// ============================================================
// AGENTIC OS GRID — /api/memory
// Memory management: STM conversation history, LTM semantic search.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse } from "@/lib/types";

// --- Short-Term Memory ---

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const type = url.searchParams.get("type"); // "stm" | "ltm"

    if (type === "stm") {
      const sessionId = url.searchParams.get("sessionId") || "default";
      const limit = parseInt(url.searchParams.get("limit") || "10");
      const { getSTMMessages } = await import("@/lib/memory/stm");
      const messages = await getSTMMessages(sessionId, limit);
      return NextResponse.json<ApiResponse<typeof messages>>({
        success: true,
        data: messages,
        timestamp: Date.now(),
      });
    }

    if (type === "ltm") {
      const orgId = url.searchParams.get("orgId") || "default";
      const query = url.searchParams.get("query") || "";
      const topK = parseInt(url.searchParams.get("topK") || "5");
      const { queryLTM } = await import("@/lib/memory/ltm");
      const results = await queryLTM({ orgId, query, topK });
      return NextResponse.json<ApiResponse<typeof results>>({
        success: true,
        data: results,
        timestamp: Date.now(),
      });
    }

    // Get memory stats
    const { getLTMStats } = await import("@/lib/memory/ltm");
    const ltmStats = await getLTMStats();
    return NextResponse.json<ApiResponse<{ ltmStats: typeof ltmStats }>>({
      success: true,
      data: { ltmStats },
      timestamp: Date.now(),
    });
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to fetch memory",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { type } = body;

    if (type === "stm") {
      const { sessionId, role, content } = body;
      if (!sessionId || !role || !content) {
        return NextResponse.json<ApiResponse<null>>(
          { success: false, error: "Missing sessionId, role, or content", timestamp: Date.now() },
          { status: 400 }
        );
      }
      const { addSTMMessage } = await import("@/lib/memory/stm");
      const entry = await addSTMMessage(sessionId, role, content);
      return NextResponse.json<ApiResponse<typeof entry>>({
        success: true,
        data: entry,
        timestamp: Date.now(),
      });
    }

    if (type === "ltm") {
      const { orgId, content, metadata } = body;
      if (!orgId || !content) {
        return NextResponse.json<ApiResponse<null>>(
          { success: false, error: "Missing orgId or content", timestamp: Date.now() },
          { status: 400 }
        );
      }
      const { storeLTMEntry } = await import("@/lib/memory/ltm");
      const id = await storeLTMEntry(orgId, content, metadata);
      return NextResponse.json<ApiResponse<{ id: string }>>({
        success: true,
        data: { id },
        timestamp: Date.now(),
      });
    }

    return NextResponse.json<ApiResponse<null>>(
      { success: false, error: "Missing type (stm/ltm)", timestamp: Date.now() },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to store memory",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const type = url.searchParams.get("type");

    if (type === "stm") {
      const sessionId = url.searchParams.get("sessionId") || "default";
      const { clearSTM } = await import("@/lib/memory/stm");
      await clearSTM(sessionId);
      return NextResponse.json<ApiResponse<{ ok: boolean }>>({
        success: true,
        data: { ok: true },
        timestamp: Date.now(),
      });
    }

    return NextResponse.json<ApiResponse<null>>(
      { success: false, error: "Invalid type", timestamp: Date.now() },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json<ApiResponse<null>>(
      {
        success: false,
        error: error?.message || "Failed to clear memory",
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
