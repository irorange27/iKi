<template>
  <div class="preset-grid">
    <button
      v-for="preset in presets"
      :key="preset.id"
      class="preset-card"
      :class="{
        selected: selectedPresetId === preset.id,
        'custom-card': kind === 'custom',
      }"
      type="button"
      @click="emit('select', preset.id)"
    >
      <div class="preset-card-top">
        <div class="preset-swatches">
          <span
            v-for="(swatch, index) in preset.swatches"
            :key="`${preset.id}-${index}`"
            class="preset-swatch"
            :style="{ backgroundColor: swatch }"
          />
        </div>
        <div v-if="kind === 'custom'" class="preset-badges">
          <span class="preset-badge">{{ t('settings.theme.badge.custom') }}</span>
          <Check v-if="selectedPresetId === preset.id" :size="16" class="preset-check" />
        </div>
        <Check v-else-if="selectedPresetId === preset.id" :size="18" class="preset-check" />
      </div>

      <div class="preset-card-title">{{ preset.label }}</div>
      <div class="preset-card-meta">{{ formatVariantMeta(preset.variants) }}</div>

      <div v-if="kind === 'custom'" class="preset-card-actions">
        <button
          class="secondary-btn mini-btn"
          type="button"
          @click.stop="emit('edit', preset.id)"
        >
          <Pencil :size="14" />
          {{ t('settings.theme.action.edit') }}
        </button>
        <button
          class="danger-btn mini-btn"
          type="button"
          @click.stop="emit('delete', preset.id)"
        >
          <Trash2 :size="14" />
          {{ t('settings.theme.action.delete') }}
        </button>
      </div>
    </button>
  </div>
</template>

<script setup lang="ts">
import { Check, Pencil, Trash2 } from '@lucide/vue';

import { useI18n } from '../../i18n';
import type { ThemeVariant } from '@iki/theme/types';

type ThemePresetCard = {
  id: string;
  label: string;
  variants: ThemeVariant[];
  swatches: string[];
};

withDefaults(
  defineProps<{
    kind?: 'builtin' | 'custom';
    presets: ThemePresetCard[];
    selectedPresetId: string;
  }>(),
  {
    kind: 'builtin',
  }
);

const emit = defineEmits<{
  delete: [presetId: string];
  edit: [presetId: string];
  select: [presetId: string];
}>();

const { t } = useI18n();

const formatVariantLabel = (variant: ThemeVariant): string => {
  if (variant === 'light') return t('common.light');
  return t('common.dark');
};

const formatVariantMeta = (variants: ThemeVariant[]): string =>
  variants.length === 2
    ? t('settings.theme.meta.bothVariants')
    : t('settings.theme.meta.onlyVariant', {
        variant: formatVariantLabel(variants[0] || 'dark'),
      });
</script>

<style scoped src="./settings_shared.css"></style>

<style scoped>
.preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(195px, 1fr));
  gap: 10px;
}

.preset-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 0.5px solid var(--border-color);
  border-radius: 12px;
  background: var(--bg-primary);
  color: var(--text-primary);
  cursor: pointer;
  text-align: left;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    box-shadow 0.14s ease;
}

.preset-card:hover {
  border-color: var(--border-strong);
  background: var(--bg-hover);
}

.preset-card.selected {
  border-color: var(--accent-color);
  background: color-mix(in srgb, var(--accent-color) 7%, var(--bg-primary));
  box-shadow: inset 0 0 0 0.5px var(--accent-color);
}

.preset-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.preset-swatches {
  display: flex;
  align-items: center;
  gap: 5px;
}

.preset-swatch {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 0.5px solid var(--border-strong);
}

.preset-check {
  color: var(--accent-color);
  flex-shrink: 0;
}

.preset-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.preset-badge {
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent-color);
  font-size: 11px;
  font-weight: 500;
}

.preset-card-title {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
}

.preset-card-meta {
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.3;
}

.preset-card-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.mini-btn {
  min-height: 28px;
  height: 28px;
  padding: 0 9px;
  border-radius: 8px;
  font-size: 12px;
}
</style>
