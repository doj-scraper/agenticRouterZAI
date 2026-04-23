// ============================================================
// AGENTIC OS GRID — Turso Database Client (libSQL)
// Used for: Persistent Provider Data, Request Logs, Circuit History
// ============================================================

import { createClient, type Client } from "@libsql/client";

let _turso: Client | null = null;

export function getTurso(): Client {
  if (!_turso) {
    const url = process.env.TURSO_DATABASE_URL;
    const token = process.env.TURSO_AUTH_TOKEN;

    if (!url || !token) {
      throw new Error(
        "Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN environment variables"
      );
    }

    _turso = createClient({
      url,
      authToken: token,
    });
  }

  return _turso;
}

/** Convenience export for direct usage */
export const turso = getTurso();

/**
 * Initialize the Turso database schema on first run.
 * Creates tables if they don't exist.
 */
export async function initTursoSchema(): Promise<void> {
  const db = getTurso();

  await db.execute(`
    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 99,
      base_url TEXT NOT NULL DEFAULT '',
      config_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL DEFAULT 'default',
      environment TEXT NOT NULL DEFAULT 'dev',
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      task_type TEXT NOT NULL,
      tokens_in INTEGER NOT NULL DEFAULT 0,
      tokens_out INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'success',
      is_exploration INTEGER NOT NULL DEFAULT 0,
      quality_score REAL,
      trace_id TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS circuit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      event_type TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      timestamp INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS routing_decisions (
      id TEXT PRIMARY KEY,
      trace_id TEXT NOT NULL,
      org_id TEXT NOT NULL DEFAULT 'default',
      task_type TEXT NOT NULL,
      selected_provider TEXT NOT NULL,
      selected_model TEXT NOT NULL,
      fallback_chain TEXT NOT NULL DEFAULT '[]',
      decision_reason TEXT NOT NULL DEFAULT '',
      q_value REAL NOT NULL DEFAULT 0,
      is_exploration INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_requests_provider ON requests(provider);
    CREATE INDEX IF NOT EXISTS idx_requests_org ON requests(org_id);
    CREATE INDEX IF NOT EXISTS idx_requests_created ON requests(created_at);
    CREATE INDEX IF NOT EXISTS idx_circuit_events_provider ON circuit_events(provider);
    CREATE INDEX IF NOT EXISTS idx_routing_decisions_trace ON routing_decisions(trace_id);
  `);
}
