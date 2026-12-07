import * as fs from 'node:fs/promises';
import path from 'node:path';
import { dialog, ipcMain } from 'electron';

import * as workspaceDb from '@iki/store/workspaces';
import {
  ensureWorkspaceForPath,
  getThreadWorkspaceSelection,
  resolveWorkspaceById,
} from '@iki/harness/workspaces/thread_workspace';

const AGENT_INSTRUCTIONS_FILE = 'IKI.md';

const AGENT_INSTRUCTIONS_TEMPLATE = [
  '# IKI',
  '',
  '<!-- Standing instructions for iKi. Edit this file to guide how iKi should behave in this project. -->',
  '',
  '## Behavior',
  '',
  '- (Add your guidelines here. Keep them concise and actionable.)',
  '',
  '## Boundaries',
  '',
  '- (Add boundaries or rules iKi should follow.)',
  '',
].join('\n');

let workspacesIpcRegistered = false;

export const registerWorkspacesIpc = (): void => {
  if (workspacesIpcRegistered) return;
  workspacesIpcRegistered = true;

  ipcMain.handle('workspaces:list', () => workspaceDb.getWorkspaces());
  ipcMain.handle('workspaces:getVisible', () => workspaceDb.getVisibleWorkspaces());
  ipcMain.handle('workspaces:getById', (_event, id: string) =>
    resolveWorkspaceById(String(id ?? ''))
  );
  ipcMain.handle('workspaces:pickDirectory', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choose workspace folder',
      buttonLabel: 'Use as Workspace',
    });

    if (result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
      return null;
    }

    return ensureWorkspaceForPath(result.filePaths[0]!, { showInList: true });
  });

  ipcMain.handle('workspaces:init-agent-instructions', async (_event, threadId: string) => {
    try {
      const selection = getThreadWorkspaceSelection(threadId);
      const workspacePath = selection?.workspace?.path;
      if (!workspacePath) {
        return { ok: false, error: 'No active workspace for this thread. Select a workspace first.' };
      }

      const filePath = path.join(workspacePath, AGENT_INSTRUCTIONS_FILE);

      try {
        await fs.access(filePath);
        return { ok: false, error: `${AGENT_INSTRUCTIONS_FILE} already exists. Edit it directly to customize instructions.` };
      } catch {
        /* empty: error is not actionable here */
      }

      await fs.writeFile(filePath, AGENT_INSTRUCTIONS_TEMPLATE, 'utf8');
      return { ok: true, path: filePath };
    } catch (error) {
      return {
        ok: false,
        error: `Failed to create ${AGENT_INSTRUCTIONS_FILE}: ${(error as Error).message}`,
      };
    }
  });
};
