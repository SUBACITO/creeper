import { ConflictError, type LoadedScene, type ProjectGateway } from '../../application/ports';
import type { Asset, BuiltGame, FolderListing, Project, ProjectEntry, ProjectList } from '../../domain/project';
import type { SceneDocument } from '../../domain/scene';
import { parseScene, serializeScene } from '../format/sceneFormat';

const API = '/api/projects';

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(API + path, init);
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return body as T;
  const message = (body as { error?: string } | null)?.error ?? `Request failed (${response.status})`;
  throw response.status === 409 ? new ConflictError(message) : new Error(message);
}

const enc = encodeURIComponent;

/** Vite finds the code editor that is running. */
export async function openInCodeEditor(file: string): Promise<void> {
  const response = await fetch(`/__open-in-editor?file=${enc(file)}`);
  if (!response.ok) throw new Error(`open ${file} yourself`);
}

const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

/** Address of a model file, given the URL scene files use. */
export function assetHref(project: Project, assets: readonly Asset[], url: string): string | null {
  const asset = assets.find((a) => a.url === url);
  if (!asset) return null;
  const file = url.split('/').at(-1)!;
  const segments = [...asset.folder.split('/').filter(Boolean), file];
  return `${API}/${enc(project.id)}/files/${segments.map(enc).join('/')}`;
}

interface SceneFile {
  readonly data: unknown;
  readonly revision: string;
}

export class HttpProjectGateway implements ProjectGateway {
  constructor(private readonly newId: () => string = () => crypto.randomUUID()) {}

  listProjects = () => request<ProjectList>('');
  openProject = (id: string) => request<Project>(`/${enc(id)}`);
  listFolders = (path: string) => request<FolderListing>(`/folders?path=${enc(path)}`);
  createProject = async (name: string, location: string) => (await request<{ id: string }>('/new', json('POST', { name, location }))).id;
  addProject = async (path: string) => (await request<{ id: string }>('/add', json('POST', { path }))).id;
  listScenes = (id: string) => request<string[]>(`/${enc(id)}/scenes`);
  listAssets = (id: string) => request<Asset[]>(`/${enc(id)}/assets`);
  listFiles = (id: string) => request<ProjectEntry[]>(`/${enc(id)}/tree`);
  findAssetUsage = (id: string, url: string) => request<string[]>(`/${enc(id)}/asset-usage?url=${enc(url)}`);

  installPackage = (id: string, url: string) => request<Project>(`/${enc(id)}/packages`, json('POST', { url }));
  removePackage = (id: string, name: string) => request<Project>(`/${enc(id)}/packages/${enc(name)}`, { method: 'DELETE' });

  build = (id: string) => request<BuiltGame>(`/${enc(id)}/build`, { method: 'POST' });

  async loadScene(id: string, name: string): Promise<LoadedScene> {
    const { data, revision } = await request<SceneFile>(`/${enc(id)}/scenes/${enc(name)}`);
    return { scene: parseScene(data, name, this.newId), revision };
  }

  async loadPrefab(id: string, name: string): Promise<LoadedScene> {
    return this.readPrefab(name, await request<SceneFile>(`/${enc(id)}/prefabs/${enc(name)}`));
  }

  async loadPrefabs(id: string): Promise<LoadedScene[]> {
    const files = await request<(SceneFile & { name: string })[]>(`/${enc(id)}/prefabs`);
    return files.map((file) => this.readPrefab(file.name, file));
  }

  private readPrefab(name: string, { data, revision }: SceneFile): LoadedScene {
    return { scene: { ...parseScene(data, name, this.newId), prefab: true }, revision };
  }

  async createPrefab(id: string, prefab: SceneDocument): Promise<void> {
    await request(`/${enc(id)}/prefabs/${enc(prefab.name)}`, json('POST', { data: serializeScene(prefab) }));
  }

  async saveScene(id: string, scene: SceneDocument, revision: string | null): Promise<string> {
    const saved = await request<{ revision: string }>(`/${enc(id)}/${scene.prefab ? 'prefabs' : 'scenes'}/${enc(scene.name)}`, json('PUT', { data: serializeScene(scene), revision }));
    return saved.revision;
  }

  async forgetProject(id: string): Promise<void> {
    await request(`/${enc(id)}`, { method: 'DELETE' });
  }

  async createScene(id: string, name: string): Promise<void> {
    await request(`/${enc(id)}/scenes/${enc(name)}`, { method: 'POST' });
  }

  async createFolder(id: string, parent: string, name: string): Promise<void> {
    await request(`/${enc(id)}/folders`, json('POST', { parent, name }));
  }

  async openFile(id: string, path: string): Promise<void> {
    const { file } = await request<{ file: string }>(`/${enc(id)}/location?path=${enc(path)}`);
    await openInCodeEditor(file);
  }

  importAsset(id: string, file: File, folder: string): Promise<Asset> {
    return request(`/${enc(id)}/assets?name=${enc(file.name)}&folder=${enc(folder)}`, { method: 'POST', body: file });
  }

  async deleteAsset(id: string, url: string): Promise<void> {
    await request(`/${enc(id)}/assets?url=${enc(url)}`, { method: 'DELETE' });
  }
}
