
import type { JSONValue, SharedV3ProviderOptions } from '@iki/llm/provider/llm/wire_types';
import type { ModelMessage } from '@iki/llm/message/model_history';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getProviders } from '@iki/store/providers';
import { createLogger } from '@iki/core/logger';
import { getPersonaPrompt } from '@iki/system-prompt/persona';
import { fetchWithTimeout } from '@iki/llm/network/http';
import {
  getProviderModelOptions,
  listModelsDevProviderModels,
  lookupModelsDevModelCapability,
  mergeModelCapability,
  type ModelCapability,
  type ModelsDevCatalog,
} from '@iki/core/utils/provider_models';
import type {
  ProviderModelOptions,
  ProviderModelOptionsMap,
} from '@iki/core/types/provider';
import type { TokenUsageMetrics } from '@iki/core/types/chat_usage';
import { getErrorMessage } from '@iki/core/utils/errors';
import {
  assembleAuxRequestSystemPrompt,
  assembleRequestSystemPrompt,
} from '@iki/llm/message/system_prompt';
import {
  buildPiModel,
  callPiChat,
  projectHistoryToPiContext,
  shouldUseCacheRetention,
  projectUsageToIki,
  type PiApiKind,
} from './pi_adapter';
import {
  getPiBuiltinProvider,
  lookupPiBuiltinModel,
  normalizePiProviderId,
} from './pi_catalog';

const factoryLogger = createLogger({ module: 'llm_factory' });
const MODELS_DEV_CACHE_TTL_MS = 3600000;
const DEFAULT_MODELS_DEV_TIMEOUT_MS = 1200;
const MODELS_DEV_FAILURE_COOLDOWN_MS = 300000;

const DEFAULT_PI_CONTEXT_WINDOW = 128000;

export type LlmRuntimeNetworkOptions = {
  modelsDevTimeoutMs?: number;
  modelDiscoveryTimeoutMs?: number;
  defaultContextWindowTokens?: number;
};

let runtimeNetworkOptionsReader: (() => LlmRuntimeNetworkOptions | null) | null = null;

export const setLlmRuntimeNetworkOptionsReader = (
  reader: () => LlmRuntimeNetworkOptions | null
): void => {
  runtimeNetworkOptionsReader = reader;
};

export const getLlmRuntimeNetworkOptions = (): LlmRuntimeNetworkOptions =>
  runtimeNetworkOptionsReader?.() ?? {};

export const resolvePiModelCapability = (params: {
  providerType: string;
  modelId: string;
  providerId?: string | null;
}): {
  input?: string[];
  contextWindow?: number | null;
  maxTokens?: number | null;
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
} | null => {
  const trimmedModelId = params.modelId.trim();
  if (!trimmedModelId) return null;

  try {
    const modelOptions = getStoredProviderModelOptions(
      params.providerType,
      trimmedModelId,
      params.providerId
    );
    const catalog = getModelsDevCatalogSnapshot();
    const catalogCapability = catalog
      ? lookupModelsDevModelCapability(catalog, params.providerType, trimmedModelId)
      : null;
    const capability = mergeModelCapability(
      catalogCapability,
      params.providerType,
      trimmedModelId,
      modelOptions
    );
    const storedInputLimit = capability?.maxInputTokens;
    const catalogWindow = capability?.contextWindow;
    const piModel = lookupPiBuiltinModel(params.providerType, trimmedModelId);

    const contextWindow =
      typeof storedInputLimit === 'number' && typeof catalogWindow === 'number'
        ? Math.min(storedInputLimit, catalogWindow)
        : (catalogWindow ?? storedInputLimit ?? piModel?.contextWindow ?? null);
    const maxTokens = capability?.maxOutputTokens ?? piModel?.maxTokens ?? null;
    const input = capability?.modalities ?? piModel?.input;
    const cost = capability?.costPerMillionTokens ?? piModel?.cost;

    if (contextWindow === null && maxTokens === null && !input && !cost) return null;

    return {
      ...(input ? { input } : {}),
      contextWindow,
      maxTokens,
      ...(cost ? { cost } : {}),
    };
  } catch {

    return null;
  }
};

let cachedModelsDevCatalog: ModelsDevCatalog | null = null;
let cachedModelsDevFetchedAt = 0;
let cachedModelsDevUnavailableUntil = 0;
let modelsDevRefreshInFlight: Promise<ModelsDevCatalog | null> | null = null;

export interface ProviderConfig {
  id: string;
  type: string;
  apiKey: string;
  baseURL: string;
  models: string[];
  modelOptions: ProviderModelOptionsMap;
  isResponseApi: boolean;
}

export interface ChatGenerationResult {
  text: string;
  usage: TokenUsageMetrics;
}

const readBootstrapAuthConfig = (providerType: string): ProviderConfig | null => {
  try {
    const filePath = path.join(os.homedir(), '.iki', 'agent', 'auth.json');
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const entry = raw?.[providerType];
    if (!entry || entry.type !== 'apiKey' || !entry.key) return null;

    return {
      id: `_bootstrap_${providerType}`,
      type: providerType,
      apiKey: entry.key,
      baseURL: '',
      models: [],
      modelOptions: {},
      isResponseApi: false,
    };
  } catch {
    return null;
  }
};

export const getProviderConfig = (providerType: string, providerId?: string | null): ProviderConfig => {
  let providers: ReturnType<typeof getProviders> = [];
  try {
    providers = getProviders();
  } catch {
    // Intentionally ignored: the caller cannot act on it.
  }
  const normalizedProviderId =
    typeof providerId === 'string' && providerId.trim().length > 0 ? providerId.trim() : '';
  const provider = normalizedProviderId
    ? providers.find(p => p.id === normalizedProviderId && p.enabled)
    : providers.find(p => p.type === providerType && p.enabled);

  if (!provider) {
    if (normalizedProviderId) {
      throw new Error(`Provider ${normalizedProviderId} is not configured or not enabled`);
    }

    const bootstrap = readBootstrapAuthConfig(providerType);
    if (bootstrap) return bootstrap;
    throw new Error(`Provider ${providerType} not configured or not enabled`);
  }

  if (providerType && provider.type !== providerType) {
    throw new Error(
      `Provider ${provider.id} is type "${provider.type}", not the requested "${providerType}".`
    );
  }

  const models = provider.models;
  const builtin = getPiBuiltinProvider(provider.type);
  const resolvedBaseUrl = provider.baseUrl?.trim() || builtin?.defaultBaseUrl || '';

  return {
    id: provider.id,
    type: provider.type,
    apiKey: provider.apiKey,
    baseURL: resolvedBaseUrl,
    models,
    modelOptions: provider.modelOptions,
    isResponseApi: provider.isResponseApi === true,
  };
};

const getStoredProviderModelOptions = (
  providerType: string,
  modelId: string,
  providerId?: string | null
) => {
  try {
    const config = getProviderConfig(providerType, providerId);
    return getProviderModelOptions(config.modelOptions, modelId);
  } catch {
    return null;
  }
};

const getStoredProviderModelContext = (
  providerType: string,
  modelId: string,
  providerId?: string | null
): { config: ProviderConfig; modelOptions: ProviderModelOptions | null } | null => {
  try {
    const config = getProviderConfig(providerType, providerId);
    return {
      config,
      modelOptions: getProviderModelOptions(config.modelOptions, modelId),
    };
  } catch {
    return null;
  }
};

const normalizeOptionalLowercaseString = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

const shouldOmitTemperatureForModelCall = (params: {
  providerType: string;
  modelId: string;
  providerId?: string | null;
  temperature?: number;
  reasoningEffort?: string;
}): boolean => {
  if (typeof params.temperature !== 'number') return false;

  const storedContext = getStoredProviderModelContext(
    params.providerType,
    params.modelId,
    params.providerId
  );
  const usesOpenAISdkCompatibilityRules =
    params.providerType === 'openai' || storedContext?.config.isResponseApi === true;

  if (!usesOpenAISdkCompatibilityRules) {
    return false;
  }

  const providerOptions = storedContext?.modelOptions?.providerOptions;
  const reasoningEffort =
    normalizeOptionalLowercaseString(params.reasoningEffort) ??
    normalizeOptionalLowercaseString(providerOptions?.reasoningEffort);
  if (reasoningEffort === 'none') {
    return false;
  }

  return (
    providerOptions?.forceReasoning === true ||
    storedContext?.modelOptions?.supportsReasoning === true ||
    reasoningEffort !== null
  );
};

const getProviderOptionsKey = (providerType: string): string =>
  providerType === 'openai-compatible' ? 'openaiCompatible' : providerType;

const mergeReasoningEffortOverride = (
  providerType: string,
  callSettings: { providerOptions?: SharedV3ProviderOptions },
  reasoningEffort: string
): { providerOptions?: SharedV3ProviderOptions } => {
  const providerOptions = { ...(callSettings.providerOptions ?? {}) };
  const providerOptionsKey = getProviderOptionsKey(providerType);
  const perProvider = {
    ...((providerOptions[providerOptionsKey] as Record<string, JSONValue> | undefined) ?? {}),
    reasoningEffort,
  };
  return {
    providerOptions: {
      ...providerOptions,
      [providerOptionsKey]: perProvider,
    },
  };
};

export const getModelCallSettings = (
  providerType: string,
  modelId: string,
  providerId?: string | null
): { providerOptions?: SharedV3ProviderOptions } => {
  const modelOptions = getStoredProviderModelOptions(providerType, modelId, providerId);
  const providerOptions = modelOptions?.providerOptions;

  const merged: Record<string, JSONValue> = { ...(providerOptions ?? {}) };

  if (modelOptions?.supportsReasoning != null && !merged.thinking) {
    merged.thinking = { type: modelOptions.supportsReasoning ? 'enabled' : 'disabled' };
  }

  if (Object.keys(merged).length === 0) {
    return {};
  }

  return {
    providerOptions: {
      [getProviderOptionsKey(providerType)]: merged,
    },
  };
};

export const getModelGenerationSettings = (params: {
  providerType: string;
  modelId: string;
  providerId?: string | null;
  temperature?: number;

  reasoningEffort?: string;
}): { providerOptions?: SharedV3ProviderOptions; temperature?: number } => {
  const storedCallSettings = getModelCallSettings(params.providerType, params.modelId, params.providerId);
  const reasoningEffort = normalizeOptionalLowercaseString(params.reasoningEffort);
  const callSettings = reasoningEffort
    ? mergeReasoningEffortOverride(params.providerType, storedCallSettings, reasoningEffort)
    : storedCallSettings;

  if (shouldOmitTemperatureForModelCall(params)) {
    return callSettings;
  }

  return typeof params.temperature === 'number'
    ? {
        ...callSettings,
        temperature: params.temperature,
      }
    : callSettings;
};

export const resolvePersonaPrompt = (providerType: string, providerId?: string | null) => {
  getProviderConfig(providerType, providerId);
  const personaPrompt = getPersonaPrompt();
  return personaPrompt;
};

const SUPPORTED_PI_APIS = new Set<string>([
  'openai-completions',
  'openai-responses',
  'openai-codex-responses',
  'azure-openai-responses',
  'anthropic-messages',
  'google-generative-ai',
  'google-vertex',
  'bedrock-converse-stream',
  'mistral-conversations',
  'pi-messages',
]);

const APIS_WITHOUT_REQUIRED_BASE_URL = new Set<PiApiKind>([
  'google-vertex',
  'bedrock-converse-stream',
  'azure-openai-responses',
]);

export const resolveProviderApi = (
  providerType: string,
  config: Pick<ProviderConfig, 'isResponseApi'>,
  modelId?: string
): PiApiKind => {
  if (config.isResponseApi) return 'openai-responses';
  if (modelId) {
    const modelEntry = lookupPiBuiltinModel(providerType, modelId);
    if (modelEntry && SUPPORTED_PI_APIS.has(modelEntry.api)) {
      return modelEntry.api as PiApiKind;
    }
  }
  const builtin = getPiBuiltinProvider(providerType);
  if (builtin && SUPPORTED_PI_APIS.has(builtin.defaultApi)) {
    return builtin.defaultApi as PiApiKind;
  }
  const normalized = normalizePiProviderId(providerType);
  if (normalized === 'anthropic-compatible') return 'anthropic-messages';
  return 'openai-completions';
};

const supportsPiGeneration = (
  providerType: string,
  config: ProviderConfig,
  modelId?: string
): boolean => {
  if (typeof config.baseURL === 'string' && config.baseURL.trim().length > 0) return true;
  const api = resolveProviderApi(providerType, config, modelId);
  return APIS_WITHOUT_REQUIRED_BASE_URL.has(api);
};

export type PiTurnSupplyDecision =
  | { admitted: true; reason?: never; cause?: never }
  | { admitted: false; reason: string; cause: 'config' | 'domain' };

export const resolvePiTurnSupply = (params: {
  providerType: string;
  providerId?: string;
  modelId: string;
  history: ModelMessage[];
}): PiTurnSupplyDecision => {
  let config: ProviderConfig;
  try {
    config = getProviderConfig(params.providerType, params.providerId);
  } catch (error) {
    return {
      admitted: false,
      cause: 'config',
      reason: `provider "${params.providerType}" is not configured: ${getErrorMessage(error)}`,
    };
  }
  if (!supportsPiGeneration(params.providerType, config, params.modelId)) {
    return {
      admitted: false,
      cause: 'config',
      reason: `provider "${params.providerType}" has no base URL, so no model endpoint can be addressed`,
    };
  }
  try {
    projectHistoryToPiContext(params.history, params.modelId, params.providerType);
    return { admitted: true };
  } catch (error) {
    return {
      admitted: false,
      cause: 'domain',
      reason: getErrorMessage(error),
    };
  }
};

const generateViaPi = async (
  options: {
    providerType: string;
    providerId?: string;
    modelId: string;
    messages: ModelMessage[];
    extraSystemPrompt?: string;

    auxSystemInstruction?: string;
    temperature?: number;
    maxOutputTokens?: number;
    threadId?: string;
    abortSignal?: AbortSignal;
  },
  config: ProviderConfig
): Promise<ChatGenerationResult> => {
  const capability = resolvePiModelCapability({
    providerType: options.providerType,
    ...(options.providerId ? { providerId: options.providerId } : {}),
    modelId: options.modelId,
  });
  const piBuiltinModel = lookupPiBuiltinModel(options.providerType, options.modelId);
  const model = buildPiModel({
    id: options.modelId,
    providerType: config.type,
    baseUrl: config.baseURL || piBuiltinModel?.baseUrl || '',
    api: resolveProviderApi(options.providerType, config, options.modelId),

    contextWindow:
      capability?.contextWindow ??
      getLlmRuntimeNetworkOptions().defaultContextWindowTokens ??
      DEFAULT_PI_CONTEXT_WINDOW,
    maxTokens: options.maxOutputTokens ?? capability?.maxTokens ?? 4096,
    ...(capability?.input ? { input: capability.input } : {}),
    ...(capability?.cost ? { cost: capability.cost } : {}),
    ...(piBuiltinModel?.headers ? { headers: piBuiltinModel.headers } : {}),
  });
  const personaPrompt = resolvePersonaPrompt(options.providerType, options.providerId);
  const { systemPrompt: transcriptSystem, messages } = projectHistoryToPiContext(
    options.messages,
    options.modelId,
    options.providerType
  );

  const systemPrompt =
    typeof options.auxSystemInstruction === 'string'
      ? assembleAuxRequestSystemPrompt({ instruction: options.auxSystemInstruction })
      : assembleRequestSystemPrompt([
          { slot: 'persona', text: personaPrompt },
          ...(typeof options.extraSystemPrompt === 'string'
            ? [{ slot: 'extraPrompt' as const, text: options.extraSystemPrompt }]
            : []),
          { slot: 'transcriptSystem', text: transcriptSystem },
        ]);

  try {
    const settle = await (async () => {
          const eventStream = callPiChat(
            model,
            { systemPrompt, messages },
            {
              apiKey: config.apiKey,
              signal: options.abortSignal,
              ...(typeof options.maxOutputTokens === 'number'
                ? { maxTokens: options.maxOutputTokens }
                : {}),
              ...(typeof options.temperature === 'number'
                ? { temperature: options.temperature }
                : {}),
              ...(options.threadId ? { sessionId: options.threadId } : {}),
              // Pass cache hint if the model charges for prompt-cache writes.
              ...(shouldUseCacheRetention(model) ? { cacheRetention: 'short' } : {}),
            }
          );
          const resultPromise = eventStream.result();
          for await (const _event of eventStream) {
            void _event;
          }
          const final = await resultPromise;

          const settledText = final.content
            .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
            .map(block => block.text)
            .join('');

          if (final.stopReason === 'aborted' || final.stopReason === 'error') {
            const failure =
              final.stopReason === 'aborted'
                ? new DOMException(final.errorMessage || 'Generation aborted', 'AbortError')
                : new Error(final.errorMessage || 'Provider returned an error stop reason');
            throw failure;
          }

          const mapped = projectUsageToIki(final.usage, final.usage.cost.total);
          return { final, text: settledText, usage: mapped };
    })();
    const { final, text, usage } = settle;
    if (!text) {
      factoryLogger.event({
        level: 'warn',
        event: 'llm.generate.empty',
        outcome: 'degraded',
        message: `Generation produced no text for provider "${options.providerType}" model "${options.modelId}".`,
        data: { providerType: options.providerType, modelId: options.modelId, supply: 'pi' },
      });
    }
    return {
      text,
      usage: {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        reasoningTokens: usage.reasoningTokens,

        estimatedCostUsd: final.usage.cost.total,
      },
    };
  } catch (error) {
    factoryLogger.event({
      level: 'error',
      event: 'llm.generate.failed',
      outcome: 'failed',
      message: `Generation failed for provider "${options.providerType}" model "${options.modelId}".`,
      error,
      data: { providerType: options.providerType, modelId: options.modelId, supply: 'pi' },
    });
    throw error;
  }
};

export const generateChatWithModelMessages = async (options: {
  providerType: string;
  providerId?: string;
  modelId: string;
  messages: ModelMessage[];
  extraSystemPrompt?: string;

  auxSystemInstruction?: string;
  temperature?: number;

  providerOptions?: SharedV3ProviderOptions;
  maxOutputTokens?: number;

  threadId?: string;

  abortSignal?: AbortSignal;
}): Promise<ChatGenerationResult> => {
  const config = getProviderConfig(options.providerType, options.providerId);
  if (!supportsPiGeneration(options.providerType, config, options.modelId)) {

    throw new Error(
      `Provider "${options.providerType}" cannot be served: it has no base URL, so no model endpoint can be addressed.`
    );
  }

  projectHistoryToPiContext(options.messages, options.modelId, options.providerType);
  return generateViaPi(options, config);
};

export const fetchModelsFromDev = async (providerType: string) => {
  try {
    const data = await refreshModelsDevCatalog();
    return data ? listModelsDevProviderModels(data, providerType) : [];
  } catch {
    return [];
  }
};

const hasFreshModelsDevCatalog = (now = Date.now()) =>
  Boolean(cachedModelsDevCatalog && now - cachedModelsDevFetchedAt < MODELS_DEV_CACHE_TTL_MS);

const startModelsDevCatalogRefresh = (): Promise<ModelsDevCatalog | null> => {
  const now = Date.now();
  if (hasFreshModelsDevCatalog(now)) {
    return Promise.resolve(cachedModelsDevCatalog);
  }

  if (modelsDevRefreshInFlight) {
    return modelsDevRefreshInFlight;
  }

  if (cachedModelsDevUnavailableUntil > now) {
    return Promise.resolve(cachedModelsDevCatalog);
  }

  const modelsDevTimeoutMs =
    getLlmRuntimeNetworkOptions().modelsDevTimeoutMs ?? DEFAULT_MODELS_DEV_TIMEOUT_MS;
  if (modelsDevTimeoutMs <= 0) {
    return Promise.resolve(cachedModelsDevCatalog);
  }

  const refreshPromise: Promise<ModelsDevCatalog | null> = (async () => {
    try {
      const response = await fetchWithTimeout(
        'https://models.dev/api.json',
        {
          method: 'GET',
          headers: {
            accept: 'application/json',
          },
        },
        { timeoutMs: modelsDevTimeoutMs, retries: 0 }
      );
      if (!response.ok) {
        throw new Error(`Fetch failed: ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as ModelsDevCatalog;
      cachedModelsDevCatalog = data;
      cachedModelsDevFetchedAt = Date.now();
      cachedModelsDevUnavailableUntil = 0;
      return data;
    } catch (error) {
      cachedModelsDevUnavailableUntil = Date.now() + MODELS_DEV_FAILURE_COOLDOWN_MS;
      factoryLogger.warn(
        `Failed to fetch models.dev catalog; disabling remote capability lookups for ${Math.trunc(MODELS_DEV_FAILURE_COOLDOWN_MS / 1000)}s`,
        error
      );
      if (cachedModelsDevCatalog) {
        return cachedModelsDevCatalog;
      }
      return null;
    } finally {
      if (modelsDevRefreshInFlight === refreshPromise) {
        modelsDevRefreshInFlight = null;
      }
    }
  })();

  modelsDevRefreshInFlight = refreshPromise;
  return refreshPromise;
};

export const refreshModelsDevCatalog = async (): Promise<ModelsDevCatalog | null> =>
  startModelsDevCatalogRefresh();

const scheduleModelsDevCatalogRefresh = () => {
  void startModelsDevCatalogRefresh();
};

const getModelsDevCatalogSnapshot = (): ModelsDevCatalog | null => {
  if (hasFreshModelsDevCatalog()) {
    return cachedModelsDevCatalog;
  }

  scheduleModelsDevCatalogRefresh();
  return cachedModelsDevCatalog;
};

export const fetchModelCapabilityFromDev = async (
  providerType: string,
  modelId: string
): Promise<ModelCapability | null> => {
  const trimmedModelId = modelId.trim();
  if (!trimmedModelId) return null;

  const catalog = getModelsDevCatalogSnapshot();
  return catalog ? lookupModelsDevModelCapability(catalog, providerType, trimmedModelId) : null;
};

export const resolveModelCapability = async (
  providerType: string,
  modelId: string,
  providerId?: string | null
): Promise<ModelCapability | null> => {
  const trimmedModelId = modelId.trim();
  if (!trimmedModelId) return null;

  const modelOptions = getStoredProviderModelOptions(providerType, trimmedModelId, providerId);
  const baseCapability = await fetchModelCapabilityFromDev(providerType, trimmedModelId);

  return mergeModelCapability(baseCapability, providerType, trimmedModelId, modelOptions);
};

export const resetModelsDevCatalogCacheForTests = () => {
  cachedModelsDevCatalog = null;
  cachedModelsDevFetchedAt = 0;
  cachedModelsDevUnavailableUntil = 0;
  modelsDevRefreshInFlight = null;
};
