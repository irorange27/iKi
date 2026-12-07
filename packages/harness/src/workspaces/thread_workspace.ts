import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import * as chatThreadDb from '@iki/store/chat_thread';
import * as workspaceDb from '@iki/store/workspaces';
import type { Workspace } from '@iki/core/types/chat';
import { getUserDataPath } from '@iki/core/platform';
import { createPrefixedId } from '@iki/core/utils/id';
import { resolveThreadWorkMode } from './thread_mode';

export type ThreadWorkspaceSelection = {
  threadId: string;
  workspaceId: string | null;
  workspace: Workspace | null;
};

export const parseStoredWorkspaceSelection = (
  stored: string | null | undefined
): ThreadWorkspaceSelection | null | undefined => {
  if (typeof stored !== 'string' || !stored.trim()) return undefined;
  try {
    const parsed = JSON.parse(stored);
    if (parsed === null) return null;
    if (typeof parsed !== 'object') return undefined;
    return parsed as ThreadWorkspaceSelection;
  } catch {
    return undefined;
  }
};

const THREAD_WORKSPACES_DIR = 'thread-workspaces';
const BRAIN_DIR = 'brain';

const normalizeThreadId = (threadId?: string | null): string => {
  if (typeof threadId !== 'string') return '';
  return threadId.trim();
};

const normalizeWorkspaceId = (workspaceId: unknown): string | null => {
  if (typeof workspaceId !== 'string') return null;
  const trimmed = workspaceId.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const toThreadWorkspaceId = (threadId: string): string =>
  `workspace_thread_${threadId.replace(/[^a-zA-Z0-9_-]+/g, '_')}`;

const getThreadWorkspacePath = (threadId: string): string =>
  path.join(getUserDataPath(), THREAD_WORKSPACES_DIR, threadId);

const getBrainPath = (): string => path.join(getUserDataPath(), BRAIN_DIR);

const getThreadWorkspaceName = (threadId: string, title: unknown): string => {
  const trimmedTitle = typeof title === 'string' ? title.trim() : '';
  return trimmedTitle ? `${trimmedTitle} Scratch` : `Thread ${threadId} Scratch`;
};

const ensureThreadWorkspaceRecord = (threadId: string): Workspace | null => {
  const thread = chatThreadDb.getChatThread(threadId);

  const configuredWorkspaceId = normalizeWorkspaceId(thread?.workspace_id);
  if (configuredWorkspaceId) {
    const existingWorkspace = workspaceDb.getWorkspace(configuredWorkspaceId);
    if (existingWorkspace) return existingWorkspace;
  }

  if (!thread || resolveThreadWorkMode(thread) !== 'work') return null;

  const workspacePath = getThreadWorkspacePath(threadId);
  fs.mkdirSync(workspacePath, { recursive: true });

  const existingByPath = workspaceDb.getWorkspaceByPath(workspacePath);
  if (existingByPath) {
    workspaceDb.updateWorkspace(existingByPath.id, {
      name: getThreadWorkspaceName(threadId, thread?.title),
      is_temporary: true,
      show_in_list: false,
    });
    if (thread && configuredWorkspaceId !== existingByPath.id) {
      chatThreadDb.updateChatThread(threadId, { workspace_id: existingByPath.id });
    }
    return workspaceDb.getWorkspace(existingByPath.id);
  }

  const workspaceId = toThreadWorkspaceId(threadId);
  workspaceDb.addWorkspace({
    id: workspaceId,
    path: workspacePath,
    name: getThreadWorkspaceName(threadId, thread?.title),
    is_temporary: true,
    show_in_list: false,
  });
  if (thread) {
    chatThreadDb.updateChatThread(threadId, { workspace_id: workspaceId });
  }
  return workspaceDb.getWorkspace(workspaceId);
};

export const getThreadWorkspaceSelection = (
  threadId?: string | null
): ThreadWorkspaceSelection | null => {
  const normalizedThreadId = normalizeThreadId(threadId);
  if (!normalizedThreadId) return null;

  const thread = chatThreadDb.getChatThread(normalizedThreadId);
  if (!thread) return null;

  const workspaceId = normalizeWorkspaceId(thread.workspace_id);
  const workspace = workspaceId ? workspaceDb.getWorkspace(workspaceId) : null;

  return {
    threadId: normalizedThreadId,
    workspaceId,
    workspace,
  };
};

export const ensureThreadWorkspaceSelection = (
  threadId?: string | null
): ThreadWorkspaceSelection | null => {
  const normalizedThreadId = normalizeThreadId(threadId);
  if (!normalizedThreadId) return null;

  const workspace = ensureThreadWorkspaceRecord(normalizedThreadId);
  const workspaceId = normalizeWorkspaceId(workspace?.id);

  return {
    threadId: normalizedThreadId,
    workspaceId,
    workspace: workspaceId ? workspace : null,
  };
};

export const resolveThreadWorkspaceSelectionSnapshot = (
  threadId?: string | null
): ThreadWorkspaceSelection | null =>
  ensureThreadWorkspaceSelection(threadId) ?? getThreadWorkspaceSelection(threadId);

export const buildWorkspaceSystemMessageForSelection = (
  selection: ThreadWorkspaceSelection | null | undefined
): string => {
  if (!selection?.threadId || !selection.workspaceId) {
    return (
      'No workspace is selected for this conversation. Do not use filesystem or shell tools ' +
      'until the user selects a workspace in the composer.'
    );
  }

  if (!selection.workspace) {
    return (
      `This conversation is scoped to workspace "${selection.workspaceId}", ` +
      'but that workspace record is unavailable. Ask the user to reselect a workspace before using filesystem or shell tools.'
    );
  }

  const workspacePath =
    typeof selection.workspace.path === 'string' ? selection.workspace.path.trim() : '';
  const workspaceName =
    typeof selection.workspace.name === 'string' ? selection.workspace.name.trim() : '';

  if (!workspacePath) {
    return (
      `This conversation is scoped to workspace "${selection.workspaceId}", ` +
      'but its root path is empty. Ask the user to reselect a workspace before using filesystem or shell tools.'
    );
  }

  const workspaceLabel = workspaceName || selection.workspaceId;
  const brainPath = getBrainPath();
  fs.mkdirSync(brainPath, { recursive: true });
  return (
    `Current workspace: ${workspaceLabel} (${workspacePath}). ` +
    'Prefer relative paths from this root, default shell work to this directory, and do not operate outside it unless the user explicitly changes workspace. ' +
    `Additional writable app data root: ${brainPath} (addressable as brain/). Use it for notes and files that should outlive this workspace.`
  );
};

export const buildThreadWorkspaceSystemMessage = (threadId?: string | null): string =>
  buildWorkspaceSystemMessageForSelection(
    ensureThreadWorkspaceSelection(threadId) ?? getThreadWorkspaceSelection(threadId)
  );

export type EnsureWorkspaceOptions = {
  /** Whether to show this workspace in the UI workspace list (default: true). */
  showInList?: boolean;
  /** Throw if the path does not exist or is not a directory (default: false). */
  requireDirectory?: boolean;
};

const canonicalizeWorkspacePath = (rawPath: string): string => {
  const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!trimmed) {
    throw new Error('Workspace path is required');
  }
  const expanded = trimmed.replace(/^~(?=$|\/|\\)/, os.homedir());
  const resolved = path.resolve(expanded);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
};

export const resolveWorkspaceById = (workspaceId: string): Workspace | null => {
  const normalized = normalizeWorkspaceId(workspaceId);
  if (!normalized) return null;
  return workspaceDb.getWorkspace(normalized);
};

export const ensureWorkspaceForPath = (
  rawPath: string,
  options?: EnsureWorkspaceOptions
): Workspace => {
  const normalizedPath = canonicalizeWorkspacePath(rawPath);
  if (options?.requireDirectory) {
    const stat = fs.statSync(normalizedPath);
    if (!stat.isDirectory()) {
      throw new Error(`Not a directory: ${normalizedPath}`);
    }
  } else if (fs.existsSync(normalizedPath)) {
    const stat = fs.statSync(normalizedPath);
    if (!stat.isDirectory()) {
      throw new Error(`Not a directory: ${normalizedPath}`);
    }
  }

  const showInList = options?.showInList ?? true;
  let existing = workspaceDb.getWorkspaceByPath(normalizedPath);
  if (!existing) {
    for (const candidate of workspaceDb.getWorkspaces()) {
      if (!candidate.path) continue;
      try {
        if (canonicalizeWorkspacePath(candidate.path) === normalizedPath) {
          existing = candidate;
          break;
        }
      } catch {
        // Ignore malformed persisted paths.
      }
    }
  }

  if (existing) {
    if (showInList && !existing.show_in_list) {
      workspaceDb.updateWorkspace(existing.id, { show_in_list: true });
      return workspaceDb.getWorkspace(existing.id) ?? { ...existing, show_in_list: true };
    }
    return existing;
  }

  const workspaceId = createPrefixedId('workspace');
  const workspaceName = path.basename(normalizedPath) || normalizedPath;
  workspaceDb.addWorkspace({
    id: workspaceId,
    path: normalizedPath,
    name: workspaceName,
    is_temporary: false,
    show_in_list: showInList,
  });
  const created = workspaceDb.getWorkspace(workspaceId);
  if (!created) {
    throw new Error(`Failed to persist workspace for path: ${normalizedPath}`);
  }
  return created;
};

export const bindThreadWorkspace = (
  threadId: string,
  rawPath: string,
  options?: EnsureWorkspaceOptions
): ThreadWorkspaceSelection => {
  const normalizedThreadId = normalizeThreadId(threadId);
  if (!normalizedThreadId) {
    throw new Error('Thread ID is required to bind a workspace');
  }
  const workspace = ensureWorkspaceForPath(rawPath, options);
  const thread = chatThreadDb.getChatThread(normalizedThreadId);
  if (thread) {
    const currentId = normalizeWorkspaceId(thread.workspace_id);
    if (currentId !== workspace.id || thread.work_mode !== 'work') {
      chatThreadDb.updateChatThread(normalizedThreadId, {
        workspace_id: workspace.id,
        work_mode: 'work',
      });
    }
  }
  return {
    threadId: normalizedThreadId,
    workspaceId: workspace.id,
    workspace,
  };
};
