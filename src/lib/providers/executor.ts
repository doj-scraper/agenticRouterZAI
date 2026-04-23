// ============================================================
// AGENTIC OS GRID — Provider Executor
// Unified interface to execute inference on any LLM provider.
// ============================================================

import type { ProviderConfig, InferenceResponse, RouterRequest } from "@/lib/types";

/**
 * Execute inference on a provider.
 * This is the unified entry point — all providers use the same interface.
 */
export async function executeProvider(
  provider: ProviderConfig,
  model: { id: string; name: string },
  request: RouterRequest,
  traceId: string
): Promise<InferenceResponse> {
  const startTime = Date.now();

  const apiKey = process.env[provider.apiKeyEnvVar];

  if (!apiKey && provider.id !== "aws") {
    throw new Error(`Missing API key for provider: ${provider.id} (${provider.apiKeyEnvVar})`);
  }

  try {
    const messages = buildMessages(request);

    let response: { content: string; tokensIn: number; tokensOut: number };

    switch (provider.id) {
      case "groq":
        response = await callGroq(provider, model, messages, request, apiKey!);
        break;
      case "openai":
        response = await callOpenAI(provider, model, messages, request, apiKey!);
        break;
      case "aws":
        response = await callAWSBedrock(provider, model, messages, request);
        break;
      case "nvidia":
        response = await callNVIDIA(provider, model, messages, request, apiKey!);
        break;
      default:
        throw new Error(`Unknown provider: ${provider.id}`);
    }

    const latencyMs = Date.now() - startTime;
    const cost =
      response.tokensIn * provider.costPerTokenIn +
      response.tokensOut * provider.costPerTokenOut;

    return {
      traceId,
      provider: provider.id,
      model: model.id,
      content: response.content,
      tokensIn: response.tokensIn,
      tokensOut: response.tokensOut,
      latencyMs,
      cost,
      status: "success",
      timestamp: Date.now(),
    };
  } catch (error: any) {
    return {
      traceId,
      provider: provider.id,
      model: model.id,
      content: error?.message || "Unknown error",
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: Date.now() - startTime,
      cost: 0,
      status: "failed",
      timestamp: Date.now(),
    };
  }
}

function buildMessages(request: RouterRequest) {
  const messages: Array<{ role: string; content: string }> = [];

  if (request.systemPrompt) {
    messages.push({ role: "system", content: request.systemPrompt });
  }

  messages.push({ role: "user", content: request.task });

  return messages;
}

// --- Groq (OpenAI-compatible API) ---
async function callGroq(
  provider: ProviderConfig,
  model: { id: string },
  messages: Array<{ role: string; content: string }>,
  request: RouterRequest,
  apiKey: string
) {
  const res = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model.id,
      messages,
      temperature: request.temperature ?? 0.7,
      max_tokens: request.maxTokens ?? 4096,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Groq API error: ${res.status} — ${err}`);
  }

  const data = await res.json();
  return {
    content: data.choices[0]?.message?.content || "",
    tokensIn: data.usage?.prompt_tokens || 0,
    tokensOut: data.usage?.completion_tokens || 0,
  };
}

// --- OpenAI ---
async function callOpenAI(
  provider: ProviderConfig,
  model: { id: string },
  messages: Array<{ role: string; content: string }>,
  request: RouterRequest,
  apiKey: string
) {
  const res = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model.id,
      messages,
      temperature: request.temperature ?? 0.7,
      max_tokens: request.maxTokens ?? 4096,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenAI API error: ${res.status} — ${err}`);
  }

  const data = await res.json();
  return {
    content: data.choices[0]?.message?.content || "",
    tokensIn: data.usage?.prompt_tokens || 0,
    tokensOut: data.usage?.completion_tokens || 0,
  };
}

// --- AWS Bedrock (Claude models) ---
async function callAWSBedrock(
  provider: ProviderConfig,
  model: { id: string },
  messages: Array<{ role: string; content: string }>,
  request: RouterRequest
) {
  // Bedrock uses the converse API format
  const bedrockMessages = messages.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: [{ text: m.content }],
  }));

  const accessKey = process.env.AWS_BEDROCK_ACCESS_KEY;
  const secretKey = process.env.AWS_BEDROCK_SECRET_KEY;
  const region = process.env.AWS_BEDROCK_REGION || "us-east-1";

  if (!accessKey || !secretKey) {
    throw new Error("Missing AWS_BEDROCK_ACCESS_KEY or AWS_BEDROCK_SECRET_KEY");
  }

  // For simplicity, use the Bedrock runtime API directly
  const res = await fetch(
    `https://bedrock-runtime.${region}.amazonaws.com/model/${model.id}/converse`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-amz-content-sha256": "UNSIGNED-PAYLOAD",
      },
      body: JSON.stringify({
        messages: bedrockMessages,
        inferenceConfig: {
          temperature: request.temperature ?? 0.7,
          maxTokens: request.maxTokens ?? 4096,
        },
      }),
    }
  );

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`AWS Bedrock error: ${res.status} — ${err}`);
  }

  const data = await res.json();
  const outputContent = data.output?.message?.content?.[0]?.text || "";
  const usage = data.usage || {};

  return {
    content: outputContent,
    tokensIn: usage.inputTokens || 0,
    tokensOut: usage.outputTokens || 0,
  };
}

// --- NVIDIA NIM (OpenAI-compatible) ---
async function callNVIDIA(
  provider: ProviderConfig,
  model: { id: string },
  messages: Array<{ role: string; content: string }>,
  request: RouterRequest,
  apiKey: string
) {
  const res = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model.id,
      messages,
      temperature: request.temperature ?? 0.7,
      max_tokens: request.maxTokens ?? 4096,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`NVIDIA API error: ${res.status} — ${err}`);
  }

  const data = await res.json();
  return {
    content: data.choices[0]?.message?.content || "",
    tokensIn: data.usage?.prompt_tokens || 0,
    tokensOut: data.usage?.completion_tokens || 0,
  };
}
