<template>
  <div class="preview-column">
    <div class="preview-title">{{ t('settings.theme.preview.title') }}</div>
    <div class="preview-shell" :style="previewStyle">
      <div class="preview-window-bar">
        <div class="preview-dots">
          <span class="preview-dot dot-red" />
          <span class="preview-dot dot-yellow" />
          <span class="preview-dot dot-green" />
        </div>
        <div class="preview-window-name">{{ label || t('settings.theme.preview.untitled') }}</div>
      </div>
      <div class="preview-body">
        <div class="preview-sidebar">
          <div class="preview-sidebar-item active">{{ t('settings.theme.preview.selectedItem') }}</div>
          <div class="preview-sidebar-item">{{ t('settings.theme.preview.menuItem1') }}</div>
          <div class="preview-sidebar-item">{{ t('settings.theme.preview.menuItem2') }}</div>
        </div>
        <div class="preview-main">
          <div class="preview-card">
            <div class="preview-card-title">{{ t('settings.theme.preview.cardTitle') }}</div>
            <div class="preview-card-copy">{{ t('settings.theme.preview.cardCopy') }}</div>
          </div>
          <div class="preview-actions">
            <button class="preview-primary-btn" type="button">
              {{ t('settings.theme.preview.primary') }}
            </button>
            <button class="preview-secondary-btn" type="button">
              {{ t('settings.theme.preview.secondary') }}
            </button>
            <button class="preview-tertiary-btn" type="button">
              {{ t('settings.theme.preview.delete') }}
            </button>
          </div>
          <div class="preview-code">
            <span class="code-keyword">const</span>
            <span class="code-variable">message</span>
            <span class="code-operator">=</span>
            <span class="code-string">"Hello"</span>
            <span class="code-punctuation">;</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from '../../i18n';

defineProps<{
  label: string;
  previewStyle: Record<string, string>;
}>();
const { t } = useI18n();
</script>

<style scoped>
.preview-column {
  position: sticky;
  top: 4px;
  width: 100%;
  min-width: 320px;
  max-width: 440px;
  align-self: start;
  justify-self: end;
}

.preview-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-secondary);
  margin-bottom: 10px;
}

.preview-shell {
  width: 100%;
  border: 0.5px solid var(--border-color);
  border-radius: 16px;
  overflow: hidden;
  background: var(--bg-primary);
  color: var(--text-primary);
  box-shadow: var(--elevation-panel);
}

.preview-window-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 0.5px solid var(--border-subtle);
  background: var(--bg-secondary);
}

.preview-dots {
  display: flex;
  gap: 6px;
}

.preview-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.dot-red {
  background: var(--danger-color);
}

.dot-yellow {
  background: var(--warning-color);
}

.dot-green {
  background: var(--success-color);
}

.preview-window-name {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-primary);
}

.preview-body {
  display: grid;
  grid-template-columns: 118px minmax(0, 1fr);
  min-height: 280px;
}

.preview-sidebar {
  border-right: 0.5px solid var(--border-subtle);
  padding: 10px 8px;
  background: var(--bg-secondary);
}

.preview-sidebar-item {
  color: var(--text-secondary);
  padding: 6px 10px;
  border-radius: 8px;
  margin-bottom: 4px;
  font-size: 12px;
}

.preview-sidebar-item.active {
  background: var(--bg-active);
  color: var(--text-primary);
  font-weight: 500;
}

.preview-main {
  padding: 14px;
  background: var(--bg-primary);
}

.preview-card {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--bg-surface);
  border: 0.5px solid var(--border-subtle);
  margin-bottom: 12px;
}

.preview-card-title {
  font-size: 13.5px;
  font-weight: 500;
  margin-bottom: 4px;
  color: var(--text-primary);
}

.preview-card-copy {
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.45;
}

.preview-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.preview-primary-btn,
.preview-secondary-btn,
.preview-tertiary-btn {
  height: 28px;
  border-radius: 8px;
  padding: 0 11px;
  font-size: 12px;
  font-weight: 500;
  cursor: default;
}

.preview-primary-btn {
  border: 0;
  background: var(--accent-color);
  color: var(--accent-contrast);
}

.preview-secondary-btn {
  background: transparent;
  color: var(--text-primary);
  border: 0.5px solid var(--border-strong);
}

.preview-tertiary-btn {
  background: transparent;
  color: var(--danger-color);
  border: 0.5px solid rgba(var(--danger-rgb), 0.35);
}

.preview-code {
  padding: 12px 14px;
  border-radius: 10px;
  border: 0.5px solid var(--border-subtle);
  background: var(--bg-code);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 12px;
}

.code-keyword {
  color: var(--status-success-color);
}

.code-variable {
  color: var(--accent-color);
  margin-left: 6px;
}

.code-operator {
  color: var(--text-muted);
  margin: 0 6px;
}

.code-string {
  color: var(--warning-color);
}

.code-punctuation {
  color: var(--text-secondary);
}

@media (max-width: 1120px) {
  .preview-column {
    min-width: 300px;
    max-width: 400px;
  }
}

@media (max-width: 860px) {
  .preview-column {
    position: static;
    min-width: 0;
    max-width: none;
    justify-self: stretch;
  }
}

@media (max-width: 780px) {
  .preview-body {
    grid-template-columns: 1fr;
  }
}
</style>
