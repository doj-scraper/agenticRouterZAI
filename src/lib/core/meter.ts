// ============================================================
// AGENTIC OS GRID — Usage Meter
// Tracks tokens, cost, latency, and provider usage share.
// Every inference request emits a usage event.
// ============================================================

import type {
  UsageRecord,
  MetricsSummary,
  ProviderId,
  ProviderMetrics,
  TaskType,
} from "@/lib/types";
import { turso } from "@/lib/db/turso";

/**
 * Record a usage event to the persistent store (Turso).
 */
export async function recordUsage(event: UsageRecord): Promise<void> {
  try {
    await turso.execute({
      sql: `
        INSERT INTO requests (
          id, org_id, environment, provider, model, task_type,
          tokens_in, tokens_out, latency_ms, cost, status,
          is_exploration, quality_score, trace_id, created_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `,
      args: [
        event.traceId,
        event.orgId,
        event.environment,
        event.provider,
        event.model || "unknown",
        event.taskType,
        event.tokensIn,
        event.tokensOut,
        event.latencyMs,
        event.cost,
        event.status,
        event.isExploration ? 1 : 0,
        event.qualityScore ?? null,
        event.traceId,
        Math.floor(event.timestamp / 1000),
      ],
    });
  } catch (error) {
    console.error("[Meter] Failed to record usage:", error);
  }
}

/**
 * Get aggregated metrics summary for a time period.
 */
export async function getMetrics(
  orgId: string = "default",
  periodHours: number = 24
): Promise<MetricsSummary> {
  const since = Math.floor((Date.now() - periodHours * 3600 * 1000) / 1000);

  try {
    // Total aggregates
    const totals = await turso.execute<{
      total: number;
      success: number;
      failed: number;
      avgLatency: number;
      totalCost: number;
      totalIn: number;
      totalOut: number;
    }>({
      sql: `
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success,
          SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) as failed,
          COALESCE(AVG(latency_ms), 0) as avgLatency,
          COALESCE(SUM(cost), 0) as totalCost,
          COALESCE(SUM(tokens_in), 0) as totalIn,
          COALESCE(SUM(tokens_out), 0) as totalOut
        FROM requests
        WHERE org_id = ? AND created_at >= ?
      `,
      args: [orgId, since],
    });

    const row = totals.rows[0];
    if (!row) {
      return emptyMetrics();
    }

    // Provider breakdown
    const providerRows = await turso.execute<{
      provider: string;
      requests: number;
      success: number;
      avgLatency: number;
      totalCost: number;
      totalIn: number;
      totalOut: number;
    }>({
      sql: `
        SELECT
          provider,
          COUNT(*) as requests,
          SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success,
          COALESCE(AVG(latency_ms), 0) as avgLatency,
          COALESCE(SUM(cost), 0) as totalCost,
          COALESCE(SUM(tokens_in), 0) as totalIn,
          COALESCE(SUM(tokens_out), 0) as totalOut
        FROM requests
        WHERE org_id = ? AND created_at >= ?
        GROUP BY provider
      `,
      args: [orgId, since],
    });

    const providerBreakdown: Record<string, ProviderMetrics> = {};
    for (const p of providerRows.rows) {
      providerBreakdown[p.provider] = {
        requests: p.requests,
        successRate: p.requests > 0 ? p.success / p.requests : 0,
        avgLatencyMs: p.avgLatency,
        totalCost: p.totalCost,
        totalTokensIn: p.totalIn,
        totalTokensOut: p.totalOut,
      };
    }

    // Task type breakdown
    const taskRows = await turso.execute<{ task_type: string; count: number }>({
      sql: `
        SELECT task_type, COUNT(*) as count
        FROM requests
        WHERE org_id = ? AND created_at >= ?
        GROUP BY task_type
      `,
      args: [orgId, since],
    });

    const taskTypeBreakdown: Record<string, number> = {};
    for (const t of taskRows.rows) {
      taskTypeBreakdown[t.task_type] = t.count;
    }

    return {
      totalRequests: row.total,
      successfulRequests: row.success,
      failedRequests: row.failed,
      avgLatencyMs: row.avgLatency,
      totalCost: row.totalCost,
      totalTokensIn: row.totalIn,
      totalTokensOut: row.totalOut,
      providerBreakdown: providerBreakdown as unknown as Record<ProviderId, ProviderMetrics>,
      taskTypeBreakdown: taskTypeBreakdown as unknown as Record<TaskType, number>,
      periodStart: Date.now() - periodHours * 3600 * 1000,
      periodEnd: Date.now(),
    };
  } catch (error) {
    console.error("[Meter] Failed to get metrics:", error);
    return emptyMetrics();
  }
}

/**
 * Get recent request history for display.
 */
export async function getRecentRequests(
  orgId: string = "default",
  limit: number = 50
) {
  try {
    const result = await turso.execute({
      sql: `
        SELECT * FROM requests
        WHERE org_id = ?
        ORDER BY created_at DESC
        LIMIT ?
      `,
      args: [orgId, limit],
    });
    return result.rows;
  } catch (error) {
    console.error("[Meter] Failed to get recent requests:", error);
    return [];
  }
}

function emptyMetrics(): MetricsSummary {
  return {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    avgLatencyMs: 0,
    totalCost: 0,
    totalTokensIn: 0,
    totalTokensOut: 0,
    providerBreakdown: {},
    taskTypeBreakdown: {},
    periodStart: Date.now(),
    periodEnd: Date.now(),
  };
}
