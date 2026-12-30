import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Project } from '../src/domain/project';
import { HttpError } from './projectFiles';

/** A folder with this file is a project. */
export const CONFIG_FILE = 'creeper.json';

const base = { label: z.string() };
const fieldSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('boolean'), default: z.boolean() }),
  z.strictObject({ ...base, type: z.literal('number'), default: z.number(), min: z.number().optional(), max: z.number().optional(), step: z.number().optional() }),
  z.strictObject({ ...base, type: z.literal('vec3'), default: z.tuple([z.number(), z.number(), z.number()]), min: z.number().optional(), step: z.number().optional() }),
  z.strictObject({ ...base, type: z.literal('text'), default: z.string() }),
  z.strictObject({ ...base, type: z.literal('image'), default: z.string() }),
  z.strictObject({ ...base, type: z.literal('sound'), default: z.string() }),
  z.strictObject({ ...base, type: z.literal('font'), default: z.string() }),
  z.strictObject({ ...base, type: z.literal('color'), default: z.string().regex(/^#[0-9a-f]{6}$/i) }),
  z.strictObject({ ...base, type: z.literal('select'), default: z.string(), options: z.array(z.string()).min(1) }),
]);
const fields = z.record(z.string(), fieldSchema);

const configSchema = z.strictObject({
  name: z.string().min(1),
  /** Folders are relative to the config file. */
  scenesDir: z.string().default('scenes'),
  sceneSuffix: z.string().default('.scene.json'),
  prefabsDir: z.string().default('prefabs'),
  /** The scene a built game begins with. */
  startScene: z.string().optional(),
  assets: z.strictObject({
    dir: z.string(),
    /** How scene files spell the folder, e.g. `/models`. */
    url: z.string().regex(/^\/.*[^/]$/),
    /** Subfolder that receives imported files. */
    importDir: z.string().default('imported'),
  }),
  /** Folder of the script components, when the game uses them. */
  scripts: z.string().optional(),
  tags: z.array(z.string()).default(['Untagged']),
  layers: z.array(z.string()).default(['Default']),
  components: z.record(z.string(), z.strictObject({ label: z.string(), gizmo: z.enum(['box', 'sphere', 'capsule', 'marker']).optional(), fields })).default({}),
  settings: z.record(z.string(), z.strictObject({ label: z.string(), fields })).default({}),
  previews: z.record(z.string(), z.strictObject({ module: z.string(), export: z.string() })).default({}),
  /** Written when a package is installed. */
  packages: z.record(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), z.strictObject({ url: z.string(), commit: z.string() })).default({}),
});

export interface ProjectFolder {
  readonly id: string;
  readonly root: string;
  readonly scenesDir: string;
  readonly sceneSuffix: string;
  readonly prefabsDir: string;
  readonly startScene: string | null;
  readonly assetsDir: string;
  readonly assetsUrl: string;
  readonly importDir: string;
  readonly scriptsDir: string | null;
  /** The part the browser may know. */
  readonly project: Project;
}

/** Read the config of the project in a folder. */
export async function loadProject(id: string, root: string): Promise<ProjectFolder> {
  const text = await fs.readFile(path.join(root, CONFIG_FILE), 'utf8').catch(() => {
    throw new HttpError(404, `There is no ${CONFIG_FILE} in ${root}`);
  });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new HttpError(422, `${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`);
  }
  const parsed = configSchema.safeParse(json);
  if (!parsed.success) throw new HttpError(422, `${CONFIG_FILE}: ${z.prettifyError(parsed.error)}`);
  const config = parsed.data;
  return {
    id,
    root,
    scenesDir: path.resolve(root, config.scenesDir),
    sceneSuffix: config.sceneSuffix,
    prefabsDir: path.resolve(root, config.prefabsDir),
    startScene: config.startScene ?? null,
    assetsDir: path.resolve(root, config.assets.dir),
    assetsUrl: config.assets.url,
    importDir: config.assets.importDir,
    scriptsDir: config.scripts === undefined ? null : path.resolve(root, config.scripts),
    project: {
      id,
      name: config.name,
      tags: config.tags,
      layers: config.layers,
      components: config.components,
      settings: config.settings,
      packages: config.packages,
      previews: Object.fromEntries(Object.entries(config.previews).map(([type, preview]) => [type, {
        url: `/@fs/${path.resolve(root, preview.module).replaceAll('\\', '/').replace(/^\//, '')}`,
        export: preview.export,
      }])),
    },
  };
}
