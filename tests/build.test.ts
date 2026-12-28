import { afterAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildGame } from '../server/build';
import { ProjectRegistry } from '../server/registry';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'creeper-build-'));
const root = path.join(temp, 'game');
const dist = path.join(root, 'dist');
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const read = (file: string) => fs.readFileSync(path.join(dist, file), 'utf8');
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

test('a build has the player, scripts, scenes, prefabs and assets, and replaces only an earlier build', async () => {
  write('creeper.json', JSON.stringify({ name: 'Tiny "game"', assets: { dir: 'assets', url: '/assets' }, scripts: 'scripts', startScene: 'title' }));
  write('scenes/title.scene.json', '{"objects":[]}');
  write('scenes/main.scene.json', '{"objects":[]}');
  write('prefabs/Enemy.prefab.json', '{"objects":[{"name":"Enemy","isEmpty":true}]}');
  write('assets/sounds/a b.wav', 'RIFF');
  write('scripts/Hero.ts', "import { Script } from 'creeper';\nexport default class Hero extends Script { word = 'marker-of-hero'; }\n");
  const registry = new ProjectRegistry({ file: path.join(temp, 'projects.json'), template: path.resolve(import.meta.dir, '../template'), creeper: path.resolve(import.meta.dir, '..') });
  const folder = await registry.open(await registry.add(root));
  const modules = { add: () => {}, urlOf: (file: string) => file, check: async () => null };

  write('dist/mine.txt', 'keep');
  expect(buildGame(folder, modules)).rejects.toThrow('did not make');
  await Bun.sleep(20);
  fs.rmSync(dist, { recursive: true });

  const built = await buildGame(folder, modules);
  expect(built).toMatchObject({ folder: dist, scene: 'title' });
  expect(read('index.html')).toContain('src="./_app/');
  const code = fs.readdirSync(path.join(dist, '_app')).filter((f) => f.endsWith('.js')).map((f) => read(`_app/${f}`)).join('');
  expect(code).toContain('marker-of-hero');
  expect(JSON.parse(read('_app/prefabs.json'))).toHaveProperty('Enemy');
  expect(fs.existsSync(path.join(dist, '_app/scenes/main.json'))).toBe(true);
  expect(read('assets/sounds/a b.wav')).toBe('RIFF');
  expect(fs.readdirSync(path.join(root, '.creeper'))).not.toContain('build');

  expect([built.server, fs.existsSync(path.join(root, 'dist-server'))]).toEqual([null, false]);

  // A game that is played together also gets a server, of which nothing reaches the players
  write('prefabs/Net.prefab.json', '{"objects":[{"name":"Net","isEmpty":true,"components":{"NetworkManager":{}}}]}');
  write('scenes/main.scene.json', '{"objects":[{"name":"Net","prefab":"Net","isEmpty":true}]}');
  write('server/Match.ts', "import { ServerScript } from 'creeper';\nexport default class Match extends ServerScript { word = 'marker-of-server'; }\n");
  write('server/Key.ts', "import { ServerScript, env } from 'creeper';\nconst KEY = env.SECRET_WORD;\nconsole.log(`key: ${KEY}`);\nexport default class Key extends ServerScript {}\n");
  write('.env', 'SECRET_WORD=never-in-a-build');
  write('dist-server/server.mjs', 'old');
  write('dist-server/data/players/one.json', '{}');
  const online = await buildGame(folder, modules);
  expect(online.server).toBe(path.join(root, 'dist-server'));
  const bundle = fs.readFileSync(path.join(online.server!, 'server.mjs'), 'utf8');
  expect(bundle).toContain('marker-of-server');
  expect(bundle).not.toContain('never-in-a-build');
  const packages = [...bundle.matchAll(/^import .*?from "([^"]+)"/gm)].map((match) => match[1]!.replace('node:', '').split('/')[0]!);
  expect(packages.filter((name) => !['crypto', 'events', 'fs', 'http', 'module', 'net', 'os', 'path', 'url', 'util'].includes(name))).toEqual([]);
  expect(fs.existsSync(path.join(root, 'dist-server/data/players/one.json'))).toBe(true);
  const files = fs.readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.(js|json|html)$/.test(f.name));
  expect(files.some((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').includes('marker-of-server'))).toBe(false);

  // It reads the settings beside it before the scripts load, and runs with nothing but Node.js
  write('dist-server/.env', 'SECRET_WORD=beside-the-server');
  const running = Bun.spawn(['node', path.join(online.server!, 'server.mjs')], { cwd: temp, env: { ...process.env, PORT: '25673' }, stdout: 'pipe', stderr: 'pipe' });
  let said = '';
  const deadline = setTimeout(() => running.kill(), 10_000);
  for await (const part of running.stdout) if ((said += new TextDecoder().decode(part)).includes('server on port')) break;
  clearTimeout(deadline);
  running.kill();
  await running.exited;
  expect(said).toContain('key: beside-the-server');
  expect(said).toContain('server on port 25673');

  write('scripts/Hero.ts', 'export default class {');
  expect(await buildGame(folder, modules).catch((e: Error) => e.message)).toContain('Hero.ts');
  expect(read('index.html')).toContain('_app');
}, 60_000);
