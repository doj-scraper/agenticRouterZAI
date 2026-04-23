// ============================================================
// AGENTIC OS GRID — Model Router (The Intelligence Switch)
// The brain of the system. Selects optimal provider using:
//   1. Q-table lookup (RL-learned values)
//   2. Circuit breaker checks
//   3. Epsilon-greedy exploration
//   4. Context-aware scoring fallback
// ============================================================

import { v4 as uuid } from "uuid";
import type {
  ProviderId,
  ProviderConfig,
  RoutingDecision,
  TaskProfile,
  RouterResponse,
  RouterRequest,
  InferenceResponse,
} from "@/lib/types";
import { EXPLORATION_RATE, POLICY_VERSION, REDIS_KEYS } from "@/lib/config";
import { redis } from "@/lib/db/redis";
import { recordSuccess, recordFailure, isCircuitOpen } from "@/lib/core/circuitBreaker";
import { getEnabledProviders, getProviderStats, updateProviderStats, getAllProviders } from "@/lib/core/registry";
import { recordUsage } from "@/lib/core/meter";
import { sanitizeReward } from "@/lib/core/rewardGovernor";
import { executeProvider } from "@/lib/providers/executor";
import { pushTelemetryEvent } from "@/lib/rl/telemetry";

/**
 * Main routing entry point.
 * 1. Classify the task
 * 2. Select optimal provider (Q-table + exploration)
 * 3. Execute inference
 * 4. Record metrics & emit telemetry
 */
export async function routeModel(request: RouterRequest): Promise<RouterResponse> {
  const traceId = uuid();
  const orgId = request.orgId || "default";
  const environment = request.environment || "dev";
  const startTime = Date.now();

  // --- Step 1: Build task profile ---
  const taskProfile: TaskProfile = {
    type: request.taskType || classifyTask(request.task),
    complexity: estimateComplexity(request.task),
    tokenEstimate: estimateTokens(request.task),
    userPriority: request.userPriority,
    orgId,
    environment,
  };

  // --- Step 2: Get available providers (circuit-filtered) ---
  const enabledProviders = getEnabledProviders().filter(
    (p) => !isCircuitOpen(p.id)
  );

  if (enabledProviders.length === 0) {
    throw new Error("No available providers — all circuits are open or providers disabled");
  }

  // --- Step 3: Select provider via Q-table ---
  const { provider, model, isExploration, qValue } = await selectProvider(
    taskProfile,
    enabledProviders,
    request.preferProvider
  );

  // --- Step 4: Build routing decision ---
  const fallbackChain = enabledProviders
    .filter((p) => p.id !== provider.id)
    .map((p) => p.id);

  const routingDecision: RoutingDecision = {
    traceId,
    taskType: taskProfile.type,
    selectedProvider: provider.id,
    selectedModel: model.id,
    fallbackChain,
    decisionReason: isExploration ? "epsilon_exploration" : "q_table_optimal",
    qValue,
    isExploration,
    timestamp: Date.now(),
  };

  // --- Step 5: Execute inference ---
  let response: InferenceResponse;
  let success = false;

  try {
    response = await executeWithFallback({
      provider,
      model,
      request,
      traceId,
      fallbackChain,
    });
    success = response.status === "success";

    // Update circuit breaker
    if (success) {
      await recordSuccess(provider.id, response.latencyMs);
    } else {
      await recordFailure(provider.id, response.status, response.latencyMs);
    }

    // Update provider stats
    const reward = sanitizeReward(
      success ? 0.7 : 0.1,
      response.latencyMs,
      response.cost,
      !success
    );

    await updateProviderStats(provider.id, {
      success,
      latency: response.latencyMs,
      cost: response.cost,
      tokensIn: response.tokensIn,
      tokensOut: response.tokensOut,
      qualityScore: reward.quality,
      taskType: taskProfile.type,
    });

    // Record usage
    await recordUsage({
      traceId,
      orgId,
      environment,
      provider: provider.id,
      model: model.id,
      taskType: taskProfile.type,
      tokensIn: response.tokensIn,
      tokensOut: response.tokensOut,
      latencyMs: response.latencyMs,
      cost: response.cost,
      status: response.status,
      isExploration,
      qualityScore: reward.quality,
      timestamp: Date.now(),
    });

    // Emit telemetry event for RL processing (non-blocking)
    pushTelemetryEvent({
      traceId,
      orgId,
      environment,
      timestamp: Date.now(),
      policyVersion: POLICY_VERSION,
      state: {
        taskType: taskProfile.type,
        complexity: taskProfile.complexity,
        tokenEstimate: taskProfile.tokenEstimate,
        userPriority: taskProfile.userPriority,
      },
      action: {
        providerId: provider.id,
        model: model.id,
        isExploration,
      },
      execution: {
        latencyMs: response.latencyMs,
        cost: response.cost,
        tokensIn: response.tokensIn,
        tokensOut: response.tokensOut,
        status: response.status,
        qualityScore: reward.quality,
      },
      reward: {
        totalScore: reward.sanitizedReward,
      },
    }).catch((err) => {
      console.warn("[Router] Failed to push telemetry:", err);
    });

    return {
      traceId,
      content: response.content,
      provider: provider.id,
      model: model.id,
      routingDecision,
      tokensIn: response.tokensIn,
      tokensOut: response.tokensOut,
      latencyMs: Date.now() - startTime,
      cost: response.cost,
      memoryUsed: 0,
    };
  } catch (error) {
    const latency = Date.now() - startTime;
    await recordFailure(provider.id, "execution_error", latency);

    await recordUsage({
      traceId,
      orgId,
      environment,
      provider: provider.id,
      model: model.id,
      taskType: taskProfile.type,
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: latency,
      cost: 0,
      status: "failed",
      isExploration,
      timestamp: Date.now(),
    });

    throw error;
  }
}

// --- Provider Selection (Q-table + Exploration) ---

async function selectProvider(
  taskProfile: TaskProfile,
  providers: ProviderConfig[],
  preferProvider?: ProviderId
): Promise<{
  provider: ProviderConfig;
  model: any;
  isExploration: boolean;
  qValue: number;
}> {
  // If user prefers a specific provider and it's available, use it
  if (preferProvider) {
    const preferred = providers.find((p) => p.id === preferProvider);
    if (preferred) {
      const model = selectModel(preferred, taskProfile);
      return {
        provider: preferred,
        model,
        isExploration: false,
        qValue: 0,
      };
    }
  }

  // Epsilon-greedy exploration
  const isExploration = Math.random() < EXPLORATION_RATE;

  if (isExploration) {
    const randomProvider = providers[Math.floor(Math.random() * providers.length)];
    const model = selectModel(randomProvider, taskProfile);
    return {
      provider: randomProvider,
      model,
      isExploration: true,
      qValue: 0,
    };
  }

  // Q-table lookup: score each provider for this task type
  const orgId = taskProfile.orgId || "default";
  const env = taskProfile.environment || "dev";
  const scoredProviders: Array<{
    provider: ProviderConfig;
    model: any;
    qValue: number;
  }> = [];

  for (const provider of providers) {
    const stateActionKey = `${taskProfile.type}:${provider.id}`;

    // Try tenant-specific Q-table first, fall back to global
    let qValue = 0;
    try {
      const tenantQ = await redis.hget(
        REDIS_KEYS.tenantQTable(orgId, env, POLICY_VERSION),
        stateActionKey
      );
      if (tenantQ) {
        qValue = parseFloat(tenantQ);
      } else {
        const globalQ = await redis.hget(
          REDIS_KEYS.globalQTable(POLICY_VERSION),
          stateActionKey
        );
        qValue = globalQ ? parseFloat(globalQ) : 0;
      }
    } catch {
      qValue = 0;
    }

    // Combine Q-value with provider stats for final score
    const pStats = getProviderStats(provider.id);
    const statScore = pStats
      ? pStats.successRate * 0.4 +
        (1 / Math.max(1, pStats.avgLatency)) * 100 * 0.3 +
        (1 / Math.max(0.0001, pStats.avgCost)) * 0.0001 * 0.3
      : 0.3;

    const finalScore = qValue * 0.7 + statScore * 0.3;

    const model = selectModel(provider, taskProfile);
    scoredProviders.push({
      provider,
      model,
      qValue: finalScore,
    });
  }

  // Sort by score descending, pick the best
  scoredProviders.sort((a, b) => b.qValue - a.qValue);

  return {
    ...scoredProviders[0],
    isExploration: false,
  };
}

function selectModel(provider: ProviderConfig, taskProfile: TaskProfile) {
  const matching = provider.models.filter(
    (m) =>
      m.enabled &&
      (m.supportedTaskTypes.includes(taskProfile.type) ||
        m.supportedTaskTypes.includes("chat"))
  );
  return matching[0] || provider.models.find((m) => m.enabled) || provider.models[0];
}

// --- Fallback Execution ---

async function executeWithFallback(params: {
  provider: ProviderConfig;
  model: any;
  request: RouterRequest;
  traceId: string;
  fallbackChain: ProviderId[];
}): Promise<InferenceResponse> {
  const { provider, model, request, traceId, fallbackChain } = params;

  try {
    return await executeProvider(provider, model, request, traceId);
  } catch (primaryError) {
    console.warn(
      `[Router] Primary provider ${provider.id} failed:`,
      primaryError
    );

    // Try fallbacks
    for (const fallbackId of fallbackChain) {
      const fallbackProvider = getAllProviders().find((p) => p.id === fallbackId);
      if (!fallbackProvider || isCircuitOpen(fallbackId)) continue;

      const fallbackModel = selectModel(fallbackProvider, {
        type: request.taskType || "chat",
        complexity: 0.5,
        tokenEstimate: 1000,
      });

      try {
        console.log(`[Router] Trying fallback: ${fallbackId}`);
        return await executeProvider(fallbackProvider, fallbackModel, request, traceId);
      } catch (fallbackError) {
        console.warn(`[Router] Fallback ${fallbackId} also failed:`, fallbackError);
        await recordFailure(fallbackId, "fallback_failure");
        continue;
      }
    }

    throw new Error(
      `All providers failed. Primary: ${provider.id}, Fallbacks tried: ${fallbackChain.join(", ")}`
    );
  }
}

// --- Task Classification Heuristics ---

function classifyTask(prompt: string): TaskProfile["type"] {
  const lower = prompt.toLowerCase();

  if (
    lower.includes("think") ||
    lower.includes("reason") ||
    lower.includes("analyze") ||
    lower.includes("compare") ||
    lower.includes("evaluate")
  ) {
    return "reasoning";
  }
  if (
    lower.includes("code") ||
    lower.includes("function") ||
    lower.includes("implement") ||
    lower.includes("debug") ||
    lower.includes("fix") ||
    lower.includes("build")
  ) {
    return "code";
  }
  if (
    lower.includes("quick") ||
    lower.includes("fast") ||
    lower.includes("simple") ||
    lower.includes("summarize")
  ) {
    return "fast-tool";
  }
  if (
    lower.includes("data") ||
    lower.includes("chart") ||
    lower.includes("report") ||
    lower.includes("metrics")
  ) {
    return "analysis";
  }

  return "chat";
}

function estimateComplexity(prompt: string): number {
  const length = prompt.length;
  if (length < 50) return 0.2;
  if (length < 200) return 0.4;
  if (length < 1000) return 0.6;
  if (length < 5000) return 0.8;
  return 1.0;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4); // rough approximation: 1 token ≈ 4 chars
}

// --- Grid Health ---

export async function getGridHealth() {
  const allProviders = getAllProviders();
  const circuitStates = (await import("@/lib/core/circuitBreaker")).getAllCircuitStates();

  const openCircuits = circuitStates.filter((c) => c.state === "open").length;
  const activeProviders = allProviders.filter((p) => p.enabled && p.status !== "circuit_open").length;

  return {
    status: openCircuits > allProviders.length * 0.5
      ? "critical"
      : openCircuits > 0
      ? "degraded"
      : "healthy",
    activeProviders,
    totalProviders: allProviders.length,
    circuitBreakersOpen: openCircuits,
    lastEpoch: Date.now(),
  };
}
