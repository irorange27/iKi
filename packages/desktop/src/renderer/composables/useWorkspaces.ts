import { computed, ref, watch } from 'vue';
import type { Workspace } from '@iki/core/types/chat';
import { getOptionalElectronAPI } from '../services/electron_api';
import { useThreadSessionStore } from '../store/thread_session';

const workspaces = ref<Workspace[]>([]);
const resolvedWorkspacesById = ref<Record<string, Workspace>>({});
const loadedOnce = ref(false);
const isPicking = ref(false);

let workspacesUpdatedSubscribed = false;
let selectedIdWatcherInstalled = false;
const inflightByIdLoads = new Map<string, Promise<Workspace | null>>();

export const formatCompactWorkspacePath = (rawPath?: string | null): string => {
  if (!rawPath) return '';
  const normalized = rawPath.replace(/\\/g, '/');
  const homeMatch = /^\/(?:Users|home)\/[^/]+(\/.*)?$/.exec(normalized);
  if (homeMatch) {
    return `~${homeMatch[1] ?? ''}`;
  }
  return rawPath;
};

const resolveWorkspaceById = async (workspaceId: string): Promise<Workspace | null> => {
  const trimmed = workspaceId.trim();
  if (!trimmed) return null;

  const existingVisible = workspaces.value.find(workspace => workspace.id === trimmed);
  if (existingVisible) return existingVisible;

  const inflight = inflightByIdLoads.get(trimmed);
  if (inflight) return inflight;

  const api = getOptionalElectronAPI();
  const loadPromise = (async () => {
    try {
      const listed = await api?.workspaces?.getVisible?.();
      if (Array.isArray(listed)) {
        workspaces.value = listed.filter(workspace => !workspace.is_temporary);
        loadedOnce.value = true;
        const matched = workspaces.value.find(workspace => workspace.id === trimmed);
        if (matched) {
          if (resolvedWorkspacesById.value[trimmed]) {
            const next = { ...resolvedWorkspacesById.value };
            delete next[trimmed];
            resolvedWorkspacesById.value = next;
          }
          return matched;
        }
      }

      const fetched = await api?.workspaces?.getById?.(trimmed);
      if (fetched && !fetched.is_temporary) {
        resolvedWorkspacesById.value = {
          ...resolvedWorkspacesById.value,
          [trimmed]: fetched,
        };
        return fetched;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightByIdLoads.delete(trimmed);
    }
  })();

  inflightByIdLoads.set(trimmed, loadPromise);
  return loadPromise;
};

export const useWorkspaces = () => {
  const threadSession = useThreadSessionStore();

  const loadWorkspaces = async (force = false) => {
    if (loadedOnce.value && !force) return;
    const api = getOptionalElectronAPI();
    try {
      const listed = await api?.workspaces?.getVisible?.();
      workspaces.value = (Array.isArray(listed) ? listed : []).filter(
        workspace => !workspace.is_temporary
      );
      loadedOnce.value = true;

      const activeId = threadSession.selectedWorkspaceId?.trim() || '';
      if (activeId && !workspaces.value.some(workspace => workspace.id === activeId)) {
        const fetched = await api?.workspaces?.getById?.(activeId);
        if (fetched && !fetched.is_temporary) {
          resolvedWorkspacesById.value = {
            ...resolvedWorkspacesById.value,
            [activeId]: fetched,
          };
        }
      }
    } catch {
      workspaces.value = [];
    }
  };

  if (!workspacesUpdatedSubscribed) {
    const api = getOptionalElectronAPI();
    if (typeof api?.onWorkspacesUpdated === 'function') {
      workspacesUpdatedSubscribed = true;
      api.onWorkspacesUpdated(() => {
        void loadWorkspaces(true);
      });
    }
  }

  const selectedWorkspaceId = computed(() => threadSession.selectedWorkspaceId ?? null);

  if (!selectedIdWatcherInstalled) {
    selectedIdWatcherInstalled = true;
    watch(
      selectedWorkspaceId,
      nextId => {
        const trimmed = typeof nextId === 'string' ? nextId.trim() : '';
        if (!trimmed) return;
        const alreadyKnown =
          workspaces.value.some(workspace => workspace.id === trimmed) ||
          Boolean(resolvedWorkspacesById.value[trimmed]);
        if (!alreadyKnown) {
          void resolveWorkspaceById(trimmed);
        }
      },
      { immediate: true }
    );
  }

  const selectedWorkspace = computed(() => {
    const activeId = selectedWorkspaceId.value;
    if (!activeId) return null;
    return (
      workspaces.value.find(workspace => workspace.id === activeId) ??
      resolvedWorkspacesById.value[activeId] ??
      null
    );
  });

  const selectWorkspace = (workspaceId: string | null) => {
    void threadSession.setWorkspace(workspaceId?.trim() || null);
  };

  const pickDirectory = async (): Promise<Workspace | null> => {
    const api = getOptionalElectronAPI();
    if (!api?.workspaces?.pickDirectory) return null;
    isPicking.value = true;
    try {
      const picked = await api.workspaces.pickDirectory();
      if (!picked) return null;
      if (!workspaces.value.some(workspace => workspace.id === picked.id)) {
        workspaces.value = [...workspaces.value, picked];
      }
      selectWorkspace(picked.id);
      return picked;
    } catch {
      return null;
    } finally {
      isPicking.value = false;
    }
  };

  return {
    workspaces,
    selectedWorkspaceId,
    selectedWorkspace,
    isPicking,
    loadWorkspaces,
    selectWorkspace,
    pickDirectory,
  };
};
