<template>
  <Teleport to="body">
    <div
      v-if="picker.isOpen.value"
      class="web-dir-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Choose workspace folder"
      @click.self="picker.cancel()"
      @keydown.esc.prevent="picker.cancel()"
    >
      <div class="web-dir-dialog">
        <header class="web-dir-header">
          <div class="web-dir-title">
            <FolderOpen :size="16" />
            <span>Choose Workspace Folder</span>
          </div>
          <button
            type="button"
            class="web-dir-close"
            aria-label="Close"
            @click="picker.cancel()"
          >
            <X :size="15" />
          </button>
        </header>

        <form class="web-dir-path-bar" @submit.prevent="navigateTo(pathInput)">
          <button
            type="button"
            class="web-dir-nav-btn"
            title="Home directory"
            :disabled="loading"
            @click="navigateTo(homePath || undefined)"
          >
            <Home :size="14" />
          </button>
          <button
            type="button"
            class="web-dir-nav-btn"
            title="Parent directory"
            :disabled="loading || !parentPath"
            @click="parentPath && navigateTo(parentPath)"
          >
            <ArrowUp :size="14" />
          </button>
          <input
            v-model="pathInput"
            class="web-dir-input"
            type="text"
            placeholder="/path/to/workspace"
            spellcheck="false"
            autocomplete="off"
          />
          <button
            type="button"
            class="web-dir-nav-btn"
            :class="{ active: includeHidden }"
            title="Toggle hidden folders"
            @click="toggleHidden"
          >
            <Eye :size="14" />
          </button>
          <button type="submit" class="web-dir-go-btn" :disabled="loading">Go</button>
        </form>

        <div v-if="errorText" class="web-dir-error">{{ errorText }}</div>

        <div class="web-dir-list" role="listbox">
          <div v-if="loading" class="web-dir-empty">Loading folders…</div>
          <div v-else-if="entries.length === 0" class="web-dir-empty">
            No subfolders in this directory.
          </div>
          <button
            v-for="entry in entries"
            v-else
            :key="entry.path"
            type="button"
            class="web-dir-row"
            @click="navigateTo(entry.path)"
          >
            <Folder :size="14" class="web-dir-row-icon" />
            <span class="web-dir-row-name">{{ entry.name }}</span>
            <ChevronRight :size="13" class="web-dir-row-arrow" />
          </button>
        </div>

        <footer class="web-dir-footer">
          <span class="web-dir-current" :title="currentPath">{{ currentPath }}</span>
          <div class="web-dir-actions">
            <button type="button" class="web-dir-btn-secondary" @click="picker.cancel()">
              Cancel
            </button>
            <button
              type="button"
              class="web-dir-btn-primary"
              :disabled="!currentPath || loading"
              @click="selectCurrent"
            >
              Use as Workspace
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { ArrowUp, ChevronRight, Eye, Folder, FolderOpen, Home, X } from '@lucide/vue';
import {
  useWebDirectoryPickerState,
  type WebDirectoryEntry,
} from '../services/web_directory_picker';
import { browseWebDirectories } from '../services/web_electron_api';

const picker = useWebDirectoryPickerState();

const currentPath = ref('');
const parentPath = ref<string | null>(null);
const homePath = ref('');
const pathInput = ref('');
const includeHidden = ref(false);
const loading = ref(false);
const errorText = ref('');
const entries = ref<WebDirectoryEntry[]>([]);

const navigateTo = async (targetPath?: string) => {
  loading.value = true;
  errorText.value = '';
  try {
    const listing = await browseWebDirectories(targetPath, {
      includeHidden: includeHidden.value,
    });
    currentPath.value = listing.currentPath;
    parentPath.value = listing.parentPath;
    homePath.value = listing.homePath;
    pathInput.value = listing.currentPath;
    entries.value = listing.entries;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error);
  } finally {
    loading.value = false;
  }
};

const toggleHidden = () => {
  includeHidden.value = !includeHidden.value;
  void navigateTo(currentPath.value || undefined);
};

const selectCurrent = () => {
  const chosen = pathInput.value.trim() || currentPath.value;
  if (!chosen) return;
  picker.confirm(chosen);
};

watch(
  () => picker.isOpen.value,
  open => {
    if (open) {
      void navigateTo(currentPath.value || undefined);
    }
  }
);
</script>

<style scoped>
.web-dir-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 1200);
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(4px);
}

.web-dir-dialog {
  width: min(560px, 100%);
  max-height: min(540px, 85vh);
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  border: 1px solid var(--border-color);
  background: var(--bg-primary);
  color: var(--text-primary);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
  overflow: hidden;
}

.web-dir-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 65%, transparent);
}

.web-dir-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}

.web-dir-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.web-dir-close:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.web-dir-path-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 55%, transparent);
}

.web-dir-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  cursor: pointer;
}

.web-dir-nav-btn:hover:not(:disabled),
.web-dir-nav-btn.active {
  color: var(--text-primary);
  border-color: var(--accent-color);
}

.web-dir-nav-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.web-dir-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
}

.web-dir-input:focus {
  outline: none;
  border-color: var(--accent-color);
}

.web-dir-go-btn {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.web-dir-go-btn:hover:not(:disabled) {
  background: var(--bg-hover);
}

.web-dir-error {
  padding: 8px 16px;
  font-size: 12px;
  color: var(--error-color, #e5534b);
  background: color-mix(in srgb, var(--error-color, #e5534b) 10%, transparent);
}

.web-dir-list {
  flex: 1;
  min-height: 180px;
  overflow-y: auto;
  padding: 6px 8px;
}

.web-dir-empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-tertiary);
}

.web-dir-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.web-dir-row:hover {
  background: var(--bg-hover);
}

.web-dir-row-icon {
  flex: none;
  color: var(--text-secondary);
}

.web-dir-row-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.web-dir-row-arrow {
  flex: none;
  color: var(--text-tertiary);
}

.web-dir-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-top: 1px solid color-mix(in srgb, var(--border-color) 65%, transparent);
  background: var(--bg-secondary);
}

.web-dir-current {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--text-tertiary);
}

.web-dir-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.web-dir-btn-secondary,
.web-dir-btn-primary {
  height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.web-dir-btn-secondary {
  border: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-secondary);
}

.web-dir-btn-secondary:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.web-dir-btn-primary {
  border: none;
  background: var(--accent-color);
  color: #fff;
}

.web-dir-btn-primary:hover:not(:disabled) {
  opacity: 0.92;
}

.web-dir-btn-primary:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
