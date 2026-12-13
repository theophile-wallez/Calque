import {
  AI_PROVIDER_PRESETS,
  type AiDraftBatchSummaryResult,
  type AiPolishPinResult,
  type AiProvider,
  type AiVerifyResult,
  type PinThread,
  type PrImpactSummary,
  type PrRef,
  type PrReviewGuide,
} from '../shared/types';
import {
  buildBatchSummaryPrompt,
  buildPolishPinPrompt,
  buildReviewGuidePrompt,
  extractJsonObject,
  parseBatchSummaryResponse,
  parsePolishPinResponse,
  parseReviewGuideResponse,
  type PolishPinInput,
  type StructuredPromptSpec,
} from './ai-prompts';

const DEFAULT_TIMEOUT_MS = 25_000;
const VERIFY_TIMEOUT_MS = 15_000;
const ANTHROPIC_API_VERSION = '2023-06-01';

export interface AiClientConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
}

export class AiApiError extends Error {
  readonly status?: number;
  readonly provider: AiProvider;

  constructor(message: string, provider: AiProvider, status?: number) {
    super(message);
    this.name = 'AiApiError';
    this.provider = provider;
    this.status = status;
  }
}

export function resolveAiModel(provider: AiProvider, model: string): string {
  const trimmed = model.trim();
  if (trimmed) return trimmed;
  const fallback = AI_PROVIDER_PRESETS[provider].defaultModel;
  if (!fallback) {
    throw new AiApiError('Model ID is required for custom AI providers.', provider);
  }
  return fallback;
}

export function resolveAiEndpointUrl(provider: AiProvider, baseUrl?: string): string {
  switch (provider) {
    case 'anthropic':
      return 'https://api.anthropic.com/v1/messages';
    case 'mistral':
      return 'https://api.mistral.ai/v1/chat/completions';
    case 'openai':
      return 'https://api.openai.com/v1/chat/completions';
    case 'custom': {
      const trimmed = (baseUrl ?? '').trim();
      if (!trimmed) {
        throw new AiApiError('Base URL is required when using a Custom AI provider.', provider);
      }
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new AiApiError('Custom AI base URL must be a valid HTTPS URL.', provider);
      }
      if (parsed.protocol !== 'https:') {
        throw new AiApiError('Custom AI base URL must use HTTPS.', provider);
      }
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      if (cleanPath.endsWith('/chat/completions')) {
        return `${parsed.origin}${cleanPath}${parsed.search}`;
      }
      return `${parsed.origin}${cleanPath}/chat/completions${parsed.search}`;
    }
  }
}

export function getAiOriginPattern(provider: AiProvider, baseUrl?: string): string {
  if (provider !== 'custom') {
    return AI_PROVIDER_PRESETS[provider].hostOriginPattern;
  }
  const endpoint = resolveAiEndpointUrl('custom', baseUrl);
  const parsed = new URL(endpoint);
  // Chrome MV3 match patterns forbid explicit port numbers; hostname covers all ports on that host.
  return `${parsed.protocol}//${parsed.hostname}/*`;
}

function isOpenAiReasoningModel(provider: AiProvider, model: string): boolean {
  if (provider !== 'openai') return false;
  return /^(?:o1|o3|o4|gpt-5)(?:$|[-.])/i.test(model.trim());
}

function supportsAnthropicEffort(model: string): boolean {
  const m = model.toLowerCase();
  // Claude 4.6+, 5.x, Fable, Mythos, and Opus 4.5 support output_config.effort.
  // Older models like Haiku 4.5 / Sonnet 4.5 / Claude 3.x return 400 if effort is sent.
  return (
    m.includes('claude-opus-5') ||
    m.includes('claude-sonnet-5') ||
    m.includes('claude-haiku-5') ||
    m.includes('claude-fable-') ||
    m.includes('claude-mythos-') ||
    m.includes('claude-opus-4-8') ||
    m.includes('claude-opus-4-7') ||
    m.includes('claude-opus-4-6') ||
    m.includes('claude-sonnet-4-6') ||
    m.includes('claude-opus-4-5')
  );
}

function extractApiErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const rec = payload as Record<string, unknown>;
  if (typeof rec.error === 'string' && rec.error.trim()) {
    return rec.error.trim();
  }
  if (rec.error && typeof rec.error === 'object') {
    const errObj = rec.error as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
  }
  if (typeof rec.message === 'string' && rec.message.trim()) {
    return rec.message.trim();
  }
  if (typeof rec.detail === 'string' && rec.detail.trim()) {
    return rec.detail.trim();
  }
  if (Array.isArray(rec.detail) && rec.detail.length > 0) {
    const parts = rec.detail
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const entry = item as { loc?: unknown; msg?: unknown; message?: unknown };
          const loc = Array.isArray(entry.loc) ? entry.loc.map(String).join('.') : '';
          const msg =
            typeof entry.msg === 'string'
              ? entry.msg.trim()
              : typeof entry.message === 'string'
                ? entry.message.trim()
                : '';
          if (loc && msg) return `${loc}: ${msg}`;
          return msg || loc;
        }
        return '';
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join('; ');
    }
  }
  return null;
}

function formatHttpError(
  provider: AiProvider,
  status: number,
  apiMessage: string | null,
  statusText: string
): AiApiError {
  const label = AI_PROVIDER_PRESETS[provider].label;
  if (status === 401 || status === 403) {
    return new AiApiError(
      apiMessage || `${label} rejected the API key (${status}). Check your key in Calque Settings.`,
      provider,
      status
    );
  }
  if (status === 404) {
    return new AiApiError(
      apiMessage || `${label} returned 404. Verify the model ID and endpoint URL in Settings.`,
      provider,
      status
    );
  }
  if (status === 429) {
    return new AiApiError(
      apiMessage || `${label} rate limit reached (429). Please wait a moment and try again.`,
      provider,
      status
    );
  }
  return new AiApiError(
    apiMessage || statusText || `${label} API request failed (${status}).`,
    provider,
    status
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  provider: AiProvider,
  fetchImpl?: typeof fetch
): Promise<Response> {
  const doFetch = fetchImpl ?? ((input, opts) => globalThis.fetch(input, opts));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await doFetch(url, { ...init, signal: controller.signal });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiApiError(
        `${AI_PROVIDER_PRESETS[provider].label} request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        provider
      );
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new AiApiError(
      `Network error reaching ${AI_PROVIDER_PRESETS[provider].label}: ${detail}`,
      provider
    );
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropicStructured(
  config: AiClientConfig,
  model: string,
  prompt: StructuredPromptSpec,
  timeoutMs: number,
  fetchImpl?: typeof fetch
): Promise<string> {
  const url = resolveAiEndpointUrl('anthropic');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': config.apiKey.trim(),
    'anthropic-version': ANTHROPIC_API_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };

  const makeBody = (includeOutputConfig: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      model,
      max_tokens: prompt.maxTokens,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    };
    if (includeOutputConfig) {
      body.output_config = {
        ...(supportsAnthropicEffort(model) ? { effort: 'low' } : {}),
        format: {
          type: 'json_schema',
          schema: prompt.schema,
        },
      };
    }
    return body;
  };

  let response = await fetchWithTimeout(
    url,
    { method: 'POST', headers, body: JSON.stringify(makeBody(true)) },
    timeoutMs,
    'anthropic',
    fetchImpl
  );

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  // Fallback for older user-specified Claude models that reject output_config or schema constraints.
  if (response.status === 400) {
    const errMsg = extractApiErrorMessage(payload) ?? '';
    if (/output_config|json_schema|schema|maxItems|effort|format/i.test(errMsg)) {
      response = await fetchWithTimeout(
        url,
        { method: 'POST', headers, body: JSON.stringify(makeBody(false)) },
        timeoutMs,
        'anthropic',
        fetchImpl
      );
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
    }
  }

  if (!response.ok) {
    throw formatHttpError(
      'anthropic',
      response.status,
      extractApiErrorMessage(payload),
      response.statusText
    );
  }

  const data = (payload ?? {}) as {
    stop_reason?: string;
    stop_details?: { explanation?: string } | null;
    content?: Array<{ type?: string; text?: string }>;
  };

  if (data.stop_reason === 'refusal') {
    const reason = data.stop_details?.explanation?.trim();
    throw new AiApiError(
      reason ? `Anthropic declined this request: ${reason}` : 'Anthropic declined this request.',
      'anthropic'
    );
  }

  const text = (data.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('\n')
    .trim();

  if (!text) {
    throw new AiApiError('Anthropic returned an empty response.', 'anthropic');
  }

  return text;
}

async function callOpenAiCompatibleStructured(
  config: AiClientConfig,
  model: string,
  prompt: StructuredPromptSpec,
  timeoutMs: number,
  fetchImpl?: typeof fetch
): Promise<string> {
  const url = resolveAiEndpointUrl(config.provider, config.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey.trim()}`,
  };

  const initialTokenParam: 'max_tokens' | 'max_completion_tokens' = isOpenAiReasoningModel(
    config.provider,
    model
  )
    ? 'max_completion_tokens'
    : 'max_tokens';

  const buildBody = (
    formatMode: 'json_schema' | 'json_object' | 'none',
    tokenParam: 'max_tokens' | 'max_completion_tokens'
  ): Record<string, unknown> => {
    const isReasoning = tokenParam === 'max_completion_tokens';
    const maxBudget = isReasoning ? Math.max(prompt.maxTokens, 1024) : prompt.maxTokens;
    const body: Record<string, unknown> = {
      model,
      [tokenParam]: maxBudget,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    };
    if (isReasoning && config.provider === 'openai') {
      body.reasoning_effort = 'low';
    }
    if (formatMode === 'json_schema') {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: prompt.schemaName,
          strict: true,
          schema: prompt.schema,
        },
      };
    } else if (formatMode === 'json_object') {
      body.response_format = { type: 'json_object' };
    }
    return body;
  };

  let formatMode: 'json_schema' | 'json_object' | 'none' =
    config.provider === 'custom' ? 'json_object' : 'json_schema';
  let tokenParam: 'max_tokens' | 'max_completion_tokens' = initialTokenParam;

  let response = await fetchWithTimeout(
    url,
    { method: 'POST', headers, body: JSON.stringify(buildBody(formatMode, tokenParam)) },
    timeoutMs,
    config.provider,
    fetchImpl
  );

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  // Graceful fallback if a provider/model rejects response_format or max_tokens.
  for (let attempt = 0; attempt < 2 && (response.status === 400 || response.status === 422); attempt += 1) {
    const errMsg = extractApiErrorMessage(payload) ?? '';
    let changed = false;
    if (
      tokenParam === 'max_tokens' &&
      /max_tokens|max_completion_tokens/i.test(errMsg)
    ) {
      tokenParam = 'max_completion_tokens';
      changed = true;
    }
    if (
      formatMode !== 'none' &&
      /response_format|json_schema|json_object|additionalProperties|strict|schema|maxItems/i.test(
        errMsg
      )
    ) {
      formatMode = 'none';
      changed = true;
    }
    if (!changed) break;

    response = await fetchWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(buildBody(formatMode, tokenParam)) },
      timeoutMs,
      config.provider,
      fetchImpl
    );
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    throw formatHttpError(
      config.provider,
      response.status,
      extractApiErrorMessage(payload),
      response.statusText
    );
  }

  const data = (payload ?? {}) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
        refusal?: string | null;
      };
    }>;
  };

  const firstMessage = data.choices?.[0]?.message;
  if (firstMessage?.refusal) {
    throw new AiApiError(
      `${AI_PROVIDER_PRESETS[config.provider].label} declined this request: ${firstMessage.refusal}`,
      config.provider
    );
  }

  const rawContent = firstMessage?.content;
  let text = '';
  if (typeof rawContent === 'string') {
    text = rawContent.trim();
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .filter((part) => typeof part?.text === 'string')
      .map((part) => part.text ?? '')
      .join('\n')
      .trim();
  }

  if (!text) {
    throw new AiApiError(
      `${AI_PROVIDER_PRESETS[config.provider].label} returned an empty response.`,
      config.provider
    );
  }

  return text;
}

async function runStructuredPrompt(
  config: AiClientConfig,
  prompt: StructuredPromptSpec,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl?: typeof fetch
): Promise<string> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new AiApiError(
      'AI API key is not configured. Add your key in Calque Settings → AI.',
      config.provider
    );
  }
  const model = resolveAiModel(config.provider, config.model);

  if (config.provider === 'anthropic') {
    return callAnthropicStructured(config, model, prompt, timeoutMs, fetchImpl);
  }
  return callOpenAiCompatibleStructured(config, model, prompt, timeoutMs, fetchImpl);
}

export async function verifyAiConfig(
  config: AiClientConfig,
  fetchImpl?: typeof fetch
): Promise<AiVerifyResult> {
  const model = resolveAiModel(config.provider, config.model);
  const start = Date.now();
  const prompt: StructuredPromptSpec = {
    schemaName: 'calque_ping',
    maxTokens: 64,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['ok'],
      properties: {
        ok: { type: 'boolean' },
      },
    },
    system: 'Return ONLY valid JSON: {"ok": true}.',
    user: 'Reply with {"ok": true}.',
  };

  const raw = await runStructuredPrompt(config, prompt, VERIFY_TIMEOUT_MS, fetchImpl);
  const parsed = extractJsonObject(raw);
  if (parsed.ok !== true) {
    throw new AiApiError('Provider responded, but did not return expected JSON.', config.provider);
  }

  return {
    model,
    latencyMs: Math.max(1, Date.now() - start),
  };
}

export async function polishPinWithAi(
  config: AiClientConfig,
  input: PolishPinInput,
  fetchImpl?: typeof fetch
): Promise<AiPolishPinResult> {
  if (!input.draftBody.trim()) {
    throw new AiApiError('Write a brief note before polishing with AI.', config.provider);
  }
  const prompt = buildPolishPinPrompt(input);
  const raw = await runStructuredPrompt(config, prompt, DEFAULT_TIMEOUT_MS, fetchImpl);
  return parsePolishPinResponse(raw, input.currentCategory);
}

export async function generateReviewGuideWithAi(
  config: AiClientConfig,
  pr: PrRef,
  impact: PrImpactSummary,
  fetchImpl?: typeof fetch
): Promise<PrReviewGuide> {
  if (!impact.files || impact.files.length === 0) {
    throw new AiApiError('No changed files available for this PR.', config.provider);
  }
  const prompt = buildReviewGuidePrompt(pr, impact);
  const raw = await runStructuredPrompt(config, prompt, DEFAULT_TIMEOUT_MS, fetchImpl);
  return parseReviewGuideResponse(raw, impact);
}

export async function draftBatchSummaryWithAi(
  config: AiClientConfig,
  pr: PrRef,
  pendingPins: PinThread[],
  fetchImpl?: typeof fetch
): Promise<AiDraftBatchSummaryResult> {
  if (!pendingPins || pendingPins.length === 0) {
    throw new AiApiError('No pending pins to summarize.', config.provider);
  }
  const prompt = buildBatchSummaryPrompt(pr, pendingPins);
  const raw = await runStructuredPrompt(config, prompt, DEFAULT_TIMEOUT_MS, fetchImpl);
  return parseBatchSummaryResponse(raw);
}
