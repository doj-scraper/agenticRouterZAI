// ============================================================
// AGENTIC OS GRID — Core Type Definitions
// ============================================================

// --- Provider Types ---
export type ProviderId = "groq" | "openai" | "aws" | "nvidia";

export type ProviderStatus = "active" | "degraded" | "disabled" | "circuit_open";

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  enabled: boolean;
  priority: number;
  baseUrl: string;
  apiKeyEnvVar: string;
  models: ProviderModel[];
  status: ProviderStatus;
  costPerTokenIn: number;
  costPerTokenOut: number;
  maxContextTokens: number;
  minTrustScore: number; // minimum trust required to access this provider
}

export interface ProviderModel {
  id: string;
  name: string;
  contextWindow: number;
  inputCostPer1k: number;
  outputCostPer1k: number;
  supportedTaskTypes: TaskType[];
  enabled: boolean;
}

export interface ProviderStats {
  id: ProviderId;
  successRate: number;
  avgLatency: number;
  avgCost: number;
  qualityScore: number;
  usageCount: number;
  totalTokensIn: number;
  totalTokensOut: number;
  totalCost: number;
  lastUsed: number;
  taskStats: Partial<Record<TaskType, TaskProviderStats>>;
  lastUpdated: number;
}

export interface TaskProviderStats {
  successRate: number;
  avgLatency: number;
  avgCost: number;
  usageCount: number;
}

// --- Task & Routing Types ---
export type TaskType = "reasoning" | "fast-tool" | "code" | "analysis" | "chat" | "embedding";

export type UserPriority = "fast" | "cheap" | "quality";

export interface TaskProfile {
  type: TaskType;
  complexity: number; // 0–1
  tokenEstimate: number;
  userPriority?: UserPriority;
  orgId?: string;
  environment?: "prod" | "dev";
}

export interface RoutingDecision {
  traceId: string;
  taskType: TaskType;
  selectedProvider: ProviderId;
  selectedModel: string;
  fallbackChain: ProviderId[];
  decisionReason: string;
  qValue: number;
  isExploration: boolean;
  timestamp: number;
}

export interface RoutingState {
  taskType: string;
  complexity: number;
  tokenEstimate: number;
  userPriority?: UserPriority;
}

// --- Circuit Breaker Types ---
export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerState {
  provider: ProviderId;
  state: CircuitState;
  failureCount: number;
  successCount: number;
  lastFailure: number | null;
  lastSuccess: number | null;
  errorRate: number;
  avgLatency: number;
  reason?: string;
  openedAt: number | null;
  halfOpenAttempts: number;
}

// --- Request / Inference Types ---
export type RequestStatus = "success" | "failed" | "timeout" | "rate_limited";

export interface InferenceRequest {
  traceId: string;
  orgId: string;
  environment: "prod" | "dev";
  provider: ProviderId;
  model: string;
  prompt: string;
  systemPrompt?: string;
  messages?: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  taskType: TaskType;
  tokenEstimate: number;
  timestamp: number;
}

export interface InferenceResponse {
  traceId: string;
  provider: ProviderId;
  model: string;
  content: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  cost: number;
  status: RequestStatus;
  timestamp: number;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

// --- Metering & Telemetry Types ---
export interface UsageRecord {
  traceId: string;
  orgId: string;
  environment: "prod" | "dev";
  provider: ProviderId;
  model: string;
  taskType: TaskType;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  cost: number;
  status: RequestStatus;
  isExploration: boolean;
  qualityScore?: number;
  timestamp: number;
}

export interface MetricsSummary {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  avgLatencyMs: number;
  totalCost: number;
  totalTokensIn: number;
  totalTokensOut: number;
  providerBreakdown: Record<ProviderId, ProviderMetrics>;
  taskTypeBreakdown: Record<TaskType, number>;
  periodStart: number;
  periodEnd: number;
}

export interface ProviderMetrics {
  requests: number;
  successRate: number;
  avgLatencyMs: number;
  totalCost: number;
  totalTokensIn: number;
  totalTokensOut: number;
}

// --- RL / Q-Table Types ---
export interface QTableEntry {
  stateAction: string; // e.g., "reasoning:groq"
  value: number;
  updates: number;
  lastUpdated: number;
}

export interface RLConfig {
  policyVersion: string;
  learningRate: number; // α
  explorationRate: number; // ε (epsilon)
  rewardWeights: RewardWeights;
  rewardBounds: { min: number; max: number };
  qualityFloor: number;
}

export interface RewardWeights {
  quality: number;
  latency: number;
  cost: number;
  failure: number;
}

export interface RewardSignal {
  traceId: string;
  quality: number;       // 0–1
  latencyNorm: number;   // 0–1 (normalized)
  costNorm: number;      // 0–1 (normalized)
  failed: boolean;
  rawReward: number;
  sanitizedReward: number;
}

// --- Multi-Tenant Types ---
export interface MultiTenantTelemetryEvent {
  traceId: string;
  orgId: string;
  environment: "prod" | "dev";
  timestamp: number;
  policyVersion: string;
  state: RoutingState;
  action: {
    providerId: ProviderId;
    model: string;
    isExploration: boolean;
  };
  execution: {
    latencyMs: number;
    cost: number;
    tokensIn: number;
    tokensOut: number;
    status: RequestStatus;
    qualityScore?: number;
  };
  reward: {
    totalScore: number | null;
  };
}

export interface TenantDelta {
  orgId: string;
  stateAction: string;
  oldQ: number;
  newQ: number;
  delta: number;
  volume: number;
  timestamp: number;
}

// --- Trust Scoring Types ---
export interface TenantTrust {
  orgId: string;
  trustScore: number;        // 0–1
  stability: number;         // 0–1
  snr: number;              // signal-to-noise ratio 0–1
  alignment: number;        // cosine similarity with global 0–1
  explorationRatio: number; // 0–1
  totalUpdates: number;
  effectiveWeight: number;  // trustScore * log(1+volume)
  lastUpdated: number;
  tier: TrustTier;
}

export type TrustTier = "gold" | "standard" | "variable" | "risk";

// --- Memory Types ---
export interface ShortTermMemoryEntry {
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  tokens: number;
}

export interface LongTermMemoryEntry {
  id: string;
  orgId: string;
  content: string;
  embedding?: number[];
  metadata: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryQuery {
  orgId: string;
  query: string;
  topK?: number;
  filter?: Record<string, string>;
}

export interface MemoryContext {
  shortTerm: ShortTermMemoryEntry[];
  longTerm: LongTermMemoryEntry[];
  totalTokens: number;
}

// --- Grid Health Types ---
export interface GridHealth {
  status: "healthy" | "degraded" | "critical";
  activeProviders: number;
  totalProviders: number;
  circuitBreakersOpen: number;
  avgLatencyMs: number;
  errorRate: number;
  lastEpoch: number;
  globalQTableSize: number;
  activeTenants: number;
}

// --- API Types ---
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: number;
}

export interface RouterRequest {
  task: string;
  context?: string;
  taskType?: TaskType;
  userPriority?: UserPriority;
  orgId?: string;
  environment?: "prod" | "dev";
  sessionId?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  preferProvider?: ProviderId;
}

export interface RouterResponse {
  traceId: string;
  content: string;
  provider: ProviderId;
  model: string;
  routingDecision: RoutingDecision;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  cost: number;
  memoryUsed: number;
}
