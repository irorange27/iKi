<template>
  <div class="composer-workspace-bar">
    <PopoverRoot v-model:open="popoverOpen">
      <PopoverTrigger as-child>
        <button
          type="button"
          class="composer-workspace-trigger"
          data-testid="workspace-selector-trigger"
          :class="{
            'is-empty': !selectedWorkspace,
            'is-locked': props.locked,
          }"
          :disabled="props.locked"
          :aria-label="t('chat.workspace.selectorLabel')"
          :title="selectedWorkspace?.path ?? t('chat.workspace.noWorkspace')"
        >
          <FolderOpen class="composer-workspace-icon" :size="13" aria-hidden="true" />
          <span class="composer-workspace-name">
            {{ selectedWorkspace?.name ?? t('chat.workspace.noWorkspace') }}
          </span>
          <Lock v-if="props.locked" class="composer-workspace-lock" :size="11" aria-hidden="true" />
          <ChevronDown v-else class="composer-workspace-chevron" :size="12" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent
          class="workspace-picker-panel"
          side="top"
          align="start"
          :side-offset="6"
        >
          <div class="workspace-picker-header">
            <span class="workspace-picker-title">{{ t('chat.workspace.title') }}</span>
            <button
              type="button"
              class="workspace-picker-add-btn"
              :disabled="isPicking"
              @click="handleBrowse"
            >
              <FolderPlus :size="12" />
              <span>{{ isPicking ? t('chat.workspace.adding') : t('common.addFolder') }}</span>
            </button>
          </div>
          <div class="workspace-picker-list" role="listbox">
            <button
              type="button"
              class="workspace-picker-option"
              data-testid="workspace-picker-option"
              data-workspace-id=""
              :class="{ 'is-selected': !selectedWorkspaceId }"
              role="option"
              :aria-selected="!selectedWorkspaceId"
              @click="chooseWorkspace(null)"
            >
              <span class="workspace-picker-option-main">
                <span class="workspace-picker-option-name is-muted">
                  {{ t('chat.workspace.noWorkspace') }}
                </span>
              </span>
              <Check v-if="!selectedWorkspaceId" :size="13" class="workspace-picker-check" />
            </button>
            <button
              v-for="workspace in workspaces"
              :key="workspace.id"
              type="button"
              class="workspace-picker-option"
              data-testid="workspace-picker-option"
              :data-workspace-id="workspace.id"
              :class="{ 'is-selected': workspace.id === selectedWorkspaceId }"
              role="option"
              :aria-selected="workspace.id === selectedWorkspaceId"
              @click="chooseWorkspace(workspace.id)"
            >
              <Folder :size="13" class="workspace-picker-folder-icon" />
              <span class="workspace-picker-option-main">
                <span class="workspace-picker-option-name">{{ workspace.name }}</span>
                <span class="workspace-picker-option-path">
                  {{ formatCompactWorkspacePath(workspace.path) }}
                </span>
              </span>
              <Check
                v-if="workspace.id === selectedWorkspaceId"
                :size="13"
                class="workspace-picker-check"
              />
            </button>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </PopoverRoot>

    <button
      v-if="!props.locked"
      class="composer-workspace-browse"
      type="button"
      :disabled="isPicking"
      :aria-label="t('chat.workspace.browse')"
      :title="t('chat.workspace.browse')"
      @click="handleBrowse"
    >
      <FolderPlus :size="13" />
    </button>

    <span
      v-if="selectedWorkspace?.path"
      class="composer-workspace-path"
      :title="selectedWorkspace.path"
    >
      {{ formatCompactWorkspacePath(selectedWorkspace.path) }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Check, ChevronDown, Folder, FolderOpen, FolderPlus, Lock } from '@lucide/vue';
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';
import { useI18n } from '../i18n';
import { formatCompactWorkspacePath, useWorkspaces } from '../composables/useWorkspaces';

const props = defineProps<{
  locked?: boolean;
}>();

const { t } = useI18n();
const popoverOpen = ref(false);

const {
  workspaces,
  selectedWorkspaceId,
  selectedWorkspace,
  isPicking,
  loadWorkspaces,
  selectWorkspace,
  pickDirectory,
} = useWorkspaces();

const chooseWorkspace = (workspaceId: string | null) => {
  selectWorkspace(workspaceId);
  popoverOpen.value = false;
};

const handleBrowse = async () => {
  popoverOpen.value = false;
  await pickDirectory();
};

onMounted(() => {
  void loadWorkspaces();
});
</script>

<style scoped>
.composer-workspace-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-bottom: 6px;
  padding: 0 var(--chat-composer-padding, 10px);
}

.composer-workspace-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  max-width: min(260px, 60%);
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.composer-workspace-trigger:hover:not(:disabled),
.composer-workspace-trigger[aria-expanded='true'],
.composer-workspace-trigger[data-state='open'] {
  background: var(--bg-hover);
}

.composer-workspace-trigger:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 1px;
}

.composer-workspace-trigger.is-empty {
  color: var(--text-secondary);
  font-weight: 400;
  background: transparent;
}

.composer-workspace-trigger.is-empty:hover:not(:disabled) {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.composer-workspace-trigger:disabled {
  opacity: 0.72;
  cursor: default;
}

.composer-workspace-icon {
  flex: none;
  color: var(--text-secondary);
}

.composer-workspace-trigger:not(.is-empty) .composer-workspace-icon {
  color: var(--accent-color);
}

.composer-workspace-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.composer-workspace-chevron,
.composer-workspace-lock {
  flex: none;
  color: var(--text-muted);
}

.composer-workspace-browse {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.composer-workspace-browse:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.composer-workspace-browse:disabled {
  opacity: 0.45;
  cursor: default;
}

.composer-workspace-path {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-left: 4px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
}
</style>
