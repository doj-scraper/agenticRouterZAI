// ============================================================
// AGENTIC OS GRID — System Configuration
// ============================================================

import type { ProviderConfig, ProviderId, RLConfig, RewardWeights } from "@/lib/types";

// --- Grid Identity ---
export const GRID_ID = "agentic-os-grid";
export const GRID_VERSION = "1.0.0";

// --- RL Configuration ---
export const POLICY_VERSION = process.env.GRID_POLICY_VERSION || "v1.1";
export const LEARNING_RATE = parseFloat(process.env.GRID_LEARNING_RATE || "0.1");
export const EXPLORATION_RATE = parseFloat(process.env.GRID_EXPLORATION_RATE || "0.1");
export const REWARD_QUALITY_FLOOR = parseFloat(process.env.GRID_REWARD_QUALITY_FLOOR || "0.4");
export const META_LEARNING_RATE = parseFloat(process.env.GRID_META_LEARNING_RATE || "0.05");
export const TRUST_INITIAL_SCORE = parseFloat(process.env.GRID_TRUST_INITIAL_SCORE || "0.3");

export const REWARD_WEIGHTS: RewardWeights = {
  quality: 1.0,
  latency: 0.001,
  cost: 10.0,
  failure: 5.0,
};

export const REWARD_BOUNDS = { min: -1.0, max: 1.0 };

export const RL_CONFIG: RLConfig = {
  policyVersion: POLICY_VERSION,
  learningRate: LEARNING_RATE,
  explorationRate: EXPLORATION_RATE,
  rewardWeights: REWARD_WEIGHTS,
  rewardBounds: REWARD_BOUNDS,
  qualityFloor: REWARD_QUALITY_FLOOR,
};

// --- Circuit Breaker Configuration ---
export const CIRCUIT_FAILURE_THRESHOLD = parseInt(process.env.GRID_CIRCUIT_FAILURE_THRESHOLD || "5");
export const CIRCUIT_ERROR_RATE_THRESHOLD = parseFloat(process.env.GRID_CIRCUIT_ERROR_RATE_THRESHOLD || "0.2");
export const CIRCUIT_LATENCY_THRESHOLD = parseInt(process.env.GRID_CIRCUIT_LATENCY_THRESHOLD || "3000");
export const CIRCUIT_HALF_OPEN_MAX_ATTEMPTS = 3;
export const CIRCUIT_RECOVERY_TIMEOUT_MS = 30000; // 30 seconds before trying half-open

// --- Memory Configuration ---
export const STM_MAX_MESSAGES = 10; // sliding window
export const STM_PRUNING_THRESHOLD = 0.8; // prune at 80% of model context
export const LTM_DEFAULT_TOP_K = 5;
export const LTM_MAX_CONTEXT_TOKENS = 50000;
export const LTM_EMBEDDING_DIMENSION = 1024;

// --- Trust Configuration ---
export const TRUST_TIERS = {
  gold: { min: 0.85, max: 1.0, priceMultiplier: 0.9 },
  standard: { min: 0.6, max: 0.85, priceMultiplier: 1.0 },
  variable: { min: 0.3, max: 0.6, priceMultiplier: 1.5 },
  risk: { min: 0.0, max: 0.3, priceMultiplier: 2.5 },
} as const;

export const TRUST_WEIGHTS = {
  stability: 0.35,
  snr: 0.25,
  alignment: 0.25,
  exploration: 0.15,
} as const;

// --- Provider Registry (Default Configuration) ---
export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: "groq",
    name: "Groq",
    enabled: true,
    priority: 1,
    baseUrl: "https://api.groq.com/openai/v1",
    apiKeyEnvVar: "GROQ_API_KEY",
    models: [
      {
        id: "llama-3.3-70b-versatile",
        name: "Llama 3.3 70B",
        contextWindow: 131072,
        inputCostPer1k: 0.59,
        outputCostPer1k: 0.79,
        supportedTaskTypes: ["fast-tool", "chat", "code", "analysis"],
        enabled: true,
      },
      {
        id: "llama-3.1-8b-instant",
        name: "Llama 3.1 8B",
        contextWindow: 131072,
        inputCostPer1k: 0.05,
        outputCostPer1k: 0.08,
        supportedTaskTypes: ["fast-tool", "chat"],
        enabled: true,
      },
    ],
    status: "active",
    costPerTokenIn: 0.00000059,
    costPerTokenOut: 0.00000079,
    maxContextTokens: 131072,
    minTrustScore: 0.0,
  },
  {
    id: "openai",
    name: "OpenAI",
    enabled: true,
    priority: 2,
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnvVar: "OPENAI_API_KEY",
    models: [
      {
        id: "gpt-4o",
        name: "GPT-4o",
        contextWindow: 128000,
        inputCostPer1k: 2.50,
        outputCostPer1k: 10.00,
        supportedTaskTypes: ["reasoning", "code", "analysis", "chat"],
        enabled: true,
      },
      {
        id: "gpt-4o-mini",
        name: "GPT-4o Mini",
        contextWindow: 128000,
        inputCostPer1k: 0.15,
        outputCostPer1k: 0.60,
        supportedTaskTypes: ["fast-tool", "chat", "code"],
        enabled: true,
      },
    ],
    status: "active",
    costPerTokenIn: 0.00000250,
    costPerTokenOut: 0.00001000,
    maxContextTokens: 128000,
    minTrustScore: 0.0,
  },
  {
    id: "aws",
    name: "AWS Bedrock",
    enabled: true,
    priority: 3,
    baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
    apiKeyEnvVar: "AWS_BEDROCK_ACCESS_KEY",
    models: [
      {
        id: "anthropic.claude-3-5-sonnet-20241022-v2:0",
        name: "Claude 3.5 Sonnet",
        contextWindow: 200000,
        inputCostPer1k: 3.00,
        outputCostPer1k: 15.00,
        supportedTaskTypes: ["reasoning", "code", "analysis"],
        enabled: true,
      },
      {
        id: "anthropic.claude-3-haiku-20240307-v1:0",
        name: "Claude 3 Haiku",
        contextWindow: 200000,
        inputCostPer1k: 0.25,
        outputCostPer1k: 1.25,
        supportedTaskTypes: ["fast-tool", "chat"],
        enabled: true,
      },
    ],
    status: "active",
    costPerTokenIn: 0.00000300,
    costPerTokenOut: 0.00001500,
    maxContextTokens: 200000,
    minTrustScore: 0.6,
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    enabled: false,
    priority: 4,
    baseUrl: "https://integrate.api.nvidia.com/v1",
    apiKeyEnvVar: "NVIDIA_API_KEY",
    models: [
      {
        id: "meta/llama-3.1-405b-instruct",
        name: "Llama 3.1 405B",
        contextWindow: 131072,
        inputCostPer1k: 2.00,
        outputCostPer1k: 2.00,
        supportedTaskTypes: ["reasoning", "code", "analysis"],
        enabled: true,
      },
    ],
    status: "disabled",
    costPerTokenIn: 0.00000200,
    costPerTokenOut: 0.00000200,
    maxContextTokens: 131072,
    minTrustScore: 0.0,
  },
];

// --- Redis Key Namespaces ---
export const REDIS_KEYS = {
  // Q-Table
  globalQTable: (version: string) => `policy:global:${version}:q_table`,
  tenantQTable: (orgId: string, env: string, version: string) =>
    `policy:${orgId}:${env}:${version}:q_table`,

  // Circuit Breaker
  circuitState: (provider: ProviderId) => `circuit:${provider}:state`,
  circuitFailures: (provider: ProviderId) => `circuit:${provider}:failures`,

  // Provider Stats
  providerStats: (provider: ProviderId) => `provider:${provider}:stats`,
  providerTaskStats: (provider: ProviderId, taskType: string) =>
    `provider:${provider}:task:${taskType}:stats`,

  // Telemetry Streams
  tenantStream: (orgId: string, env: string) =>
    `telemetry:${orgId}:${env}:stream`,
  globalLearningStream: "global:learning_stream",
  activeOrgStreams: "system:active_org_streams",

  // Trust
  tenantTrust: (orgId: string) => `tenant:trust:${orgId}`,

  // STM (Short-Term Memory)
  stmSession: (sessionId: string) => `stm:session:${sessionId}`,

  // Idempotency
  processedEvent: (traceId: string, providerId: string) =>
    `processed:${traceId}:${providerId}`,

  // System
  gridHealth: "system:grid_health",
  lastEpoch: "system:last_epoch",
} as const;
