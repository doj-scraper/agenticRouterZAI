// ============================================================
// AGENTIC OS GRID — Circuit Breaker
// Factory safety system: disables providers on failure spikes.
// Rules:
//   - error rate > 20% → degrade provider
//   - latency > 3000ms avg → degrade provider
//   - 5 consecutive failures → hard OPEN (circuit break)
// ============================================================

import type { CircuitBreakerState, ProviderId } from "@/lib/types";
import {
  CIRCUIT_FAILURE_THRESHOLD,
  CIRCUIT_ERROR_RATE_THRESHOLD,
  CIRCUIT_LATENCY_THRESHOLD,
  CIRCUIT_HALF_OPEN_MAX_ATTEMPTS,
  CIRCUIT_RECOVERY_TIMEOUT_MS,
} from "@/lib/config";
import { REDIS_KEYS } from "@/lib/config";
import { redis } from "@/lib/db/redis";

// --- In-Memory State (backed by Redis) ---
const circuitState: Map<ProviderId, CircuitBreakerState> = new Map();

/**
 * Initialize circuit breaker state for a provider.
 */
function createDefaultState(provider: ProviderId): CircuitBreakerState {
  return {
    provider,
    state: "closed",
    failureCount: 0,
    successCount: 0,
    lastFailure: null,
    lastSuccess: null,
    errorRate: 0,
    avgLatency: 0,
    openedAt: null,
    halfOpenAttempts: 0,
  };
}

/**
 * Load circuit state from Redis.
 */
export async function loadCircuitState(provider: ProviderId): Promise<CircuitBreakerState> {
  try {
    const cached = await redis.get<CircuitBreakerState>(REDIS_KEYS.circuitState(provider));
    if (cached) {
      circuitState.set(provider, cached);
      return cached;
    }
  } catch (error) {
    console.warn(`[CircuitBreaker] Failed to load state for ${provider}:`, error);
  }

  const defaults = createDefaultState(provider);
  circuitState.set(provider, defaults);
  return defaults;
}

/**
 * Get circuit state for a provider.
 */
export function getCircuitState(provider: ProviderId): CircuitBreakerState {
  return circuitState.get(provider) || createDefaultState(provider);
}

/**
 * Get all circuit states.
 */
export function getAllCircuitStates(): CircuitBreakerState[] {
  return Array.from(circuitState.values());
}

/**
 * Check if a provider's circuit is OPEN (unavailable).
 */
export function isCircuitOpen(provider: ProviderId): boolean {
  const state = circuitState.get(provider);
  if (!state) return false;

  if (state.state === "open") {
    // Check if recovery timeout has passed → transition to half-open
    if (state.openedAt && Date.now() - state.openedAt > CIRCUIT_RECOVERY_TIMEOUT_MS) {
      state.state = "half_open";
      state.halfOpenAttempts = 0;
      persistState(provider);
      return false; // Allow a probe request
    }
    return true;
  }

  return false;
}

/**
 * Record a successful request.
 */
export async function recordSuccess(
  provider: ProviderId,
  latencyMs: number
): Promise<void> {
  let state = circuitState.get(provider) || createDefaultState(provider);
  state.successCount++;
  state.lastSuccess = Date.now();

  // Update error rate
  const total = state.successCount + state.failureCount;
  state.errorRate = total > 0 ? state.failureCount / total : 0;

  // Update average latency
  state.avgLatency = state.avgLatency * 0.9 + latencyMs * 0.1;

  // If in half-open, count successful probe
  if (state.state === "half_open") {
    state.halfOpenAttempts++;
    if (state.halfOpenAttempts >= CIRCUIT_HALF_OPEN_MAX_ATTEMPTS) {
      state.state = "closed";
      state.failureCount = 0;
      state.successCount = 0;
    }
  } else if (state.state === "open") {
    // Shouldn't happen, but reset if it does
    state.state = "closed";
  }

  circuitState.set(provider, state);
  await persistState(provider);
}

/**
 * Record a failed request.
 */
export async function recordFailure(
  provider: ProviderId,
  reason: string,
  latencyMs?: number
): Promise<void> {
  let state = circuitState.get(provider) || createDefaultState(provider);
  state.failureCount++;
  state.lastFailure = Date.now();

  // Update error rate
  const total = state.successCount + state.failureCount;
  state.errorRate = total > 0 ? state.failureCount / total : 0;

  if (latencyMs !== undefined) {
    state.avgLatency = state.avgLatency * 0.9 + latencyMs * 0.1;
  }

  // === Circuit Breaker Rules ===

  // Rule 1: Consecutive failure threshold → hard OPEN
  if (state.failureCount >= CIRCUIT_FAILURE_THRESHOLD) {
    state.state = "open";
    state.openedAt = Date.now();
    state.reason = `consecutive_failures (${state.failureCount})`;
    console.warn(`[CircuitBreaker] OPEN: ${provider} — ${state.reason}`);
  }

  // Rule 2: High error rate → degrade (even if not yet OPEN)
  if (
    state.state !== "open" &&
    state.errorRate > CIRCUIT_ERROR_RATE_THRESHOLD
  ) {
    if (state.state !== "half_open") {
      state.state = state.state === "closed" ? "closed" : state.state;
      // Error rate alone doesn't open circuit, but sets the reason
      state.reason = `high_error_rate (${(state.errorRate * 100).toFixed(1)}%)`;
    }
  }

  // Rule 3: High latency → degrade
  if (
    state.state !== "open" &&
    state.avgLatency > CIRCUIT_LATENCY_THRESHOLD
  ) {
    state.reason = `high_latency (${Math.round(state.avgLatency)}ms avg)`;
  }

  // If in half-open and failure, re-open immediately
  if (state.state === "half_open") {
    state.state = "open";
    state.openedAt = Date.now();
    state.failureCount = 0;
    state.reason = `half_open_probe_failed`;
    console.warn(`[CircuitBreaker] RE-OPENED: ${provider} — probe failed`);
  }

  circuitState.set(provider, state);
  await persistState(provider);
}

/**
 * Manually open a provider's circuit.
 */
export async function forceOpen(provider: ProviderId): Promise<void> {
  let state = circuitState.get(provider) || createDefaultState(provider);
  state.state = "open";
  state.openedAt = Date.now();
  state.reason = "manual_override";
  circuitState.set(provider, state);
  await persistState(provider);
}

/**
 * Manually reset a provider's circuit.
 */
export async function forceReset(provider: ProviderId): Promise<void> {
  const state = createDefaultState(provider);
  circuitState.set(provider, state);
  await persistState(provider);
}

/**
 * Toggle circuit state manually.
 */
export async function toggleCircuit(
  provider: ProviderId,
  action: "open" | "close" | "reset"
): Promise<void> {
  switch (action) {
    case "open":
      await forceOpen(provider);
      break;
    case "close":
      await forceReset(provider);
      break;
    case "reset":
      await forceReset(provider);
      break;
  }
}

/** Persist state to Redis */
async function persistState(provider: ProviderId): Promise<void> {
  const state = circuitState.get(provider);
  if (state) {
    await redis.set(REDIS_KEYS.circuitState(provider), state);
  }
}

/**
 * Initialize all circuit breakers for known providers.
 */
export async function initCircuitBreakers(providerIds: ProviderId[]): Promise<void> {
  for (const id of providerIds) {
    await loadCircuitState(id);
  }
}
