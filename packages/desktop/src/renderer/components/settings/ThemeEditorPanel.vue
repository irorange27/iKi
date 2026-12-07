<template>
  <div class="theme-inline-studio">
    <div class="theme-studio-header">
      <div>
        <div class="theme-studio-title">
          {{
            editor.editingPresetId
              ? t('settings.theme.modal.editTitle')
              : t('settings.theme.modal.createTitle')
          }}
        </div>
        <div class="theme-studio-subtitle">
          {{ t('settings.theme.modal.subtitle') }}
        </div>
      </div>
      <div class="theme-studio-header-actions">
        <button class="secondary-btn" type="button" @click="emit('close')">
          {{ t('common.cancel') }}
        </button>
        <button class="primary-btn" type="button" @click="emit('save')">
          {{ t('common.save') }}
        </button>
      </div>
    </div>

    <div class="theme-studio-body">
      <div class="theme-editor-column">
        <div class="theme-editor-grid">
          <label class="input-label">
            <span>{{ t('settings.theme.modal.displayName') }}</span>
            <input
              :value="editor.label"
              type="text"
              :placeholder="t('settings.theme.modal.displayNamePlaceholder')"
              @input="handleLabelInput"
            />
          </label>
          <label class="input-label">
            <span>{{ t('settings.theme.modal.type') }}</span>
            <SettingsSelect
              :model-value="editor.type"
              :options="themeVariantOptions"
              :aria-label="t('settings.theme.modal.typeAria')"
              @update:model-value="emit('set-editor-type', $event as ThemeVariant)"
            />
          </label>
        </div>

        <div class="editor-mode-toggle">
          <button
            type="button"
            class="editor-mode-btn"
            :class="{ active: editor.mode === 'simple' }"
            @click="emit('set-editor-mode', 'simple')"
          >
            <Sparkles :size="15" />
            {{ t('settings.theme.modal.simple') }}
          </button>
          <button
            type="button"
            class="editor-mode-btn"
            :class="{ active: editor.mode === 'advanced' }"
            @click="emit('set-editor-mode', 'advanced')"
          >
            <SlidersHorizontal :size="15" />
            {{ t('settings.theme.modal.advanced') }}
          </button>
        </div>

        <template v-if="editor.mode === 'simple'">
          <p class="editor-help">
            {{ t('settings.theme.modal.simpleHelp') }}
          </p>
          <div class="quick-start-row">
            <button
              v-for="preset in quickStarts"
              :key="preset.id"
              type="button"
              class="quick-start-chip"
              :class="{ active: editor.quickStartId === preset.id }"
              @click="emit('apply-quick-start', preset.id)"
            >
              <span class="chip-swatches">
                <span
                  v-for="(swatch, index) in getQuickStartSwatches(preset)"
                  :key="`${preset.id}-${index}`"
                  class="chip-swatch"
                  :style="{ backgroundColor: swatch }"
                />
              </span>
              {{ preset.label }}
            </button>
          </div>
          <div class="theme-editor-grid">
            <ThemeColorField
              v-for="field in SIMPLE_THEME_FIELDS"
              :key="field.key"
              :label="t(field.labelKey)"
              :hint="t(field.hintKey)"
              :value="editor.simple[field.key]"
              @update:value="handleSimpleColorUpdate(field.key, $event)"
            />
          </div>
        </template>

        <template v-else>
          <p class="editor-help">
            {{ t('settings.theme.modal.advancedHelp') }}
          </p>
          <div class="theme-editor-grid advanced-grid">
            <ThemeColorField
              v-for="field in ADVANCED_THEME_FIELDS"
              :key="field.key"
              :label="t(field.labelKey)"
              :hint="t(field.hintKey)"
              :value="editor.advanced[field.key]"
              @update:value="handleAdvancedColorUpdate(field.key, $event)"
            />
          </div>
        </template>

        <p class="editor-footnote-copy">
          {{
            editor.mode === 'simple'
              ? t('settings.theme.modal.footnoteSimple')
              : t('settings.theme.modal.footnoteAdvanced')
          }}
        </p>

        <p v-if="editor.error" class="error-text">{{ editor.error }}</p>
      </div>

      <ThemePreview :label="editor.label" :preview-style="previewStyle" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { SlidersHorizontal, Sparkles } from '@lucide/vue';

import ThemeColorField from './ThemeColorField.vue';
import ThemePreview from './ThemePreview.vue';
import SettingsSelect from './SettingsSelect.vue';
import { ADVANCED_THEME_FIELDS, SIMPLE_THEME_FIELDS } from './theme_editor_fields';
import { useI18n } from '../../i18n';
import type { ThemeEditorMode, ThemeEditorState } from '../../composables/useThemeEditor';
import type {
  AdvancedThemeSeed,
  SimpleThemeSeed,
  ThemeQuickStartDefinition,
  ThemeVariant,
} from '@iki/theme/types';

const props = defineProps<{
  editor: ThemeEditorState;
  previewStyle: Record<string, string>;
  quickStarts: ThemeQuickStartDefinition[];
  themeVariantOptions: Array<{ value: ThemeVariant; label: string }>;
}>();
const { t } = useI18n();

const emit = defineEmits<{
  close: [];
  save: [];
  'update-label': [value: string];
  'set-editor-mode': [value: ThemeEditorMode];
  'set-editor-type': [value: ThemeVariant];
  'apply-quick-start': [value: string];
  'update-simple-color': [payload: { key: keyof SimpleThemeSeed; value: string }];
  'update-advanced-color': [payload: { key: keyof AdvancedThemeSeed; value: string }];
}>();

const handleLabelInput = (event: Event) => {
  emit('update-label', (event.target as HTMLInputElement | null)?.value ?? '');
};

const getQuickStartSwatches = (preset: ThemeQuickStartDefinition): string[] => {
  const seed = props.editor.type === 'light' ? preset.light : preset.dark;
  return [seed.background, seed.accent, seed.secondary];
};

const handleSimpleColorUpdate = (key: keyof SimpleThemeSeed, value: string) => {
  emit('update-simple-color', { key, value });
};

const handleAdvancedColorUpdate = (key: keyof AdvancedThemeSeed, value: string) => {
  emit('update-advanced-color', { key, value });
};
</script>

<style scoped src="./settings_shared.css"></style>

<style scoped>
.theme-inline-studio {
  margin-top: 14px;
  padding: 18px 20px;
  border-radius: 16px;
  border: 0.5px solid var(--border-subtle);
  background: var(--bg-surface);
}

.theme-studio-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 14px;
  margin-bottom: 16px;
  border-bottom: 0.5px solid var(--border-subtle);
}

.theme-studio-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-primary);
  margin-bottom: 4px;
}

.theme-studio-subtitle {
  color: var(--text-muted);
  font-size: 12px;
}

.theme-studio-header-actions {
  display: flex;
  flex: none;
  gap: 8px;
}

.theme-studio-body {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(300px, 420px);
  gap: 20px 24px;
  align-items: start;
}

.theme-editor-column {
  min-width: 0;
}

.theme-editor-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
}

.theme-editor-grid .input-label {
  padding: 6px 0;
  border-bottom: none;
}

.advanced-grid {
  margin-top: 8px;
}

.editor-footnote-copy {
  color: var(--text-muted);
  font-size: 12px;
  margin: 14px 0 0;
}

.editor-mode-toggle {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg-primary);
  border: 0.5px solid var(--border-color);
  margin: 10px 0 14px;
}

.editor-mode-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 28px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  padding: 0 12px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.editor-mode-btn:hover:not(.active) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.editor-mode-btn.active {
  background: var(--bg-active);
  color: var(--text-primary);
}

.editor-help {
  color: var(--text-muted);
  margin: 0 0 12px;
  font-size: 12px;
}

.quick-start-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 14px;
}

.quick-start-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  border: 0.5px solid var(--border-color);
  border-radius: 9px;
  background: var(--bg-primary);
  color: var(--text-primary);
  padding: 0 10px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease;
}

.quick-start-chip:hover {
  background: var(--bg-hover);
  border-color: var(--border-strong);
}

.quick-start-chip.active {
  border-color: var(--accent-color);
  background: rgba(var(--accent-rgb), 0.1);
}

.chip-swatches {
  display: inline-flex;
  gap: 4px;
}

.chip-swatch {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 0.5px solid var(--border-strong);
}

@media (max-width: 960px) {
  .theme-studio-body {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .theme-editor-grid {
    grid-template-columns: 1fr;
  }
}
</style>
