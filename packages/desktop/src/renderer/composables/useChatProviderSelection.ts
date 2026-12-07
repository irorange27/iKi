import { computed, ref } from 'vue';

import type { ElectronApi } from '../../shared/electron_api';
import type {
  ModelCapabilitySnapshot,
  Provider,
  ProviderModelDescriptor,
} from '@iki/core/types/provider';
import { createLogger } from '../logger';
import {
  getProviderModelOptions,
  normalizeModelCapabilityLimits,
} from '@iki/core/utils/provider_models';
import { translate } from '../i18n';
import { getProviderDisplayName } from '../modules/providers/provider_display';

const providerSelectionLogger = createLogger({ module: 'chat_provider_selection' });

export const resolveProviderSelection = (params: {
  providers: Provider[];
  currentProvider: Provider | null;
  currentModel: string;
  preferredModel?: string | null;
  preferredProviderId?: string | null;
  preferredProviderType?: string | null;
  catalogModelsByProviderId?: Record<string, ProviderModelDescriptor[]>;
}): {
  availableProviders: Provider[];
  selectedProvider: Provider | null;
  selectedModel: string;
} => {
  const availableProviders = params.providers.filter(provider => provider?.enabled);
  if (availableProviders.length === 0) {
    return {
      availableProviders: [],
      selectedProvider: null,
      selectedModel: '',
    };
  }

  const preferredModel =
    typeof params.preferredModel === 'string' ? params.preferredModel.trim() : '';
  const preferredProviderId =
    typeof params.preferredProviderId === 'string' ? params.preferredProviderId.trim() : '';
  const preferredProviderType =
    typeof params.preferredProviderType === 'string' ? params.preferredProviderType.trim() : '';
  const currentModel = params.currentModel.trim();
  const previousProviderId = params.currentProvider?.id;
  const previousProvider =
    availableProviders.find(provider => provider.id === previousProviderId) || null;
  const preferredProvider =
    (preferredProviderId.length > 0
      ? availableProviders.find(provider => provider.id === preferredProviderId) || null
      : null) ||
    (preferredProviderType.length > 0
      ? availableProviders.find(provider => provider.type === preferredProviderType) || null
      : null);

  const getModelsForProvider = (provider: Provider | null): string[] => {
    if (!provider) return [];
    if (provider.models.length > 0) return provider.models;
    const fetched = params.catalogModelsByProviderId?.[provider.id];
    if (!Array.isArray(fetched) || fetched.length === 0) return [];
    return fetched.map(item => item.id).filter(id => typeof id === 'string' && id.trim().length > 0);
  };

  const previousProviderModels = getModelsForProvider(previousProvider);
  const findProviderForModel = (model: string): Provider | null => {
    if (!model) return null;
    return (
      availableProviders.find(provider => getModelsForProvider(provider).includes(model)) || null
    );
  };
  const selectedProvider =
    preferredProvider ||
    (preferredModel && previousProviderModels.includes(preferredModel) ? previousProvider : null) ||
    findProviderForModel(preferredModel) ||
    (previousProvider && previousProviderModels.length > 0 ? previousProvider : null) ||
    availableProviders.find(provider => getModelsForProvider(provider).length > 0) ||
    previousProvider ||
    availableProviders[0] ||
    null;
  const availableModels = getModelsForProvider(selectedProvider);
  const selectedModel =
    preferredModel ||
    (currentModel && (availableModels.length === 0 || availableModels.includes(currentModel))
      ? currentModel
      : '') ||
    availableModels[0] ||
    '';

  return {
    availableProviders,
    selectedProvider,
    selectedModel,
  };
};

export const useChatProviderSelection = (deps: {
  electronAPI: Pick<ElectronApi, 'chat' | 'providers'>;
}) => {
  const selectedProvider = ref<Provider | null>(null);
  const selectedModel = ref('');
  const availableProviders = ref<Provider[]>([]);
  const preferredProviderId = ref<string | null>(null);
  const preferredProviderType = ref<string | null>(null);
  const providerModelCatalog = ref<Record<string, ProviderModelDescriptor[]>>({});
  const providerModelLoads = new Map<string, Promise<void>>();

  const toCapabilitySnapshot = (
    descriptor: ProviderModelDescriptor | null | undefined
  ): ModelCapabilitySnapshot => {
    const limits = normalizeModelCapabilityLimits(descriptor);

    return {
      contextWindow: limits.contextWindow,
      maxInputTokens: limits.maxInputTokens,
      ...(limits.maxOutputTokens !== null ? { maxOutputTokens: limits.maxOutputTokens } : {}),
      ...(descriptor?.supportsVision != null ? { supportsVision: descriptor.supportsVision } : {}),
    };
  };

  const getStoredModelDescriptor = (
    provider: Provider | null,
    modelId: string
  ): ProviderModelDescriptor | null => {
    if (!provider) return null;
    const trimmedModelId = modelId.trim();
    if (!trimmedModelId) return null;

    const options = getProviderModelOptions(provider.modelOptions, trimmedModelId);
    if (!options) return null;

    return {
      id: trimmedModelId,
      displayName: options.displayName ?? trimmedModelId,
      contextWindow: options.contextWindow ?? null,
      maxInputTokens: options.maxInputTokens ?? options.contextWindow ?? null,
      maxOutputTokens: options.maxOutputTokens ?? null,
      ...(options.supportsToolCalls !== undefined
        ? { supportsToolCalls: options.supportsToolCalls ?? null }
        : {}),
      ...(options.supportsReasoning !== undefined
        ? { supportsReasoning: options.supportsReasoning ?? null }
        : {}),
      ...(options.supportsVision !== undefined ? { supportsVision: options.supportsVision ?? null } : {}),
      source: 'provider',
    };
  };

  const loadProviderModels = async (provider: Provider | null) => {
    if (!provider) return;

    const existingLoad = providerModelLoads.get(provider.id);
    if (existingLoad) {
      await existingLoad;
      return;
    }

    const loadPromise = (async () => {
      try {
        const descriptors = await deps.electronAPI.chat.getModels(provider.type, provider.id);
        const normalizedDescriptors = Array.isArray(descriptors) ? descriptors : [];
        providerModelCatalog.value = {
          ...providerModelCatalog.value,
          [provider.id]: normalizedDescriptors,
        };
        if (
          selectedProvider.value?.id === provider.id &&
          !selectedModel.value.trim() &&
          normalizedDescriptors.length > 0 &&
          typeof normalizedDescriptors[0]?.id === 'string'
        ) {
          selectedModel.value = normalizedDescriptors[0].id;
        }
      } catch (error) {
        providerSelectionLogger.event({
          level: 'warn',
          event: 'chat.models.load',
          outcome: 'failed',
          error,
          entity: {
            provider_id: provider.id,
            provider_type: provider.type,
          },
        });
      } finally {
        providerModelLoads.delete(provider.id);
      }
    })();

    providerModelLoads.set(provider.id, loadPromise);
    await loadPromise;
  };

  const applyResolvedSelection = (
    preferredModel?: string | null,
    nextPreferredProviderId?: string | null,
    nextPreferredProviderType?: string | null
  ) => {
    const resolved = resolveProviderSelection({
      providers: availableProviders.value,
      currentProvider: selectedProvider.value,
      currentModel: selectedModel.value,
      preferredModel,
      preferredProviderId: nextPreferredProviderId ?? preferredProviderId.value,
      preferredProviderType: nextPreferredProviderType ?? preferredProviderType.value,
      catalogModelsByProviderId: providerModelCatalog.value,
    });

    availableProviders.value = resolved.availableProviders;
    selectedProvider.value = resolved.selectedProvider;
    selectedModel.value = resolved.selectedModel;
  };

  const selectedModelDescriptor = computed<ProviderModelDescriptor | null>(() => {
    const provider = selectedProvider.value;
    const modelId = selectedModel.value.trim();
    if (!provider || !modelId) return null;

    const fetchedModels = providerModelCatalog.value[provider.id];
    const fetchedModel = Array.isArray(fetchedModels)
      ? fetchedModels.find(model => model.id === modelId) || null
      : null;

    return fetchedModel || getStoredModelDescriptor(provider, modelId);
  });

  const selectedModelCapability = computed<ModelCapabilitySnapshot | null>(() => {
    const provider = selectedProvider.value;
    const modelId = selectedModel.value.trim();
    if (!provider || !modelId) return null;
    return toCapabilitySnapshot(selectedModelDescriptor.value);
  });

  const loadAvailableProviders = async (
    preferredModel?: string | null,
    nextPreferredProviderId?: string | null,
    nextPreferredProviderType?: string | null
  ) => {
    try {
      const providers = await deps.electronAPI.providers.list();
      availableProviders.value = Array.isArray(providers)
        ? providers.filter(provider => provider?.enabled)
        : [];
      if (nextPreferredProviderId !== undefined) {
        preferredProviderId.value = nextPreferredProviderId;
      }
      if (nextPreferredProviderType !== undefined) {
        preferredProviderType.value = nextPreferredProviderType;
      }
      applyResolvedSelection(preferredModel, preferredProviderId.value, preferredProviderType.value);
      void loadProviderModels(selectedProvider.value);
    } catch (error) {
      providerSelectionLogger.event({
        level: 'error',
        event: 'chat.providers.load',
        outcome: 'failed',
        error,
      });
      availableProviders.value = [];
      selectedProvider.value = null;
      selectedModel.value = '';
      preferredProviderId.value = null;
      preferredProviderType.value = null;
      providerModelCatalog.value = {};
    }
  };

  const syncPreferredModel = (
    preferredModel?: string | null,
    nextPreferredProviderId?: string | null,
    nextPreferredProviderType?: string | null
  ) => {
    if (availableProviders.value.length === 0) return;
    if (nextPreferredProviderId !== undefined) {
      preferredProviderId.value = nextPreferredProviderId;
    }
    if (nextPreferredProviderType !== undefined) {
      preferredProviderType.value = nextPreferredProviderType;
    }
    applyResolvedSelection(preferredModel, preferredProviderId.value, preferredProviderType.value);
    void loadProviderModels(selectedProvider.value);
  };

  const selectProviderModel = (payload: { provider: Provider; model: string }) => {
    selectedProvider.value = payload.provider;
    selectedModel.value = payload.model;
    preferredProviderId.value = payload.provider.id;
    preferredProviderType.value = payload.provider.type;
    void loadProviderModels(payload.provider);
  };

  const ensureProviderReady = async (): Promise<
    | {
        ok: true;
        provider: Provider;
        model: string;
        modelCapability?: ModelCapabilitySnapshot | null;
      }
    | {
        ok: false;
        message: string;
      }
  > => {
    if (!selectedProvider.value) {
      return {
        ok: false,
        message: translate('chat.provider.configureFirst'),
      };
    }

    const selectedProviderName = getProviderDisplayName(selectedProvider.value);
    let configured = false;
    try {
      configured = await deps.electronAPI.chat.isProviderConfigured(
        selectedProvider.value.type,
        selectedProvider.value.id
      );
    } catch (error) {
      providerSelectionLogger.event({
        level: 'error',
        event: 'chat.provider.verify',
        outcome: 'failed',
        error,
        entity: {
          provider_type: selectedProvider.value.type,
          provider_id: selectedProvider.value.id,
        },
      });
      return {
        ok: false,
        message: translate('chat.provider.verifyFailed', { provider: selectedProviderName }),
      };
    }
    if (!configured) {
      return {
        ok: false,
        message: translate('chat.provider.configureApiKey', { provider: selectedProviderName }),
      };
    }

    if (!selectedModel.value.trim()) {
      return {
        ok: false,
        message: translate('chat.provider.modelRequired', { provider: selectedProviderName }),
      };
    }

    return {
      ok: true,
      provider: selectedProvider.value,
      model: selectedModel.value,
      modelCapability: selectedModelCapability.value,
    };
  };

  return {
    selectedProvider,
    selectedModel,
    selectedModelCapability,
    availableProviders,
    loadAvailableProviders,
    selectProviderModel,
    syncPreferredModel,
    ensureProviderReady,
  };
};
