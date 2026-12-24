import type { ComponentSchema, ObjectSchema } from './schema';

/** Shows a component through a module of the game itself (e.g. a map built in code). */
export interface PreviewModule {
  readonly url: string;
  readonly export: string;
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly layers: readonly string[];
  readonly components: Readonly<Record<string, ComponentSchema>>;
  readonly settings: Readonly<Record<string, ObjectSchema>>;
  readonly previews: Readonly<Record<string, PreviewModule>>;
}

/** An entry of the project list. */
export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  /** Folder on disk. */
  readonly path: string;
  /** Milliseconds since 1970. */
  readonly lastOpened: number;
  /** Why it cannot be opened. */
  readonly error: string | null;
}

export interface ProjectList {
  /** Last opened first. */
  readonly projects: readonly ProjectSummary[];
  /** Folder offered for a new project. */
  readonly location: string;
}

/** What the folder picker shows. */
export interface FolderListing {
  /** Empty for the list of drives. */
  readonly path: string;
  readonly parent: string | null;
  readonly folders: readonly { readonly name: string; readonly path: string; readonly isProject: boolean }[];
}

/** Pictures a browser and three.js can show. */
export const isImage = (file: string): boolean => /\.(png|jpe?g|webp)$/i.test(file);

/** A model or picture. */
export interface Asset {
  /** URL as the game and the scene files spell it, e.g. `/models/tree.glb`. */
  readonly url: string;
  readonly name: string;
  readonly folder: string;
  readonly size: number;
}

/** A file or folder of a project. */
export interface ProjectEntry {
  /** Relative to the project, with `/`. */
  readonly path: string;
  readonly kind: 'folder' | 'scene' | 'script' | 'model' | 'image' | 'file';
  /** Name of the scene or script, or URL of the model or picture. */
  readonly ref: string | null;
  readonly size: number;
}

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Path of the folder something is in; '' is the project itself. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
