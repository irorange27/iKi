import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface DirectoryEntry {
  readonly name: string;
  readonly path: string;
}

export interface DirectoryListing {
  readonly currentPath: string;
  readonly parentPath: string | null;
  readonly homePath: string;
  readonly entries: DirectoryEntry[];
}

const normalizeDirectoryPath = async (inputPath: string): Promise<string> => {
  const resolved = path.resolve(inputPath);
  try {
    return await fs.realpath(resolved);
  } catch {
    return resolved;
  }
};

/**
 * Lists subdirectories on the host for the Web in-app workspace directory picker
 * (equivalent to DSH's `directory-picker-browse` seam).
 */
export const listHostDirectories = async (
  requestedPath?: string,
  options?: { includeHidden?: boolean }
): Promise<DirectoryListing> => {
  const homePath = await normalizeDirectoryPath(os.homedir());
  const rawTarget = requestedPath?.trim()
    ? requestedPath.trim().replace(/^~(?=$|\/|\\)/, homePath)
    : homePath;
  const currentPath = await normalizeDirectoryPath(rawTarget);
  const stat = await fs.stat(currentPath);
  if (!stat.isDirectory()) {
    throw new Error(`Not a directory: ${currentPath}`);
  }

  const dirents = await fs.readdir(currentPath, { withFileTypes: true });
  const includeHidden = options?.includeHidden === true;
  const entries: DirectoryEntry[] = [];

  for (const dirent of dirents) {
    if (!includeHidden && dirent.name.startsWith('.')) continue;
    const entryPath = path.join(currentPath, dirent.name);
    if (dirent.isDirectory()) {
      entries.push({ name: dirent.name, path: entryPath });
      continue;
    }
    if (dirent.isSymbolicLink()) {
      try {
        const targetStat = await fs.stat(entryPath);
        if (targetStat.isDirectory()) {
          entries.push({ name: dirent.name, path: entryPath });
        }
      } catch {
        /* ignore broken symlinks */
      }
    }
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  const parent = path.dirname(currentPath);
  return {
    currentPath,
    parentPath: parent !== currentPath ? parent : null,
    homePath,
    entries,
  };
};
