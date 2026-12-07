<template>
  <div class="provider-models-panel" :class="{ 'provider-models-panel-open': props.open }">
    <button
      type="button"
      class="provider-models-toggle"
      :title="t('settings.providers.modelsSummaryTitle')"
      @click="$emit('toggle-open')"
    >
      <div class="provider-models-toggle-main">
        <span class="provider-models-title">{{ t('settings.providers.models') }}</span>
        <span class="provider-models-subtitle">
          {{ t('settings.providers.modelsSubtitle') }}
        </span>
      </div>
      <div class="provider-models-toggle-meta">
        <span class="provider-models-summary">
          {{ t('settings.providers.modelsSelected', { count: props.selectedModels.length }) }}
        </span>
        <ChevronDown :size="16" :class="{ 'models-toggle-open': props.open }" />
      </div>
    </button>

    <div v-if="props.open" class="provider-models-body">
      <div class="provider-models-toolbar">
        <button
          type="button"
          class="fetch-models-btn secondary-btn"
          :title="t('settings.providers.fetchModelsTitle')"
          :disabled="props.isFetchingModels"
          @click="$emit('fetch-models')"
        >
          <RefreshCw :size="14" :class="{ 'animate-spin': props.isFetchingModels }" />
          {{
            props.isFetchingModels
              ? t('settings.providers.fetchingModels')
              : t('settings.providers.fetchModels')
          }}
        </button>
      </div>

      <div class="provider-models-manual">
        <input
          v-model="pendingModelId"
          class="provider-models-inline-input"
          :placeholder="t('settings.providers.modelAddIdPlaceholder')"
          :title="t('settings.providers.modelAddTitle')"
          :aria-label="t('a11y.modelIdInput')"
          @keydown.enter.prevent="submitManualModel"
        />
        <input
          v-model="pendingDisplayName"
          class="provider-models-inline-input"
          :placeholder="t('settings.providers.modelAddDisplayNamePlaceholder')"
          :title="t('settings.providers.modelOptions.tooltip')"
          :aria-label="t('a11y.modelDisplayNameInput')"
          @keydown.enter.prevent="submitManualModel"
        />
        <button
          type="button"
          class="manual-add-btn secondary-btn"
          :title="t('settings.providers.modelAddTitle')"
          :disabled="pendingModelId.trim().length === 0"
          @click="submitManualModel"
        >
          <Plus :size="14" />
          {{ t('settings.providers.modelAdd') }}
        </button>
      </div>

      <label class="provider-models-search">
        <Search :size="16" class="provider-models-search-icon" />
        <input
          v-model="searchQuery"
          class="provider-models-search-input"
          :placeholder="t('settings.providers.modelSearchPlaceholder')"
          :aria-label="t('a11y.searchModels')"
        />
      </label>

      <div class="provider-models-list-summary" :title="t('settings.providers.modelsSummaryTitle')">
        {{ t('settings.providers.selectionCount', { selected: props.selectedModels.length, total: allModels.length }) }}
      </div>

      <div class="provider-models-list-shell">
        <div v-if="filteredModelRows.length > 0" class="provider-models-list">
          <template v-for="model in filteredModelRows" :key="model.id">
            <div
              class="provider-model-row"
              :class="{
                'provider-model-row-enabled': model.enabled,
                'provider-model-row-configured': model.hasOptions,
              }"
              :title="model.rowTooltip"
            >
              <div class="provider-model-row-copy">
                <span class="provider-model-row-title">{{ model.label }}</span>
                <span v-if="model.secondary" class="provider-model-row-secondary">
                  {{ model.secondary }}
                </span>
              </div>

              <div class="provider-model-row-actions">
                <button
                  type="button"
                  class="model-options-btn"
                  :class="{
                    'model-options-btn-configured': model.hasOptions,
                    'model-options-btn-active': props.activeOptionsModelId === model.id,
                  }"
                  :title="model.optionsTooltip"
                  :aria-label="model.optionsAriaLabel"
                  :aria-expanded="props.activeOptionsModelId === model.id"
                  @click="$emit('edit-model-options', model.id)"
                >
                  <SlidersHorizontal :size="15" />
                </button>

                <label class="model-toggle" :title="model.toggleTooltip">
                  <input
                    type="checkbox"
                    :checked="model.enabled"
                    :aria-label="t('a11y.modelEnabled', { model: model.label })"
                    @change="$emit('toggle-model', model.id)"
                  />
                  <span class="model-toggle-track">
                    <span class="model-toggle-thumb" />
                  </span>
                </label>
              </div>
            </div>

            <ProviderModelOptionsPanel
              v-if="props.providerId && props.activeOptionsModelId === model.id"
              :provider-id="props.providerId"
              :model-id="model.id"
              :model-options="getSelectedModelOptions(model.id) || null"
              @cancel="$emit('cancel-model-options')"
              @save="$emit('save-model-options', $event)"
            />
          </template>
        </div>

        <div v-else class="provider-models-empty">
          {{
            searchQuery.trim().length > 0
              ? t('settings.providers.modelsEmptySearch')
              : t('settings.providers.modelsEmpty')
          }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ChevronDown,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from '@lucide/vue';

import type {
  ProviderModelOptions,
  ProviderModelOptionsMap,
} from '@iki/core/types/provider';
import { getProviderModelOptions } from '@iki/core/utils/provider_models';
import { useI18n } from '../../../i18n';
import { getModelOptionSummary } from '../../../modules/providers/provider_model_options';
import ProviderModelOptionsPanel from './ProviderModelOptionsPanel.vue';

const props = defineProps<{
  open: boolean;
  providerId: string | null;
  activeOptionsModelId: string | null;
  isFetchingModels: boolean;
  availableModels: string[];
  selectedModels: string[];
  fallbackModels: string[];
  modelOptions: ProviderModelOptionsMap;
  hasDynamicModels: boolean;
}>();

const emit = defineEmits<{
  'toggle-open': [];
  'fetch-models': [];
  'toggle-model': [modelId: string];
  'edit-model-options': [modelId: string];
  'cancel-model-options': [];
  'save-model-options': [
    payload: {
      providerId: string;
      modelId: string;
      options: ProviderModelOptions | null;
    },
  ];
  'add-model': [payload: { modelId: string; displayName: string }];
}>();

type ModelRow = {
  id: string;
  label: string;
  secondary: string;
  enabled: boolean;
  hasOptions: boolean;
  rowTooltip: string;
  optionsAriaLabel: string;
  optionsTooltip: string;
  toggleTooltip: string;
  searchText: string;
};

const { t } = useI18n();

const searchQuery = ref('');
const pendingModelId = ref('');
const pendingDisplayName = ref('');

const summaryLabels = computed(() => ({
  vision: t('settings.providers.modelOptions.summary.vision'),
  tools: t('settings.providers.modelOptions.summary.tools'),
  reasoning: t('settings.providers.modelOptions.summary.reasoning'),
  structuredOutputs: t('settings.providers.modelOptions.summary.structuredOutputs'),
  contextWindow: (count: string) =>
    t('settings.providers.modelOptions.summary.contextWindow', { count }),
}));

const selectedModelSet = computed(() => new Set(props.selectedModels));

const getSelectedModelOptions = (modelId: string) =>
  getProviderModelOptions(props.modelOptions, modelId);

const allModels = computed(() => {
  const seen = new Set<string>();
  const source = [...props.availableModels, ...props.fallbackModels];

  return source
    .map(model => model.trim())
    .filter(model => {
      if (!model || seen.has(model)) {
        return false;
      }
      seen.add(model);
      return true;
    });
});

const modelRows = computed<ModelRow[]>(() =>
  allModels.value
    .map(modelId => {
      const options = getSelectedModelOptions(modelId);
      const label = options?.displayName || modelId;
      const summary = getModelOptionSummary(options, summaryLabels.value);
      const hasOptions = Boolean(options && Object.keys(options).length > 0);
      const secondary = label !== modelId ? modelId : summary;
      const enabled = selectedModelSet.value.has(modelId);
      const rowTooltip = label === modelId ? summary : [modelId, summary].filter(Boolean).join('\n');
      const optionsAriaLabel = t('settings.providers.modelOptions.editAria', { model: label });
      const optionsTooltip = [
        optionsAriaLabel,
        summary || (hasOptions ? t('settings.providers.modelOptions.tooltip') : ''),
      ]
        .filter(Boolean)
        .join('\n');

      return {
        id: modelId,
        label,
        secondary,
        enabled,
        hasOptions,
        rowTooltip,
        optionsAriaLabel,
        optionsTooltip,
        toggleTooltip: enabled
          ? t('settings.providers.modelToggleDisable', { model: label })
          : t('settings.providers.modelToggleEnable', { model: label }),
        searchText: `${label} ${modelId} ${summary}`.toLowerCase(),
      };
    })
    .sort((left, right) => {
      if (left.enabled !== right.enabled) {
        return left.enabled ? -1 : 1;
      }
      return left.label.localeCompare(right.label, undefined, { sensitivity: 'base' });
    })
);

const filteredModelRows = computed(() => {
  const query = searchQuery.value.trim().toLowerCase();
  if (!query) {
    return modelRows.value;
  }

  return modelRows.value.filter(model => model.searchText.includes(query));
});

const submitManualModel = () => {
  const modelId = pendingModelId.value.trim();
  if (!modelId) return;

  emit('add-model', {
    modelId,
    displayName: pendingDisplayName.value.trim(),
  });

  pendingModelId.value = '';
  pendingDisplayName.value = '';
};
</script>

<style scoped src="../settings_shared.css"></style>

<style scoped>
/* Nested one level inside the details card: crisp inset surface on canvas fill. */
.provider-models-panel {
  border: 0.5px solid var(--border-color);
  border-radius: 12px;
  background: var(--bg-primary);
  overflow: hidden;
}

.provider-models-panel-open {
  box-shadow: none;
}

.provider-models-toggle {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 11px 14px;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.provider-models-toggle:hover {
  background: var(--bg-hover);
}

.provider-models-toggle-main,
.provider-models-toggle-meta {
  display: flex;
  align-items: center;
}

.provider-models-toggle-main {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}

.provider-models-toggle-meta {
  gap: 10px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.provider-models-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-primary);
}

.provider-models-subtitle {
  font-size: 11.5px;
  line-height: 16px;
  color: var(--text-muted);
  max-width: 460px;
}

.provider-models-summary {
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.models-toggle-open {
  transform: rotate(180deg);
}

.provider-models-body {
  padding: 0 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.provider-models-toolbar {
  display: flex;
  justify-content: flex-end;
}

.fetch-models-btn,
.manual-add-btn {
  height: 32px;
  min-height: 32px;
  border-radius: 10px;
}

.provider-models-manual {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) auto;
  gap: 8px;
}

.provider-models-inline-input,
.provider-models-search-input {
  width: 100%;
  border: 0.5px solid var(--border-strong);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 13px;
  box-sizing: border-box;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    box-shadow 0.15s ease;
}

.provider-models-inline-input {
  height: 32px;
  min-height: 32px;
  padding: 0 10px;
  border-radius: 10px;
}

.provider-models-inline-input::placeholder,
.provider-models-search-input::placeholder {
  color: var(--text-muted);
}

.provider-models-inline-input:focus,
.provider-models-search-input:focus {
  outline: none;
  border-color: var(--accent-color);
  box-shadow: 0 0 0 2px rgba(var(--accent-rgb), 0.16);
}

.provider-models-search {
  position: relative;
  display: block;
}

.provider-models-search-icon {
  position: absolute;
  top: 50%;
  left: 10px;
  transform: translateY(-50%);
  color: var(--text-muted);
  pointer-events: none;
}

.provider-models-search-input {
  height: 32px;
  min-height: 32px;
  border-radius: 10px;
  padding: 0 10px 0 32px;
}

.provider-models-list-summary {
  font-size: 11.5px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.provider-models-list-shell {
  border: 0.5px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--bg-surface);
  overflow: hidden;
}

.provider-models-list {
  max-height: 360px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb) transparent;
}

.provider-model-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 36px;
  padding: 6px 12px;
  border-bottom: 0.5px solid var(--border-subtle);
  transition: background-color 0.14s ease;
}

.provider-model-row:last-child {
  border-bottom: none;
}

.provider-model-row:hover {
  background: var(--bg-hover);
}

.provider-model-row-enabled {
  background: var(--bg-active);
}

.provider-model-row-configured:not(.provider-model-row-enabled) {
  background: transparent;
}

.provider-model-row-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.provider-model-row-title {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-primary);
  line-height: 17px;
  word-break: break-word;
}

.provider-model-row-secondary {
  font-size: 11px;
  line-height: 15px;
  color: var(--text-muted);
  word-break: break-word;
}

.provider-model-row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.model-options-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.model-options-btn:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.model-options-btn-configured {
  color: var(--accent-color);
}

.model-options-btn-active {
  color: var(--text-primary);
  background: var(--bg-active);
}

.model-toggle {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}

.model-toggle input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.model-toggle-track {
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: var(--border-strong);
  border: 0;
  padding: 2px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  transition: background-color 0.15s ease;
}

.model-toggle-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--switch-thumb-bg);
  box-shadow: none;
  transition:
    transform 0.15s ease,
    background-color 0.15s ease;
}

.model-toggle input:checked + .model-toggle-track {
  background: var(--accent-color);
}

.model-toggle input:checked + .model-toggle-track .model-toggle-thumb {
  transform: translateX(16px);
  background: var(--accent-contrast);
}

.provider-models-empty {
  padding: 14px 12px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

@media (max-width: 900px) {
  .provider-models-manual {
    grid-template-columns: 1fr;
  }

  .manual-add-btn {
    width: 100%;
  }

  .provider-model-row {
    align-items: flex-start;
  }
}
</style>
