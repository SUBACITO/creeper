import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isImage } from '../src/domain/project';
import { HttpError, ProjectFiles } from './projectFiles';
import { listFolders } from './folders';
import { ProjectTree } from './projectTree';
import type { ProjectRegistry } from './registry';
import { ProjectScripts, type ScriptModules } from './scripts';

const MAX_JSON = 16 * 1024 * 1024;
const MAX_MODEL = 256 * 1024 * 1024;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The API writes to disk: only pages served from this machine may use it. */
function assertLocal(req: IncomingMessage): void {
  const isLocal = (origin: string) => URL.canParse(origin) && LOCAL_HOSTS.has(new URL(origin).hostname);
  const { host, origin } = req.headers;
  if (!host || !isLocal(`http://${host}`) || (origin && !isLocal(origin))) throw new HttpError(403, 'Only available on this machine');
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'File is too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  // A JSON content type forces other websites through a CORS preflight, which is never granted
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Expected JSON');
  try {
    const body: unknown = JSON.parse((await readBody(req, MAX_JSON)).toString('utf8'));
    if (typeof body === 'object' && body !== null) return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
  }
  throw new HttpError(400, 'Invalid JSON');
}

const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `Missing ${what}`);
  return value.trim();
};

export function createApi(registry: ProjectRegistry, modules: ScriptModules) {
  /** Requests about the project list. Their names are never used as project ids. */
  async function routeList(request: string, req: IncomingMessage, url: URL): Promise<unknown> {
    switch (request) {
      case 'GET ': return registry.list();
      case 'GET folders': return listFolders(url.searchParams.get('path') ?? '');
      case 'POST add': return { id: await registry.add(text((await readJson(req)).path, 'folder')) };
      case 'POST new': {
        const { name, location } = await readJson(req);
        return { id: await registry.create(text(name, 'name'), text(location, 'location')) };
      }
      default: return undefined;
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    assertLocal(req);
    const url = new URL(req.url ?? '/', 'http://localhost');
    let parts: string[];
    try {
      parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, 'Invalid URL');
    }
    const [projectId = '', resource, ...rest] = parts;
    if (resource === undefined) {
      const result = await routeList(`${req.method} ${projectId}`, req, url);
      if (result !== undefined) return result;
      if (req.method === 'DELETE') return registry.forget(projectId);
      if (req.method === 'GET') {
        const folder = await registry.open(projectId);
        modules.add(folder);
        return folder.project;
      }
    }
    let folder = registry.opened(projectId);
    if (!folder) {
      // The server restarted while the project was open in the browser
      folder = await registry.open(projectId);
      modules.add(folder);
    }
    const project = new ProjectFiles(folder);
    const projectScripts = new ProjectScripts(folder, modules);
    const tree = new ProjectTree(folder);
    const name = rest[0] ?? '';
    const assetUrl = url.searchParams.get('url') ?? '';

    switch (`${req.method} ${resource}${rest.length ? '/*' : ''}`) {
      case 'GET scenes': return project.listScenes();
      case 'GET scenes/*': return project.readScene(name);
      case 'POST scenes/*': return project.createScene(name);
      case 'PUT scenes/*': {
        const { data, revision } = await readJson(req);
        if (typeof data !== 'object' || data === null || (typeof revision !== 'string' && revision !== null)) throw new HttpError(400, 'Invalid scene');
        return { revision: await project.writeScene(name, data, revision) };
      }
      case 'GET assets': return project.listAssets();
      case 'POST assets': return project.importAsset(
        url.searchParams.get('name') ?? '', await readBody(req, MAX_MODEL), tree.locate(url.searchParams.get('folder') ?? ''),
      );
      case 'DELETE assets': return project.deleteAsset(assetUrl);
      case 'GET asset-usage': return project.findAssetUsage(assetUrl);
      case 'GET tree': return tree.list();
      case 'GET location': return { file: tree.locate(url.searchParams.get('path') ?? '') };
      case 'POST folders': {
        const { parent, name: folderName } = await readJson(req);
        return tree.createFolder(typeof parent === 'string' ? parent : '', text(folderName, 'name'));
      }
      case 'GET scripts': return projectScripts.list();
      case 'GET scripts/*': return projectScripts.check(name);
      case 'POST scripts/*': return projectScripts.create(name);
      case 'GET files/*': {
        const file = project.assetPath(rest.join('/'));
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile()) throw new HttpError(404, 'File not found');
        res.writeHead(200, { 'Content-Length': stat.size, 'Cache-Control': 'no-cache', 'Content-Type': isImage(file) ? `image/${path.extname(file).slice(1).toLowerCase().replace('jpg', 'jpeg')}` : 'application/octet-stream' });
        createReadStream(file).on('error', () => res.destroy()).pipe(res);
        return res;
      }
      default: throw new HttpError(404, 'Unknown request');
    }
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const result = await route(req, res);
      if (result === res) return;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result ?? null));
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('[api]', error);
      const status = error instanceof HttpError ? error.status : 500;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Request failed' }));
    }
  };
}
