<template>
  <label class="theme-color-field">
    <span class="theme-color-label">{{ label }}</span>
    <span class="theme-color-hint">{{ hint }}</span>
    <div class="theme-color-input-shell">
      <input
        class="theme-color-picker"
        type="color"
        :value="pickerValue"
        @input="handleColorInput"
      />
      <input
        class="theme-color-input"
        type="text"
        :value="textValue"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        @input="handleTextInput"
        @blur="handleTextBlur"
      />
    </div>
  </label>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { normalizeHexColor } from '@iki/theme/color_utils';

const props = defineProps<{
  label: string;
  hint: string;
  value: string;
}>();

const emit = defineEmits<{
  'update:value': [value: string];
}>();

const textValue = ref(props.value);

watch(
  () => props.value,
  value => {
    textValue.value = value;
  }
);

const tryNormalize = (value: string): string | null => {
  try {
    return normalizeHexColor(value);
  } catch {
    return null;
  }
};

const pickerValue = computed(() => tryNormalize(props.value) ?? '#000000');

const handleColorInput = (event: Event) => {
  const nextValue = (event.target as HTMLInputElement | null)?.value ?? props.value;
  textValue.value = nextValue;
  emit('update:value', nextValue);
};

const handleTextInput = (event: Event) => {
  const nextValue = (event.target as HTMLInputElement | null)?.value ?? '';
  textValue.value = nextValue;
  const normalized = tryNormalize(nextValue);
  if (normalized) {
    emit('update:value', normalized);
  }
};

const handleTextBlur = () => {
  textValue.value = props.value;
};
</script>

<style scoped>
.theme-color-field {
  display: block;
}

.theme-color-label {
  display: block;
  color: var(--text-secondary);
  font-size: 12.5px;
  font-weight: 500;
}

.theme-color-hint {
  display: block;
  color: var(--text-muted);
  font-size: 11.5px;
  margin-top: 2px;
  margin-bottom: 6px;
}

.theme-color-input-shell {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 4px 10px;
  border: 0.5px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-primary);
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.theme-color-input-shell:focus-within {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 2px rgba(var(--accent-rgb), 0.16);
}

.theme-color-picker {
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}

.theme-color-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.theme-color-input:focus {
  outline: none;
}
</style>
