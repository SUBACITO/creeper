import fs from 'node:fs/promises';
import path from 'node:path';
import type { FolderListing } from '../src/domain/project';
import { HttpError } from './projectFiles';
import { CONFIG_FILE } from './projects';

const exists = (file: string) => fs.access(file).then(() => true, () => false);

async function listDrives(): Promise<FolderListing> {
  const letters = [...'CDEFGHIJKLMNOPQRSTUVWXYZAB'].map((letter) => `${letter}:\\`);
  const found = await Promise.all(letters.map(exists));
  const folders = letters.filter((_, i) => found[i]).map((drive) => ({ name: drive, path: drive, isProject: false }));
  return { path: '', parent: null, folders };
}

/** Folders inside a folder. An empty path gives the drives on Windows, and `/` elsewhere. */
export async function listFolders(folder: string): Promise<FolderListing> {
  const windows = process.platform === 'win32';
  if (!folder && windows) return listDrives();
  const dir = path.resolve(folder || '/');
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => {
    throw new HttpError(404, `Cannot read the folder ${dir}`);
  });
  const names = entries.filter((e) => e.isDirectory() && !/^[.$]|^(node_modules|System Volume Information)$/.test(e.name)).map((e) => e.name);
  const up = path.dirname(dir);
  return {
    path: dir,
    parent: up !== dir ? up : windows ? '' : null,
    folders: await Promise.all(names.sort((a, b) => a.localeCompare(b)).map(async (name) => {
      const inside = path.join(dir, name);
      return { name, path: inside, isProject: await exists(path.join(inside, CONFIG_FILE)) };
    })),
  };
}
