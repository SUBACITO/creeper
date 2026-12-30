import type { ComponentSchema, ObjectSchema } from './schema';

/** Shows a component through a module of the game itself (e.g. a map built in code). */
export interface PreviewModule {
  readonly url: string;
  readonly export: string;
}

/** Models, prefabs and scripts that came from a git repository. */
export interface InstalledPackage {
  /** Link of the repository, with `#` and a branch or tag when one was chosen. */
  readonly url: string;
  readonly commit: string;
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly layers: readonly string[];
  readonly components: Readonly<Record<string, ComponentSchema>>;
  readonly settings: Readonly<Record<string, ObjectSchema>>;
  readonly previews: Readonly<Record<string, PreviewModule>>;
  /** By name. */
  readonly packages: Readonly<Record<string, InstalledPackage>>;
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

/** Sounds every browser can play. */
export const isSound = (file: string): boolean => /\.(mp3|ogg|wav)$/i.test(file);

/** Fonts every browser can show. */
export const isFont = (file: string): boolean => /\.(ttf|otf|woff2?)$/i.test(file);

/** What a file that scenes can use is. */
export const assetKind = (file: string): 'image' | 'sound' | 'font' | 'model' | null =>
  isImage(file) ? 'image' : isSound(file) ? 'sound' : isFont(file) ? 'font' : /\.(glb|gltf)$/i.test(file) ? 'model' : null;

/** A model, picture, sound or font. */
export interface Asset {
  /** URL as the game and the scene files spell it, e.g. `/models/tree.glb`. */
  readonly url: string;
  readonly name: string;
  readonly folder: string;
  readonly size: number;
}

/** A game that is ready to put on a web server. */
export interface BuiltGame {
  /** Folder on disk. */
  readonly folder: string;
  /** Where it can be tried on this computer. */
  readonly url: string;
  readonly size: number;
  /** The scene it starts with. */
  readonly scene: string;
  /** Folder of its server, for a game that is played together. */
  readonly server: string | null;
}

/** A file or folder of a project. */
export interface ProjectEntry {
  /** Relative to the project, with `/`. */
  readonly path: string;
  readonly kind: 'folder' | 'scene' | 'prefab' | 'script' | 'model' | 'image' | 'sound' | 'font' | 'file';
  /** Name of the scene, prefab or script, or URL of the model, picture, sound or font. */
  readonly ref: string | null;
  readonly size: number;
}

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Path of the folder something is in; '' is the project itself. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
