# AGENTS.md — Agent & Developer Guide

> **Purpose**: This document helps AI coding agents (and human developers) quickly understand the Agentic OS Intelligence Grid codebase, navigate its modules, and execute common development tasks.

---

## 1. Project Context & Goals

**What is this?**

The Agentic OS Intelligence Grid is a **self-optimizing LLM routing platform** that uses reinforcement learning (Q-learning) to intelligently distribute inference requests across multiple AI providers (Groq, OpenAI, AWS Bedrock, NVIDIA NIM). It's a Next.js 16 application with a standalone RL worker mini-service.

**Core design goals:**

1. **Self-optimizing routing** — The system learns which provider performs best for each task type without manual configuration
2. **Multi-tenant isolation** — Each organization operates as an isolated "Micro-Grid" with its own Q-table, telemetry, and trust score
3. **Resilience** — Circuit breakers automatically isolate failing providers; fallback chains ensure no single point of failure
4. **Anti-gaming** — The Reward Governor prevents reward hacking via quality floor veto, clipping, and anomaly smoothing
5. **Federated learning** — Tenant learnings aggregate into a shared global prior with Anti-Whale protection

**Tech stack**: Next.js 16, TypeScript, Tailwind CSS 4, shadcn/ui, Upstash Redis, Turso (libSQL), Pinecone, Bun

---

## 2. How to Navigate the Codebase

### Entry Points

| Entry Point | File | Purpose |
|-------------|------|---------|
| **Dashboard** | `src/app/page.tsx` | The single-page operator dashboard (client component) |
| **API Routes** | `src/app/api/*/route.ts` | 8 RESTful endpoints (router, providers, circuit, metrics, qtable, memory, trust, health, init) |
| **RL Worker** | `mini-services/rl-worker/index.ts` | Standalone telemetry processor on port 3003 |

### Module Map

```
src/lib/
├── types/index.ts          ← START HERE: All TypeScript interfaces (40+)
├── config/index.ts         ← All configuration constants, RL params, provider defaults, Redis key patterns
├── core/
│   ├── router.ts           ← THE BRAIN: Task classification, Q-table selection, fallback execution
│   ├── registry.ts         ← Provider config + stats management (in-memory + Redis)
│   ├── circuitBreaker.ts   ← Failure safety system (state machine)
│   ├── rewardGovernor.ts   ← Reward sanitization (anti-hacking)
│   └── meter.ts            ← Usage tracking → Turso
├── providers/
│   └── executor.ts         ← Unified LLM provider interface (Groq/OpenAI/AWS/NVIDIA)
├── rl/
│   ├── qTable.ts           ← Redis Q-table CRUD + update rule
│   ├── telemetry.ts        ← Push events to Redis Streams
│   └── trustEngine.ts      ← Tenant trust scoring
├── memory/
│   ├── stm.ts              ← Short-term memory (Redis List, 10-msg sliding window)
│   └── ltm.ts              ← Long-term memory (Pinecone vector search)
└── db/
    ├── redis.ts            ← Upstash Redis singleton
    ├── turso.ts            ← Turso/libSQL singleton + schema init
    └── pinecone.ts         ← Pinecone client + index init
```

### Dependency Flow

```
API Routes → core/router → core/registry (provider configs)
                       → core/circuitBreaker (safety checks)
                       → providers/executor (actual LLM calls)
                       → core/meter (usage logging)
                       → rl/telemetry (event emission)
                       → core/rewardGovernor (reward sanitization)

RL Worker  ← rl/telemetry (reads Redis Streams)
          → rl/qTable (updates Q-tables)
          → rl/trustEngine (updates trust scores)
```

---

## 3. Key Modules & Responsibilities

### `src/lib/types/index.ts` — Type Definitions

The single source of truth for all TypeScript interfaces. Contains 40+ types organized into 11 domains:

- **Provider Types**: `ProviderId`, `ProviderConfig`, `ProviderModel`, `ProviderStats`
- **Task & Routing**: `TaskType`, `TaskProfile`, `RoutingDecision`, `RoutingState`
- **Circuit Breaker**: `CircuitState`, `CircuitBreakerState`
- **Inference**: `InferenceRequest`, `InferenceResponse`, `ChatMessage`
- **Metering**: `UsageRecord`, `MetricsSummary`, `ProviderMetrics`
- **RL**: `QTableEntry`, `RLConfig`, `RewardWeights`, `RewardSignal`
- **Multi-Tenant**: `MultiTenantTelemetryEvent`, `TenantDelta`
- **Trust**: `TenantTrust`, `TrustTier`
- **Memory**: `ShortTermMemoryEntry`, `LongTermMemoryEntry`, `MemoryQuery`, `MemoryContext`
- **Grid Health**: `GridHealth`
- **API**: `ApiResponse<T>`, `RouterRequest`, `RouterResponse`

### `src/lib/config/index.ts` — System Configuration

All tunable parameters live here. Key sections:

- **`RL_CONFIG`**: Learning rate (α=0.1), exploration rate (ε=0.1), quality floor (0.4)
- **`DEFAULT_PROVIDERS`**: Array of 4 provider configs (Groq, OpenAI, AWS, NVIDIA) with models, costs, priorities
- **`TRUST_TIERS`**: Gold/Standard/Variable/Risk thresholds and price multipliers
- **`REDIS_KEYS`**: Centralized Redis key namespace functions — **always use these** instead of hardcoding keys

### `src/lib/core/router.ts` — The Intelligence Switch

The central orchestrator. The `routeModel()` function:
1. Classifies the task type using `classifyTask()` keyword heuristics
2. Estimates complexity and tokens from prompt length
3. Filters providers by enabled status and circuit breaker state
4. Selects provider via Q-table lookup + epsilon-greedy exploration
5. Selects the best model from the chosen provider
6. Executes with fallback chain
7. Updates circuit breaker, provider stats, usage meter
8. Emits telemetry event (fire-and-forget)

**Important**: The scoring formula combines Q-value (70%) with live provider stats (30%):
```typescript
const finalScore = qValue * 0.7 + statScore * 0.3;
```

### `src/lib/core/registry.ts` — Provider Registry

Manages provider configurations and performance stats:
- In-memory `Map` backed by Redis for persistence across restarts
- `initRegistry()` loads defaults then overlays any persisted state
- `updateProviderStats()` uses EMA smoothing (α=0.9) for latency/cost/quality
- Per-task-type stats tracked in nested `taskStats` map
- `getEnabledProviders()` returns providers sorted by priority, filtered by enabled status

### `src/lib/core/circuitBreaker.ts` — Factory Safety System

A state machine per provider:
- **States**: `closed` (normal) → `open` (disabled) → `half_open` (probing) → `closed`
- **Rule 1**: 5 consecutive failures → hard OPEN
- **Rule 2**: Error rate > 20% → degrade (sets reason, doesn't OPEN)
- **Rule 3**: Avg latency > 3000ms → degrade (sets reason, doesn't OPEN)
- **Recovery**: 30s timeout → `half_open` → allows 3 probes → success → `closed`
- State persisted to Redis via `REDIS_KEYS.circuitState()`

### `src/lib/core/rewardGovernor.ts` — Anti-Hacking Sanitizer

Three-stage pipeline:
1. **Quality veto**: `quality < 0.4` → reward = -1.0 (hard floor)
2. **Weighted formula**: `quality*1.0 - latency_norm*0.3 - cost_norm*0.2`
3. **Clipping + anomaly smoothing**: clamp to [-1, 1], cap at 0.95

### `src/lib/providers/executor.ts` — Unified LLM Interface

Single `executeProvider()` entry point dispatching to 4 provider-specific functions:
- `callGroq()` — OpenAI-compatible format
- `callOpenAI()` — OpenAI format
- `callAWSBedrock()` — Converse API format (different message structure!)
- `callNVIDIA()` — OpenAI-compatible format

Returns standardized `InferenceResponse` on success or `status: "failed"` on error.

### `src/lib/rl/qTable.ts` — Q-Table Operations

Redis Hash-backed Q-value storage:
- Two-tier: tenant-specific (`policy:{org}:{env}:{ver}:q_table`) → global (`policy:global:{ver}:q_table`) → default (0)
- Update rule: `Q_new = Q_old + α * (Reward - Q_old)` where α = 0.1
- Global update uses meta-learning rate of 0.05

### `src/lib/rl/telemetry.ts` — Telemetry Pipeline

Fire-and-forget event pushing:
- `XADD` to tenant-isolated Redis Streams
- `SADD` to active stream registry for worker discovery
- Designed for `waitUntil()` or non-blocking calls (`.catch()` to suppress errors)

### `src/lib/memory/stm.ts` — Short-Term Memory

Redis List operations:
- `RPUSH` to add messages
- `LTRIM -N -1` to keep last N messages (sliding window)
- `EXPIRE 86400` for 24h inactivity TTL

### `src/lib/memory/ltm.ts` — Long-Term Memory

Pinecone vector operations:
- `storeLTMEntry()` — upsert with 1024-dim vector + metadata
- `queryLTM()` — top-K semantic search with metadata filtering
- **Note**: Currently uses zero-vector placeholder for embeddings. Real implementation would call an embedding API (Bedrock Cohere v4).

---

## 4. Common Development Tasks

### Adding a New LLM Provider

1. **Add the provider ID** to the `ProviderId` type union in `src/lib/types/index.ts`:
   ```typescript
   export type ProviderId = "groq" | "openai" | "aws" | "nvidia" | "anthropic";
   ```

2. **Add the provider config** to `DEFAULT_PROVIDERS` in `src/lib/config/index.ts`:
   ```typescript
   {
     id: "anthropic",
     name: "Anthropic Direct",
     enabled: true,
     priority: 5,
     baseUrl: "https://api.anthropic.com/v1",
     apiKeyEnvVar: "ANTHROPIC_API_KEY",
     models: [...],
     status: "active",
     costPerTokenIn: ...,
     costPerTokenOut: ...,
     maxContextTokens: ...,
     minTrustScore: 0.0,
   }
   ```

3. **Add the call function** in `src/lib/providers/executor.ts`:
   ```typescript
   case "anthropic":
     response = await callAnthropic(provider, model, messages, request, apiKey!);
     break;
   ```

4. **Implement the provider-specific function** following the existing patterns.

5. **Add the API key** to `.env.local` as `ANTHROPIC_API_KEY`.

### Changing RL Parameters

All RL parameters are in `src/lib/config/index.ts` and support environment variable overrides:

| Parameter | Config Key | Env Variable | Default |
|-----------|-----------|-------------|---------|
| Learning rate | `LEARNING_RATE` | `GRID_LEARNING_RATE` | 0.1 |
| Exploration rate | `EXPLORATION_RATE` | `GRID_EXPLORATION_RATE` | 0.1 |
| Quality floor | `REWARD_QUALITY_FLOOR` | `GRID_REWARD_QUALITY_FLOOR` | 0.4 |
| Meta-learning rate | `META_LEARNING_RATE` | `GRID_META_LEARNING_RATE` | 0.05 |
| Failure threshold | `CIRCUIT_FAILURE_THRESHOLD` | `GRID_CIRCUIT_FAILURE_THRESHOLD` | 5 |
| Error rate threshold | `CIRCUIT_ERROR_RATE_THRESHOLD` | `GRID_CIRCUIT_ERROR_RATE_THRESHOLD` | 0.2 |
| Latency threshold | `CIRCUIT_LATENCY_THRESHOLD` | `GRID_CIRCUIT_LATENCY_THRESHOLD` | 3000 |

To change reward weights, edit the `REWARD_WEIGHTS` object:
```typescript
export const REWARD_WEIGHTS: RewardWeights = {
  quality: 1.0,     // How much quality matters
  latency: 0.001,   // Latency penalty factor
  cost: 10.0,       // Cost penalty factor
  failure: 5.0,     // Failure penalty
};
```

### Adding a New API Endpoint

1. Create a new route file at `src/app/api/{name}/route.ts`
2. Use the standard pattern:
   ```typescript
   import { NextRequest, NextResponse } from "next/server";
   import type { ApiResponse } from "@/lib/types";

   export async function GET() {
     try {
       // Dynamic import to avoid initialization side effects
       const { someModule } = await import("@/lib/core/someModule");
       // ... logic ...
       return NextResponse.json<ApiResponse<DataType>>({
         success: true,
         data: result,
         timestamp: Date.now(),
       });
     } catch (error: any) {
       return NextResponse.json<ApiResponse<null>>({
         success: false,
         error: error?.message || "Internal server error",
         timestamp: Date.now(),
       }, { status: 500 });
     }
   }
   ```

### Modifying the Task Classifier

The task classifier is in `src/lib/core/router.ts`, function `classifyTask()`:

```typescript
function classifyTask(prompt: string): TaskProfile["type"] {
  const lower = prompt.toLowerCase();
  if (lower.includes("think") || lower.includes("reason") ...) return "reasoning";
  if (lower.includes("code") || lower.includes("function") ...) return "code";
  if (lower.includes("quick") || lower.includes("fast") ...) return "fast-tool";
  if (lower.includes("data") || lower.includes("chart") ...) return "analysis";
  return "chat";
}
```

To add a new task type:
1. Add it to the `TaskType` union in `src/lib/types/index.ts`
2. Add classification keywords in `classifyTask()`
3. Update provider model configs to declare support for the new type

### Adding a New Trust Signal

The trust scoring formula is in `src/lib/rl/trustEngine.ts`:

```typescript
const trustScore =
  TRUST_WEIGHTS.stability * stability +
  TRUST_WEIGHTS.snr * snr +
  TRUST_WEIGHTS.alignment * alignment +
  TRUST_WEIGHTS.exploration * (1 - exploration);
```

To add a new signal:
1. Add the weight constant to `TRUST_WEIGHTS` in `src/lib/config/index.ts`
2. Compute the new signal value in `updateTenantTrust()`
3. Add it to the weighted sum (ensure all weights sum to 1.0)
4. Update the Redis Hash persistence to include the new field

---

## 5. Architecture Decisions & Rationale

### Why Redis Hash for Q-Tables (not Strings)?

Redis Hashes allow atomic `HGET`/`HSET` on individual state-action pairs without reading/writing the entire table. This is critical for concurrent access by multiple request handlers.

### Why Two-Tier Q-Table (Tenant → Global)?

New tenants have no learned data. The global prior provides reasonable routing from the start. Over time, the tenant-specific table adapts to their unique workload patterns.

### Why Fire-and-Forget Telemetry?

Telemetry events are pushed to Redis Streams without awaiting confirmation. This keeps request latency low. The RL Worker processes events asynchronously every 30 seconds with at-least-once delivery guarantees via consumer groups.

### Why EMA Smoothing for Provider Stats?

Exponential Moving Average (α=0.9) prevents short-term spikes from destabilizing the provider scoring. Recent data matters more than historical data, but with graceful decay.

### Why Separate RL Worker (not inline)?

Processing telemetry inline would add latency to every request. The worker pattern decouples RL computation from the request path, enabling batched processing and independent scaling.

### Why Keyword-Heuristic Task Classification?

Simple, fast, no ML dependency, and sufficient for the current set of task types. A production system could replace this with a lightweight classifier or accept explicit task type from the client.

### Why Quality Floor Veto (not just weighted)?

A lexicographic constraint ensures garbage output never gets a positive reward, regardless of how fast or cheap it was. This prevents the system from learning to prefer fast-but-useless providers.

---

## 6. Testing Strategy

### Unit Testing

Each module in `src/lib/core/`, `src/lib/rl/`, and `src/lib/memory/` is designed for independent testability:

- **`rewardGovernor.ts`** — Pure functions: `sanitizeReward()` can be tested with specific inputs and expected outputs
- **`circuitBreaker.ts`** — State machine: test each transition (closed→open, open→half_open, half_open→closed)
- **`qTable.ts`** — Mock Redis client, verify HGET/HSET calls with correct keys and values
- **`registry.ts`** — Mock Redis, verify EMA smoothing calculations
- **`trustEngine.ts`** — Test trust scoring formula with known inputs

### Integration Testing

- **`router.ts`** — Mock executor and telemetry, verify Q-table selection logic
- **API routes** — Use Next.js test utilities to verify request/response handling
- **RL Worker** — Spin up a test Redis instance, push test events, verify Q-table updates

### End-to-End Testing

- Send a `POST /api/router` request, verify it returns a valid `RouterResponse`
- Check that telemetry appears in the Redis Stream
- Verify the RL Worker processes the event and updates the Q-table

---

## 7. Code Style Conventions

### Module Headers

Every file starts with a comment block:
```typescript
// ============================================================
// AGENTIC OS GRID — Module Name
// One-line description of the module's purpose.
// ============================================================
```

### Exports

- Use **named exports** (not default exports) for all modules
- Exception: `redis` and `turso` convenience singletons in `db/` modules

### Dynamic Imports

All API route handlers use dynamic imports to avoid initialization-time side effects:
```typescript
// CORRECT (in API routes)
const { routeModel } = await import("@/lib/core/router");

// AVOID (static imports in API routes)
import { routeModel } from "@/lib/core/router";
```

Exception: `src/lib/types/index.ts` and `src/lib/config/index.ts` are always statically imported.

### Error Handling

Pattern used across all modules:
```typescript
try {
  // ... operation
} catch (error) {
  console.error("[ModuleName] Failed to do X:", error);
  return fallbackValue; // or re-throw
}
```

For API routes:
```typescript
return NextResponse.json<ApiResponse<null>>({
  success: false,
  error: error?.message || "Human-readable description",
  timestamp: Date.now(),
}, { status: 500 });
```

### Redis Key Namespacing

**Always use `REDIS_KEYS` from `src/lib/config/index.ts`**. Never hardcode Redis key strings.

```typescript
// CORRECT
await redis.hget(REDIS_KEYS.tenantQTable(orgId, env, POLICY_VERSION), stateAction);

// WRONG
await redis.hget(`policy:${orgId}:${env}:${POLICY_VERSION}:q_table`, stateAction);
```

### Type Annotations

All function parameters and return types are explicitly annotated:
```typescript
export async function updateQValue(
  stateAction: string,
  reward: number,
  orgId: string = "default",
  environment: string = "dev"
): Promise<number> {
```

### Console Logging

Use prefixed log messages for traceability:
```typescript
console.log("[Router] Primary provider groq failed: ...");
console.warn("[CircuitBreaker] OPEN: groq — consecutive_failures (5)");
console.error("[Meter] Failed to record usage:", error);
```

### Response Envelope

All API endpoints return `ApiResponse<T>`:
```typescript
interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: number;
}
```

---

## 8. Important Patterns

### Dynamic Imports in API Routes

All 8 API route files use `await import()` to load core modules. This pattern:
- Avoids circular dependencies
- Supports tree-shaking for unused modules
- Defers initialization until the first request

### In-Memory + Redis Dual State

The `registry.ts` and `circuitBreaker.ts` modules maintain in-memory state (`Map`) backed by Redis:
- Reads hit memory first (fast)
- Writes go to both memory and Redis (durable)
- On restart, `initRegistry()` / `loadCircuitState()` loads from Redis

### Fire-and-Forget Telemetry

```typescript
pushTelemetryEvent(event).catch((err) => {
  console.warn("[Router] Failed to push telemetry:", err);
});
```

The `.catch()` ensures telemetry failures don't break the request path. The RL Worker will retry on the next epoch.

### EMA Smoothing (α=0.9)

Provider stats use exponential moving average to smooth out noise:
```typescript
current.avgLatency = current.avgLatency * 0.9 + result.latency * 0.1;
```

The 0.9 weight means new observations contribute 10%, preventing single outliers from dominating.

### Provider Selection Scoring

```typescript
// Q-value from learned policy (70%) + live stats heuristic (30%)
const finalScore = qValue * 0.7 + statScore * 0.3;

// Stat score breakdown:
//   40% success rate, 30% inverse latency, 30% inverse cost
const statScore = successRate * 0.4
  + (1 / Math.max(1, avgLatency)) * 100 * 0.3
  + (1 / Math.max(0.0001, avgCost)) * 0.0001 * 0.3;
```

### Idempotency in RL Worker

```typescript
// SET NX ensures only the first worker to process this event succeeds
const isDuplicate = await redis.set(idempotencyKey, "1", { nx: true, ex: 86400 });
if (!isDuplicate) {
  await redis.xack(streamKey, groupId, messageId); // Ack and skip
  continue;
}
```

### Task Type Classification Heuristics

The classifier maps prompts to task types via keyword matching. If you need to bypass it, pass `taskType` explicitly in the `RouterRequest`.

### Fallback Chain

When the primary provider fails, the router iterates through the remaining providers:
```typescript
for (const fallbackId of fallbackChain) {
  if (isCircuitOpen(fallbackId)) continue;
  try {
    return await executeProvider(fallbackProvider, model, request, traceId);
  } catch { continue; }
}
```

Each fallback failure is recorded via `recordFailure()`, potentially triggering the circuit breaker.

---

## Quick Reference

### File I Need to Edit...

| I want to... | Edit this file |
|-------------|---------------|
| Add a new provider | `src/lib/config/index.ts`, `src/lib/types/index.ts`, `src/lib/providers/executor.ts` |
| Change RL learning rate | `src/lib/config/index.ts` → `LEARNING_RATE` or env `GRID_LEARNING_RATE` |
| Change exploration rate | `src/lib/config/index.ts` → `EXPLORATION_RATE` or env `GRID_EXPLORATION_RATE` |
| Change circuit breaker thresholds | `src/lib/config/index.ts` → `CIRCUIT_*` constants |
| Change reward weights | `src/lib/config/index.ts` → `REWARD_WEIGHTS` |
| Change trust tier thresholds | `src/lib/config/index.ts` → `TRUST_TIERS` |
| Add a new API endpoint | `src/app/api/{name}/route.ts` |
| Change task classification | `src/lib/core/router.ts` → `classifyTask()` |
| Change STM window size | `src/lib/config/index.ts` → `STM_MAX_MESSAGES` |
| Change Redis key format | `src/lib/config/index.ts` → `REDIS_KEYS` |
| Add a new trust signal | `src/lib/rl/trustEngine.ts`, `src/lib/config/index.ts` → `TRUST_WEIGHTS` |
| Change the dashboard UI | `src/app/page.tsx` |
| Add a new DB table | `src/lib/db/turso.ts` → `initTursoSchema()` |

### Key Constants at a Glance

| Constant | Value | Location |
|----------|-------|----------|
| `LEARNING_RATE` (α) | 0.1 | `config/index.ts` |
| `EXPLORATION_RATE` (ε) | 0.1 | `config/index.ts` |
| `REWARD_QUALITY_FLOOR` | 0.4 | `config/index.ts` |
| `META_LEARNING_RATE` | 0.05 | `config/index.ts` |
| `REWARD_BOUNDS` | [-1.0, 1.0] | `config/index.ts` |
| `CIRCUIT_FAILURE_THRESHOLD` | 5 | `config/index.ts` |
| `CIRCUIT_ERROR_RATE_THRESHOLD` | 0.2 (20%) | `config/index.ts` |
| `CIRCUIT_LATENCY_THRESHOLD` | 3000ms | `config/index.ts` |
| `CIRCUIT_RECOVERY_TIMEOUT` | 30000ms (30s) | `config/index.ts` |
| `CIRCUIT_HALF_OPEN_MAX` | 3 probes | `config/index.ts` |
| `STM_MAX_MESSAGES` | 10 | `config/index.ts` |
| `LTM_EMBEDDING_DIMENSION` | 1024 | `config/index.ts` |
| `EMA_ALPHA` (stats) | 0.9 | `core/registry.ts` |
| `Q_STAT_WEIGHT` | 0.7 | `core/router.ts` |
| `STAT_WEIGHT` | 0.3 | `core/router.ts` |
| RL Worker epoch interval | 30s | `mini-services/rl-worker/index.ts` |
| RL Worker port | 3003 | `mini-services/rl-worker/index.ts` |
