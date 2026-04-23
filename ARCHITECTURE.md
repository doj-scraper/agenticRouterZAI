# Agentic OS Intelligence Grid — Architecture

This document provides a deep-dive into the system design, data flows, and implementation decisions of the Agentic OS Intelligence Grid.

---

## 1. System Overview

The Grid is a **self-optimizing LLM routing platform** that treats provider selection as a reinforcement learning problem. It sits between applications and multiple LLM providers, learning over time which provider delivers the best results for each task type while balancing cost, latency, and quality.

### High-Level Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                          APPLICATION / CLIENT                              │
│                    (Sends prompts to /api/router)                           │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────────────────────┐
│                        LAYER 1: HTTP API                                    │
│                        (Next.js App Router)                                 │
│                                                                             │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────┐ ┌──────┐ ┌──────────┐     │
│  │  /api/router │ │ /api/agents  │ │/api/mem  │ │/api/h│ │ /api/*   │     │
│  │  (POST)      │ │ (GET/POST)   │ │(STM/LTM) │ │ealth │ │(prov,q,  │     │
│  │              │ │              │ │          │ │      │ │ trust,    │     │
│  │              │ │              │ │          │ │      │ │ metrics)  │     │
│  └──────┬───────┘ └──────────────┘ └──────────┘ └──────┘ └──────────┘     │
└─────────┼───────────────────────────────────────────────────────────────────┘
          │
┌─────────▼───────────────────────────────────────────────────────────────────┐
│                        LAYER 2: CORE ENGINE                                 │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                         ROUTER                                      │   │
│  │  1. Classify task (reasoning/code/fast-tool/analysis/chat)         │   │
│  │  2. Check circuit breakers                                         │   │
│  │  3. Q-table lookup (tenant → global fallback)                      │   │
│  │  4. Epsilon-greedy selection (90% exploit / 10% explore)           │   │
│  │  5. Execute with fallback chain                                    │   │
│  │  6. Emit telemetry (fire-and-forget)                               │   │
│  └──────────┬──────────────────────┬────────────────────┬──────────────┘   │
│             │                      │                    │                    │
│  ┌──────────▼──────┐  ┌───────────▼──────────┐  ┌────▼─────────────────┐  │
│  │    REGISTRY     │  │  CIRCUIT BREAKER     │  │   REWARD GOVERNOR    │  │
│  │  4 providers    │  │  closed→open→        │  │  quality floor veto  │  │
│  │  (in-memory +   │  │  half_open→closed    │  │  reward clipping     │  │
│  │   Redis backup) │  │  (Redis persisted)   │  │  anomaly smoothing   │  │
│  └─────────────────┘  └──────────────────────┘  └──────────────────────┘  │
│                                                                             │
│  ┌──────────────────────┐  ┌──────────────────────┐  ┌─────────────────┐   │
│  │       METER          │  │    TRUST ENGINE       │  │   TELEMETRY      │  │
│  │  Usage → Turso       │  │  4-signal scoring     │  │  Events → Redis  │  │
│  │  Aggregation +       │  │  Tier assignment      │  │  Streams (XADD)  │  │
│  │  Provider breakdown  │  │  Effective weight     │  │                  │  │
│  └──────────────────────┘  └──────────────────────┘  └─────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
          │                              │                     │
┌─────────▼──────────┐  ┌────────────────▼────────────┐  ┌───▼──────────────┐
│  LAYER 3:          │  │  LAYER 3: RL ENGINE         │  │  LAYER 3:        │
│  PROVIDERS         │  │                             │  │  MEMORY          │
│                    │  │  ┌────────────────────────┐  │  │                  │
│  ┌────┐ ┌────────┐ │  │  │  RL WORKER (Bun)      │  │  │  ┌───────────┐  │
│  │Groq│ │ OpenAI │ │  │  │  Port 3003             │  │  │  │ STM       │  │
│  │    │ │        │ │  │  │                        │  │  │  │ Redis List│  │
│  │70B │ │ GPT-4o │ │  │  │  1. Read tenant       │  │  │  │ 10 msgs   │  │
│  │ 8B │ │ Mini   │ │  │  │     telemetry streams │  │  │  │ 24h TTL   │  │
│  └────┘ └────────┘ │  │  │  2. Sanitize rewards  │  │  │  └───────────┘  │
│  ┌────┐ ┌────────┐ │  │  │  3. Update tenant     │  │  │  ┌───────────┐  │
│  │AWS │ │NVIDIA  │ │  │  │     Q-tables (α=0.1)  │  │  │  │ LTM       │  │
│  │Claus│ │ Llama  │ │  │  │  4. Federated update │  │  │  │ Pinecone  │  │
│  │e    │ │ 405B   │ │  │  │     global prior      │  │  │  │ 1024-dim │  │
│  └────┘ └────────┘ │  │  │     (α_meta=0.05)     │  │  │  │ vector    │  │
│                    │  │  │  5. Anti-Whale        │  │  │  │ search    │  │
│                    │  │  │     dampening          │  │  │  └───────────┘  │
│                    │  │  └────────────────────────┘  │  │                  │
│                    │  │                             │  │  │                  │
└────────────────────┘  └─────────────────────────────┘  └──────────────────┘
          │                      │                              │
┌─────────▼──────────────────────▼──────────────────────────────▼────────────┐
│                        LAYER 4: DATA STORES                                │
│                                                                             │
│  ┌─────────────────┐  ┌────────────────┐  ┌─────────────────────────────┐  │
│  │  REDIS (Upstash)│  │  TURSO (libSQL)│  │  PINECONE (Vector DB)       │  │
│  │                 │  │                │  │                             │  │
│  │  • Q-Tables     │  │  • requests    │  │  • Long-term memory         │  │
│  │    (Hash)       │  │  • providers   │  │  • Semantic search          │  │
│  │  • Circuit      │  │  • circuit_    │  │  • Cohere v4 embeddings     │  │
│  │    state (JSON) │  │    events      │  │  • 1024 dimensions          │  │
│  │  • STM (List)   │  │  • routing_    │  │                             │  │
│  │  • Trust (Hash) │  │    decisions   │  │                             │  │
│  │  • Telemetry    │  │                │  │                             │  │
│  │    (Streams)    │  │                │  │                             │  │
│  └─────────────────┘  └────────────────┘  └─────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│                     LAYER 5: OPERATOR DASHBOARD                             │
│                                                                             │
│  ┌──────┐ ┌──────────┐ ┌────────┐ ┌─────────┐ ┌───────┐ ┌──────┐ ┌──────┐│
│  │ Grid │ │Providers │ │Metrics │ │Circuits │ │Q-Table│ │Memory│ │Trust ││
│  │Status│ │ Control  │ │ & Cost │ │ Monitor │ │ View  │ │ Mgmt  │ │Scores││
│  └──────┘ └──────────┘ └────────┘ └─────────┘ └───────┘ └──────┘ └──────┘│
│                                                                             │
│  Polling-based (15s interval) · shadcn/ui · Responsive · Dark mode ready   │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. The 5 Layers

### Layer 1: HTTP API (Next.js App Router)

8 RESTful endpoints providing a control plane for the Grid. All routes use **dynamic imports** to avoid initialization-time side effects and enable tree-shaking. Every endpoint returns a uniform `ApiResponse<T>` envelope.

Key design decisions:
- **No server actions** — all operations go through the API route layer for consistency
- **Dynamic imports** — `await import("@/lib/core/router")` pattern prevents eager evaluation
- **Input validation** — required fields checked with clear 400 error messages
- **Error isolation** — consistent try/catch with console.error and 500 fallbacks

### Layer 2: Core Engine

The brain of the system, consisting of 6 independent modules:

| Module | File | Responsibility |
|--------|------|---------------|
| **Router** | `core/router.ts` | Task classification, Q-table selection, fallback execution, telemetry emission |
| **Registry** | `core/registry.ts` | Provider config management, in-memory stats with EMA smoothing, Redis persistence |
| **Circuit Breaker** | `core/circuitBreaker.ts` | Provider failure isolation, automatic state transitions, manual override |
| **Reward Governor** | `core/rewardGovernor.ts` | Reward sanitization, quality floor veto, clipping, anomaly smoothing |
| **Meter** | `core/meter.ts` | Usage recording to Turso, aggregation queries, recent request history |
| **Telemetry** | `rl/telemetry.ts` | Fire-and-forget event pushing to Redis Streams, active stream registry |

### Layer 3: Providers, RL Engine, Memory

**Provider Executor** (`providers/executor.ts`) — A unified interface that dispatches to provider-specific call functions:
- Groq, OpenAI, NVIDIA: OpenAI-compatible `/chat/completions` format
- AWS Bedrock: Converse API with different message structure
- Automatic cost calculation from per-token rates

**RL Worker** (`mini-services/rl-worker/`) — Standalone Bun service on port 3003:
- Consumes telemetry events from Redis Streams via consumer groups
- Computes sanitized rewards using the Governor pattern
- Updates tenant Q-tables with Q-learning rule
- Performs federated global update with Anti-Whale protection
- Auto-processes every 30 seconds

**Memory System**:
- STM: Redis-backed sliding window (10 messages, 24h TTL)
- LTM: Pinecone-backed vector search (1024-dim, metadata filtering)

### Layer 4: Data Stores

| Store | Technology | Used For |
|-------|-----------|----------|
| Redis | Upstash (REST) | Q-Tables, circuit state, STM, telemetry streams, trust scores, provider stats |
| Turso | libSQL (SQLite-compatible) | Persistent request logs, provider configs, circuit events, routing decisions |
| Pinecone | Serverless Vector DB | Long-term memory, semantic search, RAG |

### Layer 5: Operator Dashboard

Single-page React application at `/` with 8 tabs:
- **Grid** — Overall status, provider fleet overview, key metrics
- **Providers** — Enable/disable providers, view models and stats
- **Metrics** — Usage breakdown by provider and task type
- **Circuits** — Circuit breaker states with manual override
- **Q-Table** — Learned routing policy visualization grouped by task type
- **Memory** — STM/LTM testing and management
- **Trust** — Tenant trust profiles and tier breakdown
- **Terminal** — Live event log

Built with shadcn/ui components, 15-second polling interval, responsive layout.

---

## 3. Data Flow — Request Lifecycle

```
Client POST /api/router
       │
       ▼
┌──────────────────────────┐
│ 1. VALIDATE INPUT        │
│    - Check 'task' field  │
│    - Build traceId (UUID)│
└────────────┬─────────────┘
             │
             ▼
┌──────────────────────────────────────────────────────────┐
│ 2. CLASSIFY TASK                                         │
│    classifyTask(prompt) → reasoning | code |             │
│        fast-tool | analysis | chat                        │
│    estimateComplexity(prompt) → 0.0–1.0 (5 tiers)       │
│    estimateTokens(prompt) → ceil(chars / 4)              │
└────────────┬─────────────────────────────────────────────┘
             │
             ▼
┌──────────────────────────────────────────────────────────┐
│ 3. FILTER PROVIDERS                                      │
│    enabledProviders = getAllProviders()                   │
│        .filter(enabled && !isCircuitOpen(id))            │
│    → If none available → throw "No providers"            │
└────────────┬─────────────────────────────────────────────┘
             │
             ▼
┌──────────────────────────────────────────────────────────┐
│ 4. SELECT PROVIDER (Q-Table + ε-Greedy)                  │
│    if preferProvider && available → use it               │
│    if random() < ε (0.1) → random exploration            │
│    else:                                                 │
│      for each provider:                                  │
│        qValue = HGET tenant:q_table "taskType:provider"  │
│            || HGET global:q_table "taskType:provider"    │
│            || 0                                         │
│        statScore = successRate*0.4                      │
│                   + latencyScore*0.3                     │
│                   + costScore*0.3                        │
│        finalScore = qValue * 0.7 + statScore * 0.3      │
│      select provider with highest finalScore             │
│    build fallbackChain from remaining providers          │
└────────────┬─────────────────────────────────────────────┘
             │
             ▼
┌──────────────────────────────────────────────────────────┐
│ 5. SELECT MODEL                                          │
│    match provider.models by taskType                     │
│    fallback to first enabled or first model              │
└────────────┬─────────────────────────────────────────────┘
             │
             ▼
┌──────────────────────────────────────────────────────────┐
│ 6. EXECUTE INFERENCE                                     │
│    try:                                                  │
│      executeProvider(provider, model, request, traceId)  │
│        → callGroq / callOpenAI / callAWSBedrock / callNVIDIA │
│        → measure latency, compute cost                   │
│        → return InferenceResponse                        │
│    catch:                                                │
│      → try each fallback provider in chain               │
│      → if all fail → throw error                        │
└────────────┬─────────────────────────────────────────────┘
             │
             ▼
┌──────────────────────────────────────────────────────────┐
│ 7. UPDATE STATE                                          │
│    ┌─ recordSuccess / recordFailure → Circuit Breaker   │
│    ├─ sanitizeReward → Reward Governor                  │
│    ├─ updateProviderStats → Registry (EMA smoothing)    │
│    ├─ recordUsage → Turso (persistent log)              │
│    └─ pushTelemetryEvent → Redis Stream (fire-and-forget)│
└────────────┬─────────────────────────────────────────────┘
             │
             ▼
┌──────────────────────────────────────────────────────────┐
│ 8. RETURN RESPONSE                                       │
│    {                                                     │
│      traceId, content, provider, model,                  │
│      routingDecision, tokensIn/Out,                      │
│      latencyMs, cost, memoryUsed                         │
│    }                                                     │
└──────────────────────────────────────────────────────────┘

--- ASYNC (RL Worker, every 30s) ---

┌──────────────────────────────────────────────────────────┐
│ 9. RL WORKER EPOCH                                       │
│    1. Discover active streams from SADD set              │
│    2. XREADGROUP from each tenant stream                 │
│    3. For each event:                                    │
│       a. Idempotency check (SET NX, 24h TTL)           │
│       b. sanitizeReward (Governor pattern)              │
│       c. Update tenant Q-table:                         │
│          Q_new = Q_old + 0.1 * (reward - Q_old)         │
│       d. Track delta for global update                  │
│    4. Federated global update:                          │
│       weight = min(5.0, log10(1 + volume))              │
│       global_Q += 0.05 * weighted_avg(delta)            │
│    5. XACK processed messages                            │
└──────────────────────────────────────────────────────────┘
```

---

## 4. RL Routing Pipeline

### Q-Table Structure

The Q-table is a Redis Hash where:
- **Key format**: `policy:{orgId}:{env}:{version}:q_table` (tenant) or `policy:global:{version}:q_table` (global)
- **Field**: `stateAction` string, e.g., `"reasoning:groq"`, `"code:openai"`, `"chat:aws"`
- **Value**: Floating-point Q-value representing expected cumulative reward

### Q-Learning Update Rule

```
Q_new = Q_old + α * (Reward - Q_old)
```

Where:
- `α = 0.1` (learning rate) — controls how fast the system adapts
- `Reward` is the sanitized reward signal from the Governor
- A positive delta means the action was better than expected; negative means worse

### Exploration Strategy

The system uses **epsilon-greedy exploration**:
- With probability `ε = 0.1` (10%), a random provider is selected regardless of Q-values
- This ensures the system continues to discover potentially better provider-task combinations
- Exploration events are flagged in telemetry with `isExploration: true`

### Feedback Loop

```
  Request ──→ Router ──→ Provider ──→ Response
                              │
                              ▼
                    ┌─ latency (ms)
                    ├─ cost ($)
                    ├─ quality (0-1)
                    └─ success/failure
                              │
                              ▼
                    Reward Governor (sanitize)
                              │
                              ▼
                    Telemetry Stream (XADD)
                              │
                              ▼
                    RL Worker (30s epoch)
                              │
                              ▼
                    Q-Table Update
                              │
                              ▼
                    Better routing next time
```

---

## 5. Multi-Tenant Architecture (Micro-Grids)

Each tenant (organization) operates as an isolated **Micro-Grid** with its own:

| Resource | Isolation Mechanism | Redis Key Pattern |
|----------|-------------------|-------------------|
| Q-Table | Separate Redis Hash | `policy:{orgId}:{env}:{version}:q_table` |
| Telemetry | Separate Redis Stream | `telemetry:{orgId}:{env}:stream` |
| Trust State | Separate Redis Hash | `tenant:trust:{orgId}` |
| STM | Session-keyed Lists | `stm:session:{sessionId}` |
| LTM | Metadata-filtered Vectors | `org_id: {orgId}` filter |
| Usage Logs | org_id column | Turso `requests.org_id` |

### Federated Learning

Tenant learnings flow upward into a shared global prior:

```
  Tenant A Q-Table  ──┐
  Tenant B Q-Table  ──┤─── Weighted Average ──→ Global Q-Table
  Tenant C Q-Table  ──┘     (Anti-Whale)

  Global Q-Table ──→ Fallback for tenants with no data (cold start)
```

### Cold Start Strategy

New tenants with no Q-table data fall back to:
1. **Tenant Q-table** → `0` entries (no data yet)
2. **Global Q-table** → shared learned prior
3. **Default** → `0` (uninitialized)
4. **Stat score** → 30% weight from provider stats ensures reasonable initial routing

---

## 6. Memory System

### Short-Term Memory (STM)

```
Redis List: stm:session:{sessionId}

┌──────┬─────────┬────────────────────┬───────────┐
│ Role │ Content │ Timestamp           │ Tokens    │
├──────┼─────────┼────────────────────┼───────────┤
│ user │ "Hello" │ 1712345678901       │ 2         │
│ asst │ "Hi..." │ 1712345679000       │ 15        │
│ user │ "Write.."│ 1712345680000      │ 20        │
└──────┴─────────┴────────────────────┴───────────┘
         ↑ LTRIM to keep last 10 messages
         ↑ EXPIRE 86400 (24h inactivity TTL)
```

- **Write**: `RPUSH` (append to tail)
- **Read**: `LRANGE -N -1` (read last N messages)
- **Prune**: `LTRIM -10 -1` (keep only last 10)
- **Token estimation**: `ceil(content.length / 4)`

### Long-Term Memory (LTM) / RAG

```
Pinecone Index: agentic-os-memory (1024 dims, cosine similarity)

┌───────────────────────────────────────────────────────────┐
│  Vector ID: uuid                                          │
│  Values: [1024 floats] — Cohere v4 embedding              │
│  Metadata:                                                 │
│    org_id: "tenant-a"                                     │
│    content: "truncated to 1000 chars"                     │
│    created_at: "1712345678901"                             │
│    updated_at: "1712345678901"                             │
│    ...custom metadata                                     │
└───────────────────────────────────────────────────────────┘

  Query: vector search with org_id filter → top-K results
```

- **Embedding model**: Cohere v4 (placeholder — real implementation uses AWS Bedrock)
- **Dimension**: 1024
- **Distance metric**: Cosine similarity
- **Namespace**: Metadata filter by `org_id`
- **Default top-K**: 5

---

## 7. Circuit Breaker Design

### State Machine

```
              recordFailure() x5
    CLOSED ─────────────────────► OPEN
      ▲                            │
      │                       30s timeout
      │                            │
      │  probe success x3          ▼
      │                    HALF_OPEN
      │                    │       │
      │                    │    probe fail
      │                    │       │
      └────────────────────┘       │
        (full reset)               ▼
                              OPEN (re-entered)
```

### Three Degradation Rules

| Rule | Condition | Effect |
|------|-----------|--------|
| **Rule 1: Consecutive Failures** | `failureCount >= 5` | Hard OPEN — provider completely disabled |
| **Rule 2: Error Rate** | `errorRate > 20%` | Degrade — sets reason flag (does not OPEN) |
| **Rule 3: Latency** | `avgLatency > 3000ms` | Degrade — sets reason flag (does not OPEN) |

### Half-Open Recovery

When a circuit has been OPEN for 30 seconds (`CIRCUIT_RECOVERY_TIMEOUT_MS`), it transitions to `half_open`:
- Allows up to 3 probe requests (`CIRCUIT_HALF_OPEN_MAX_ATTEMPTS`)
- Any probe failure immediately re-opens the circuit
- 3 consecutive successful probes → transition back to `closed`

### Manual Override

Operators can force circuits via the API:
- `POST /api/circuit` with `{ action: "open" }` — force open
- `POST /api/circuit` with `{ action: "close" }` — full reset to closed
- `POST /api/circuit` with `{ action: "reset" }` — clear all counters

---

## 8. Reward Governor (Anti-Hacking Measures)

The Reward Governor prevents reward hacking and ensures system stability:

### Step 1: Lexicographic Quality Floor (Veto)

```
if (quality < 0.4 OR failed):
    reward = -1.0  (REWARD_BOUNDS.min)
    // Output is garbage — kill the reward entirely
```

This is a lexicographic constraint: quality is a hard prerequisite, not just another weighted factor.

### Step 2: Weighted Raw Reward

```
rawReward = quality * 1.0
          - (latency / 5000) * 0.3
          - (cost / 0.10) * 0.2
```

Normalization bounds: 5000ms = worst latency, $0.10 = worst cost.

### Step 3: Reward Clipping

```
clippedReward = max(-1.0, min(1.0, rawReward))
```

Prevents run-away math from unusual metric combinations.

### Step 4: Anomaly Smoothing

```
finalReward = clippedReward > 0.95 ? 0.95 : clippedReward
```

Dampens suspiciously perfect scores that could indicate gaming or measurement errors.

### Cost Spike Detection

```
isCostSpike(currentCost, avgCost):
    currentCost > avgCost * 5  → true
```

Detected spikes can be used to increase the cost penalty dynamically.

---

## 9. Trust Engine (Tenant Credibility)

### Scoring Formula

```
trustScore = 0.35 * stability
           + 0.25 * snr
           + 0.25 * alignment
           + 0.15 * (1 - explorationRatio)
```

| Component | Description | Formula |
|-----------|-------------|---------|
| **Stability** | How consistent are the tenant's updates? | `1 - variance` (lower variance = higher stability) |
| **SNR** | Signal-to-noise ratio | `goodUpdates / totalUpdates` |
| **Alignment** | How aligned with the global policy? | Cosine similarity between tenant and global Q-vectors |
| **Exploration** | How much random exploration? | `1 - explorationRatio` (less exploration = higher score) |

### Effective Weight for Federated Updates

```
effectiveWeight = trustScore * min(5.0, log10(1 + volume))
```

This prevents high-volume tenants from dominating the global prior (Anti-Whale).

### Trust Tier Assignment

| Tier | Score | Price Multiplier | Access |
|------|-------|-----------------|--------|
| **Gold** | >= 0.85 | 0.9x (discount) | All providers including premium |
| **Standard** | >= 0.60 | 1.0x (normal) | Standard providers |
| **Variable** | >= 0.30 | 1.5x (surcharge) | Limited to basic providers |
| **Risk** | < 0.30 | 2.5x (high surcharge) | Restricted access |

Provider-level `minTrustScore` controls which tiers can access specific providers. For example, AWS Bedrock requires `minTrustScore: 0.6` (Standard tier or above).

---

## 10. Federated Learning (Global Prior + Anti-Whale)

### Aggregation Pipeline

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│ Tenant A     │     │ Tenant B     │     │ Tenant C     │
│ delta: +0.05 │     │ delta: +0.12 │     │ delta: -0.03 │
│ volume: 1000 │     │ volume: 500  │     │ volume: 50   │
└──────┬───────┘     └──────┬───────┘     └──────┬───────┘
       │                    │                    │
       ▼                    ▼                    ▼
  weight =            weight =            weight =
  min(5, log10(1001))  min(5, log10(501))  min(5, log10(51))
  = 3.00               = 2.70               = 1.71
       │                    │                    │
       ▼                    ▼                    ▼
  weighted =           weighted =           weighted =
  0.05 * 3.00          0.12 * 2.70          -0.03 * 1.71
  = 0.150              = 0.324              = -0.051
       │                    │                    │
       └──────────┬─────────┴──────────┬────────┘
                  ▼                    ▼
       sum_weights = 3.00 + 2.70 + 1.71 = 7.41
       sum_weighted = 0.150 + 0.324 - 0.051 = 0.423
                  │
                  ▼
       final_delta = 0.423 / 7.41 = 0.057
                  │
                  ▼
       global_Q += 0.05 * 0.057  (meta-learning rate)
```

### Anti-Whale Protection

Without dampening, a tenant sending 1M requests would completely dominate the global prior. The log-scaled weight ensures diminishing returns:

```
volume = 10    → weight = 1.04
volume = 100   → weight = 2.00
volume = 1,000 → weight = 3.00
volume = 10,000→ weight = 4.00
volume = 100,000→ weight = 5.00 (capped)
```

---

## 11. Database Schemas

### Turso Tables

```sql
-- Provider configurations (persistent)
CREATE TABLE providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    priority INTEGER NOT NULL DEFAULT 99,
    base_url TEXT NOT NULL DEFAULT '',
    config_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Inference request logs
CREATE TABLE requests (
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
);

-- Circuit breaker event log
CREATE TABLE circuit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL,
    event_type TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    timestamp INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Routing decision log
CREATE TABLE routing_decisions (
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
);

-- Indexes
CREATE INDEX idx_requests_provider ON requests(provider);
CREATE INDEX idx_requests_org ON requests(org_id);
CREATE INDEX idx_requests_created ON requests(created_at);
CREATE INDEX idx_circuit_events_provider ON circuit_events(provider);
CREATE INDEX idx_routing_decisions_trace ON routing_decisions(trace_id);
```

### Redis Key Namespaces

| Key Pattern | Data Type | Purpose |
|-------------|-----------|---------|
| `policy:global:{version}:q_table` | Hash | Global Q-table (field=stateAction, value=Q-value) |
| `policy:{orgId}:{env}:{version}:q_table` | Hash | Tenant-specific Q-table |
| `circuit:{provider}:state` | JSON string | Circuit breaker state |
| `circuit:{provider}:failures` | Counter | Consecutive failure count |
| `provider:{provider}:stats` | JSON string | Provider performance stats |
| `provider:{provider}:task:{taskType}:stats` | JSON string | Per-task provider stats |
| `telemetry:{orgId}:{env}:stream` | Stream | Telemetry event stream |
| `system:active_org_streams` | Set | Registry of active tenant streams |
| `tenant:trust:{orgId}` | Hash | Tenant trust profile |
| `stm:session:{sessionId}` | List | Short-term memory messages |
| `processed:{traceId}:{providerId}` | String (SET NX) | Idempotency guard (24h TTL) |
| `system:grid_health` | JSON string | Cached grid health status |
| `system:last_epoch` | String | Last RL worker epoch timestamp |
| `registry:config:{providerId}` | JSON string | Persisted provider config |

### Pinecone Index

| Property | Value |
|----------|-------|
| **Index Name** | `agentic-os-memory` (configurable) |
| **Dimension** | 1024 |
| **Metric** | Cosine similarity |
| **Deployment** | Serverless (AWS us-east-1) |
| **Embedding Model** | Cohere v4 (via AWS Bedrock) |
| **Metadata Fields** | `org_id`, `content` (truncated to 1000 chars), `created_at`, `updated_at`, custom |

---

## 12. Security Considerations

### API Key Management
- All LLM provider API keys are stored as **environment variables**, never in code or databases
- Keys are referenced by name in `ProviderConfig.apiKeyEnvVar` and accessed via `process.env[]`
- AWS Bedrock requires separate access key, secret key, and region

### Tenant Isolation
- Each tenant's Q-table is stored in a separate Redis Hash with org-specific key prefix
- Telemetry streams are isolated per tenant (`telemetry:{orgId}:{env}:stream`)
- LTM queries are filtered by `org_id` metadata to prevent cross-tenant data leakage
- STM sessions are keyed by `sessionId` (no org isolation assumed — sessions are session-scoped)

### Input Validation
- All API endpoints validate required fields with clear 400 error messages
- No raw user input is passed directly to providers without sanitization through message building
- Task classification is heuristic-based (no user-controlled routing bypass)

### Circuit Breaker as DDoS Mitigation
- Automatic provider isolation prevents cascade failures
- Latency thresholds prevent slow providers from degrading overall system performance
- Recovery timeouts prevent thrashing between open and closed states

### Reward Hacking Prevention
- Quality floor veto prevents gaming via artificially low-quality responses
- Reward clipping prevents extreme values from destabilizing Q-tables
- Anomaly smoothing caps suspiciously perfect scores
- Anti-Whale dampening prevents high-volume tenants from manipulating global policy

### Idempotency
- RL Worker uses `SET NX` with 24h TTL on `processed:{traceId}:{providerId}` to prevent double-processing of telemetry events
- Redis Streams consumer groups (`XREADGROUP`) provide at-least-once delivery with explicit `XACK`

### Notes on Production Readiness
- This is an educational/research system. Production deployment would need:
  - Authentication/authorization middleware
  - Rate limiting per tenant
  - Encrypted Redis connections
  - Audit logging for circuit breaker overrides
  - More sophisticated task classification (ML-based, not just keyword heuristics)
  - Real embedding generation for LTM (currently uses zero-vector placeholder)
