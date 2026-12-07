<template>
  <section class="config-section color-scheme-section">
    <div class="settings-card mode-card">
      <div class="card-header">
        <div>
          <div class="card-title">{{ t('settings.theme.title') }}</div>
          <div class="card-subtitle">
            {{ t('settings.theme.description') }}
          </div>
        </div>
      </div>

      <div class="mode-toolbar">
        <div class="mode-segment" role="radiogroup" :aria-label="t('settings.theme.title')">
          <button
            v-for="theme in themeOptions"
            :key="theme"
            type="button"
            class="mode-pill"
            :class="{ active: config.general.theme === theme }"
            @click="setThemeMode(theme)"
          >
            <Moon v-if="theme === 'dark'" :size="13" />
            <Sun v-else-if="theme === 'light'" :size="13" />
            <MonitorCog v-else :size="13" />
            {{ formatThemeModeLabel(theme) }}
          </button>
        </div>
        <div class="mode-meta">
          <span class="mode-meta-label">{{ t('settings.theme.currentPreset') }}</span>
          <span class="mode-meta-value">{{ selectedPresetLabel }}</span>
        </div>
      </div>

      <div class="search-shell">
        <Search :size="14" aria-hidden="true" />
        <input
          v-model="searchQuery"
          type="text"
          :placeholder="t('settings.theme.searchPlaceholder')"
          :aria-label="t('a11y.searchThemes')"
          class="search-input"
        />
      </div>
    </div>

    <ThemeEditorPanel
      v-if="editor.open"
      :editor="editor"
      :preview-style="previewStyle"
      :quick-starts="quickStarts"
      :theme-variant-options="themeVariantOptions"
      @apply-quick-start="applyQuickStart"
      @close="closeEditor"
      @save="saveTheme"
      @set-editor-mode="setEditorMode"
      @set-editor-type="setEditorType"
      @update-advanced-color="updateAdvancedColor($event.key, $event.value)"
      @update-label="editor.label = $event"
      @update-simple-color="updateSimpleColor($event.key, $event.value)"
    />

    <div class="settings-card">
      <div class="card-header" :class="{ 'card-header-compact': filteredCustomPresetCards.length === 0 && customPresetSummaries.length === 0 }">
        <div>
          <div class="card-title custom-title-row">
            <Palette :size="15" />
            <span>{{ t('settings.theme.customTitle') }}</span>
          </div>
          <div class="card-subtitle">
            {{ t('settings.theme.customDescription') }}
          </div>
        </div>
        <button class="secondary-btn" type="button" @click="openCreateThemeModal()">
          <Plus :size="14" />
          {{ t('settings.theme.create') }}
        </button>
      </div>

      <div
        v-if="filteredCustomPresetCards.length === 0 && customPresetSummaries.length > 0"
        class="custom-empty-state"
      >
        <div class="custom-empty-message">
          {{ t('settings.theme.emptyCustomSearch') }}
        </div>
      </div>

      <ThemePresetGrid
        v-else-if="filteredCustomPresetCards.length > 0"
        kind="custom"
        :presets="filteredCustomPresetCards"
        :selected-preset-id="currentThemePresetId"
        @delete="deleteCustomTheme"
        @edit="openEditThemeModal"
        @select="selectThemePreset"
      />
    </div>

    <div class="settings-card">
      <div class="card-header">
        <div>
          <div class="card-title">{{ gallerySectionTitle }}</div>
          <div class="card-subtitle">
            {{ t('settings.theme.builtinDescription') }}
          </div>
        </div>
      </div>

      <div v-if="filteredBuiltinPresetCards.length === 0" class="custom-empty-state">
        <div class="custom-empty-message">{{ t('settings.theme.emptyBuiltinSearch') }}</div>
      </div>

      <ThemePresetGrid
        v-else
        :presets="filteredBuiltinPresetCards"
        :selected-preset-id="currentThemePresetId"
        @select="selectThemePreset"
      />
    </div>

    <div class="config-actions">
      <button class="reset-btn" type="button" @click="emit('reset')">
        {{ t('settings.theme.reset') }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { watch } from 'vue';
import { storeToRefs } from 'pinia';
import { MonitorCog, Moon, Palette, Plus, Search, Sun } from '@lucide/vue';

import ThemeEditorPanel from './ThemeEditorPanel.vue';
import ThemePresetGrid from './ThemePresetGrid.vue';
import { useThemeEditor } from '../../composables/useThemeEditor';
import { useThemePresetGallery } from '../../composables/useThemePresetGallery';
import { useI18n } from '../../i18n';
import { useConfigStore } from '../../store/config';

const emit = defineEmits<{
  'config-change': [];
  reset: [];
}>();

const props = defineProps<{
  active: boolean;
}>();
const { t } = useI18n();

const configStore = useConfigStore();
const { config } = storeToRefs(configStore);

const systemPrefersDark = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
};

const {
  customPresetSummaries,
  currentThemePresetId,
  filteredBuiltinPresetCards,
  filteredCustomPresetCards,
  formatThemeModeLabel,
  gallerySectionTitle,
  searchQuery,
  selectedPresetLabel,
  setThemeMode,
  selectThemePreset,
  themeOptions,
  themePresetSummaries,
} = useThemePresetGallery({
  config,
  onConfigChange: () => emit('config-change'),
  systemPrefersDark,
});

const {
  applyQuickStart,
  closeEditor,
  deleteCustomTheme,
  editor,
  openCreateThemeModal,
  openEditThemeModal,
  previewStyle,
  quickStarts,
  saveTheme,
  setEditorMode,
  setEditorType,
  themeVariantOptions,
  updateAdvancedColor,
  updateSimpleColor,
} = useThemeEditor({
  config,
  themePresetSummaries,
  onConfigChange: () => emit('config-change'),
});

watch(
  () => props.active,
  active => {
    if (active && !editor.open) {
      searchQuery.value = '';
    }
  }
);
</script>

<style scoped src="./settings_shared.css"></style>

<style scoped>
.mode-card {
  padding-bottom: 16px;
}

.mode-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.mode-segment {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg-primary);
  border: 0.5px solid var(--border-color);
}

.mode-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  padding: 0 11px;
  border-radius: 7px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.mode-pill:hover:not(.active) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.mode-pill.active {
  background: var(--bg-active);
  color: var(--text-primary);
}

.mode-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: 8px;
  background: var(--bg-primary);
  border: 0.5px solid var(--border-subtle);
}

.mode-meta-label {
  color: var(--text-muted);
  font-size: 11px;
}

.mode-meta-value {
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 500;
}

.search-shell {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  border-radius: 10px;
  border: 0.5px solid var(--border-strong);
  background: var(--bg-primary);
  color: var(--text-muted);
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.search-shell:focus-within {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 2px rgba(var(--accent-rgb), 0.16);
  color: var(--text-secondary);
}

.search-input {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
}

.search-input::placeholder {
  color: var(--text-muted);
}

.search-input:focus {
  outline: none;
}

.card-header-compact {
  margin-bottom: 0;
  align-items: center;
}

.custom-title-row {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.custom-empty-state {
  padding: 14px 4px 4px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
}

.custom-empty-message {
  color: var(--text-muted);
  font-size: 12px;
}

@media (max-width: 780px) {
  .mode-toolbar {
    align-items: flex-start;
  }

  .mode-segment {
    width: 100%;
  }

  .mode-pill {
    flex: 1 1 0;
    justify-content: center;
  }
}
</style>
