import { afterAll, beforeAll, expect, test } from 'bun:test';
import { NETWORK_MANAGER_DEFAULTS, NETWORK_OBJECT_DEFAULTS, NETWORK_TRANSFORM_DEFAULTS, Script, ServerScript, createGame, env, type Game, type SceneData, type ServerClass, type ServerPlayer } from 'creeper';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AnimationClip, NumberKeyframeTrack, Object3D } from 'three';
import { colyseus } from '../net/client';
import { makeNetGame, type NetGame } from '../net/game';
import { loadNetGame } from '../net/project';
import { readEnv } from '../net/env';
import { MemoryStore, fileStore } from '../net/store';
import { startNetServer } from '../net/server';
import { NETWORK_SCHEMAS } from '../src/domain/net';
import { createDefaults } from '../src/domain/schema';

test('the Inspector and the game agree on what a missing value is', () => {
  expect(createDefaults(NETWORK_SCHEMAS.NetworkManager!) as unknown).toEqual(NETWORK_MANAGER_DEFAULTS);
  expect(createDefaults(NETWORK_SCHEMAS.NetworkObject!) as unknown).toEqual(NETWORK_OBJECT_DEFAULTS);
  expect(createDefaults(NETWORK_SCHEMAS.NetworkTransform!) as unknown).toEqual(NETWORK_TRANSFORM_DEFAULTS);
});

/** The server side of the test game. */
class Rules extends ServerScript {
  static override maxSpeed = 10;
  static override limits = { knock: 1 };
  knock() { this.vars.knocks = (this.vars.knocks ?? 0) + 1; }
  leaveMe(player: ServerPlayer) { this.kick(player); }
  override onStart() {
    this.vars.round = 1;
    this.spawn('Coin', 2, 0, 0);
  }
  override onJoin(player: ServerPlayer) { this.vars.joined = `${this.vars.joined ?? ''}${player.name};`; }
  damage(player: ServerPlayer, id: string) {
    const target = this.object(id);
    if (!target) return;
    target.vars.hp = (target.vars.hp ?? 100) - 10;
    this.send('hurt', { by: player.name }, target.owner);
  }
  teleport(player: ServerPlayer) { this.objectOf(player)!.setPosition(50, 0, 0); }
  collect(_: ServerPlayer, id: string) { this.object(id)?.destroy(); }
  broken() { throw new Error('oops'); }
}

/** The same, but players only see what is near. */
class Near extends ServerScript {
  static override maxSpeed = 0;
  static override viewDistance = 20;
}

/** Remembers players, and moves a guard of its own. */
class Town extends ServerScript {
  static override login = true;
  override async onJoin(player: ServerPlayer) {
    player.data.visits = (player.data.visits ?? 0) + 1;
    this.vars[player.name] = player.data.visits;
    this.vars.total = await this.store.change('visits', (n = 0) => n + 1);
  }
  override async onLeave(player: ServerPlayer) {
    await Bun.sleep(100);
    player.data.left = true;
  }
  ask(player: ServerPlayer) { this.send('data', player.data, player); }
}

/** A backend of the developer: it checks tokens and keeps the players. */
const backend = { saves: {} as Record<string, unknown>, down: false, failing: 0, writes: 0 };
const api = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) {
  const [, what, id] = new URL(request.url).pathname.split('/') as [string, string, string];
  if (backend.down || request.headers.get('authorization') !== 'Bearer test-key') return new Response('no', { status: 500 });
  if (what === 'me') return Response.json({ 'token-an': { id: 7, name: 'An' } }[id] ?? null);
  if (request.method === 'GET') return Response.json(backend.saves[id] ?? null);
  if (backend.failing-- > 0) return new Response('busy', { status: 503 });
  backend.writes++;
  backend.saves[id] = await request.json();
  return new Response();
} });
async function ask(path: string, options: RequestInit = {}) {
  const response = await fetch(`${env.TEST_BACKEND}/${path}`, { ...options, headers: { Authorization: 'Bearer test-key' } });
  if (!response.ok) throw new Error(`backend: ${response.status}`);
  return response;
}
class Hosted extends ServerScript {
  static override login = true;
  static override async auth(token: string) { return (await ask(`me/${token}`)).json(); }
  static override async load(id: string) { return (await ask(`players/${id}`)).json(); }
  static override save(id: string, data: object) { return ask(`players/${id}`, { method: 'PUT', body: JSON.stringify(data) }); }
  override onJoin(player: ServerPlayer) {
    player.data.gold = (player.data.gold ?? 0) + 5;
    this.vars.gold = player.data.gold;
    this.vars.account = player.account;
  }
}

class Guards extends ServerScript {
  override onStart() { this.spawn('Guard', 1, 0, 1); }
  private get guard() { return this.objects.find((o) => o.prefab === 'Guard')!; }
  turn() {
    this.guard.setRotation(0, Math.PI / 2, 0);
    this.vars.turned = this.guard.rotation.y;
  }
  strike() { this.guard.animator.play('Strike'); }
  run(_: ServerPlayer, on: boolean) { this.guard.animator.set('run', on); }
  spin(player: ServerPlayer) {
    this.objectOf(player)!.setRotation(0, 1, 0);
    this.objectOf(player)!.animator.play('Strike');
  }
}

class Small extends ServerScript { static override maxPlayers = 1; }

const PORT = 25671;
const url = `ws://127.0.0.1:${PORT}`;
let server: Awaited<ReturnType<typeof startNetServer>>;
beforeAll(async () => {
  const scripts: Record<string, ServerClass[]> = { rules: [Rules], far: [Near], plain: [], small: [Small], town: [Town], guards: [Guards], hosted: [Hosted] };
  process.env.TEST_BACKEND = api.url.origin;
  const made = new Map(Object.entries(scripts).map(([name, classes]): [string, NetGame] =>
    [name, makeNetGame({ name, start: 'main', scenes: { main: scene, beach: scene }, prefabs }, classes, new MemoryStore())]));
  const game = async (name: string) => made.get(name) ?? null;
  server = await startNetServer(PORT, '127.0.0.1', { game });
});
afterAll(async () => { await server.close(); await api.stop(true); });

const errors: string[] = [];
const spawned: string[] = [];
const heardOf: string[] = [];
class Hero extends Script {
  override onNetworkSpawn() { spawned.push(this.object.name); }
  override onConnection(status: string, reason: string) { heardOf.push(reason ? `${status}: ${reason}` : status); }
}

const scene: SceneData = { objects: [
  { name: 'Network', isEmpty: true, position: [5, 0, 5], components: { NetworkManager: { server: url, playerPrefab: 'Hero', autoJoin: false } } },
  { name: 'Door', isEmpty: true, components: { NetworkObject: {}, NetworkTransform: {} } },
  { name: 'Yard', isEmpty: true },
  { name: 'Gate', path: 'Yard/Gate', isEmpty: true, position: [1, 2, 3], components: { NetworkObject: {} } },
  { name: 'Statue', prefab: 'Coin', isEmpty: true },
] };
const shared = (name: string, extra: Record<string, object> = {}) => ({ objects: [{ name, isEmpty: true, components: { NetworkObject: {}, NetworkTransform: {}, ...extra } }] });
const states = { controller: {
  entry: 'Idle', parameters: [{ name: 'run', type: 'boolean' }],
  states: [{ name: 'Idle', clip: 'idle' }, { name: 'Run', clip: 'idle' }, { name: 'Strike', clip: 'strike', loop: false }],
  transitions: [
    { from: 'Idle', to: 'Run', when: [{ parameter: 'run', is: '=', value: true }] },
    { from: 'Run', to: 'Idle', when: [{ parameter: 'run', is: '=', value: false }] },
    { from: 'Strike', to: 'Idle', atEnd: true },
  ],
} };
const animated = { NetworkAnimator: {}, Animator: states };
const body = (name: string, components: Record<string, object>) => ({ objects: [{ name, assetUrl: '/body.glb', components: { NetworkObject: {}, NetworkTransform: {}, ...animated, ...components } }] });
const prefabs = { Hero: body('Hero', { Hero: {} }), Coin: shared('Coin'), Guard: body('Guard', {}) };
const animatedModel = () => {
  const model = new Object3D().add(new Object3D());
  model.animations = ['idle', 'strike'].map((name) => new AnimationClip(name, 0.3, [new NumberKeyframeTrack('.scale[x]', [0, 0.3], [1, 1])]));
  return model;
};

let games: Game[] = [];
async function open(title: string, address = url, transport = colyseus, name = 'main'): Promise<Game> {
  const own = { objects: scene.objects.map((o) => (o.name === 'Network' ? { ...o, components: { NetworkManager: { server: address, playerPrefab: 'Hero', autoJoin: false } } } : o)) };
  const game = await createGame(own, { scripts: { Hero }, prefabs, net: transport, title, scene: name, loadModel: async () => animatedModel(), onError: (m) => errors.push(m) });
  games.push(game);
  return game;
}
async function frames(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    for (const game of games) game.update(1 / 30);
    await Bun.sleep(10);
  }
}
/** Frames of all games until something holds. */
async function until(what: () => unknown, label: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (what()) return;
    await frames(1);
  }
  throw new Error(`never: ${label} ${errors.join(' | ')}`);
}
const all = (game: Game, name: string) => game.root.children.filter((o) => o.name === name);
const mine = (game: Game) => all(game, 'Hero').find((o) => game.net.isOwner(o))!;
const theirs = (game: Game) => all(game, 'Hero').find((o) => !game.net.isOwner(o))!;
const done = () => { for (const game of games) game.destroy(); games = []; errors.length = heardOf.length = 0; };

test('players see each other, and only the server changes what they share', async () => {
  const [a, b] = [await open('rules'), await open('rules')];
  expect(await a.net.connect({ name: 'An' })).toBe(true);
  await until(() => mine(a) && all(a, 'Coin').length === 1, 'own player');
  await b.net.connect({ name: 'Bình' });
  const passed: number[] = [];
  await until(() => { if (theirs(a)) passed.push(theirs(a).position.x); return passed.length > 15 && all(a, 'Hero').length === 2 && all(b, 'Hero').length === 2; }, 'both players');
  await until(() => a.net.vars.joined === 'An;Bình;', 'server values');
  expect(a.net.code).toBe(b.net.code);
  expect((await b.net.rooms()).map((r) => r.players)).toEqual([2]);
  expect([mine(a), mine(b)].map((o) => o.position.x)).toEqual([5, 6.5]);
  expect(passed.some((x) => x < 6.4)).toBe(false); // never inside the other, not for a moment
  // What the server spawned belongs to no player
  expect([a.net.owner(all(a, 'Coin')[0]!), a.net.isOwner(a.find('Door')!)]).toEqual(['', false]);

  mine(a).position.z = 6;
  await until(() => theirs(b).position.distanceTo(mine(a).position) < 0.05, 'movement');

  // A client cannot set values, its own included
  a.getScript(mine(a), Hero)!.sync.hp = 999;
  a.net.vars.round = 7;
  await frames(20);
  expect([a.getScript(mine(a), Hero)!.sync.hp, b.net.vars.round]).toEqual([undefined, 1]);
  expect(errors.length).toBe(2);

  const heard: unknown[] = [];
  a.net.on('hurt', (data) => heard.push(data));
  b.net.call('damage', b.net.idOf(theirs(b)));
  await until(() => a.getScript(mine(a), Hero)!.sync.hp === 90 && b.getScript(theirs(b), Hero)!.sync.hp === 90 && heard.length === 1, 'a call');
  expect(heard).toEqual([{ by: 'Bình' }]);

  // Methods of every server script are not for players
  b.net.call('kick', a.net.id);
  b.net.call('loadScene', 'other');
  b.net.call('broken');
  await frames(20);
  expect(a.net.connected).toBe(true);

  b.net.call('collect', b.net.idOf(all(b, 'Coin')[0]!));
  await until(() => !all(a, 'Coin').length && !all(b, 'Coin').length, 'destroy');

  b.net.leave();
  await until(() => all(a, 'Hero').length === 1 && a.net.players.length === 1, 'leaving');
  done();
}, 30_000);

test('players of different scenes meet in different rooms', async () => {
  const [a, b, c] = [await open('plain'), await open('plain', url, colyseus, 'beach'), await open('plain', url, colyseus, 'beach')];
  for (const game of [a, b, c]) expect(await game.net.connect()).toBe(true);
  await until(() => mine(a) && theirs(b) && theirs(c), 'the players of a scene');
  expect(b.net.code).toBe(c.net.code);
  expect([a.net.code === b.net.code, a.sceneName, b.sceneName, all(a, 'Hero').length]).toEqual([false, 'main', 'beach', 1]);
  expect((await a.net.rooms()).map(({ scene, players }) => `${scene} ${players}`).sort()).toEqual(['beach 2', 'main 1']);
  done();
}, 30_000);

test('the server refuses a player who moves too fast, and can move them itself', async () => {
  const [a, b] = [await open('rules'), await open('rules')];
  await a.net.connect();
  await b.net.connect();
  await until(() => all(a, 'Hero').length === 2 && all(b, 'Hero').length === 2, 'both players');
  await frames(10);
  const start = mine(a).position.x;

  mine(a).position.x = start + 500;
  await until(() => Math.abs(mine(a).position.x - start) < 0.01, 'put back');
  expect(theirs(b).position.x).toBeLessThan(start + 20);

  a.net.call('teleport');
  await until(() => mine(a).position.x === 50 && Math.abs(theirs(b).position.x - 50) < 0.05, 'moved by the server');
  done();
}, 30_000);

test('far players are not sent', async () => {
  const [a, b] = [await open('far'), await open('far')];
  await a.net.connect();
  await b.net.connect();
  await until(() => all(a, 'Hero').length === 2 && all(b, 'Hero').length === 2, 'both near');
  mine(a).position.x = 500;
  await until(() => all(a, 'Hero').length === 1 && all(b, 'Hero').length === 1, 'out of sight');
  expect(b.net.players.length).toBe(2);
  mine(a).position.x = 7;
  await until(() => all(a, 'Hero').length === 2 && all(b, 'Hero').length === 2, 'back');
  await until(() => Math.abs(theirs(b).position.x - 7) < 0.05, 'where they are now');
  done();
}, 30_000);

test('the server reads scripts, scenes and prefabs from the project', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'creeper-server-'));
  const write = async (file: string, content: unknown) => {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
  };
  await write('creeper.json', { name: 'Test', scenesDir: 'scenes', assets: { dir: 'models', url: '/models' } });
  await write('server/Match.ts', 'export default class Match {}');
  await write('server/helper.ts', 'export default class Helper {}');
  await write('scenes/main.scene.json', scene);
  await write('prefabs/Coin.prefab.json', prefabs.Coin);
  const game = await loadNetGame(root, (file) => import(pathToFileURL(file).href));
  expect([game.name, game.start, game.scripts.map((c) => c.name), [...game.prefabs.keys()]]).toEqual(['Test', 'main', ['Match'], ['Coin']]);
  const main = game.scenes.get('main')!;
  expect([main.manager?.playerPrefab, main.manager?.maxSpeed, main.manager?.position]).toEqual(['Hero', 20, [5, 0, 5]]);
  expect(main.objects.map((o) => o.path)).toEqual(['Door', 'Yard/Gate', 'Statue']);
  await fs.rm(root, { recursive: true, force: true });
});

test('the server does not take the word of a player for what the scene is', async () => {
  const join = { url, game: 'plain', how: 'create' as const, name: '', scene: 'elsewhere', maxPlayers: 200, maxSpeed: 0, viewDistance: 0, login: false, private: true };
  const link = await colyseus.join(join);
  const answers: string[] = [];
  link.receive((type) => answers.push(type));
  const t = [900, 0, 0, 0, 0, 0, 1, 9, 9, 9];
  link.send('claim', { id: 'scene:main:Fake', t });
  link.send('spawn', { id: `${link.id}:1`, prefab: 'Coin', scene: 'main', t });
  link.send('spawn', { id: `${link.id}:2`, prefab: 'Hero', scene: 'main', t });
  await Bun.sleep(300);
  const { scene: where, objects } = link.state()!;
  expect(where).toBe('main');
  expect(Object.keys(objects).sort()).toEqual([`${link.id}:2`, 'scene:main:Door', 'scene:main:Statue', 'scene:main:Yard/Gate'].sort());
  expect(objects[`${link.id}:2`]!.t).toEqual([5, 0, 5, 0, 0, 0, 1, 1, 1, 1]);
  expect(objects['scene:main:Yard/Gate']!.t.slice(0, 3)).toEqual([1, 2, 3]);
  expect(answers.sort()).toEqual(['place', 'refused']);
  // The speed of the Network Manager holds, not what was asked for
  link.send('move', { moves: [{ id: `${link.id}:2`, t, turn: 1 }], at: 1 });
  await Bun.sleep(200);
  expect(link.state()!.objects[`${link.id}:2`]!.t[0]).toBe(5);
  link.leave();
});

test('calls come no faster than the script allows', async () => {
  const a = await open('rules');
  await a.net.connect();
  await until(() => mine(a), 'player');
  for (let i = 0; i < 30; i++) a.net.call('knock');
  await frames(20);
  expect(a.net.vars.knocks).toBe(2);
  done();
});

test('scripts hear why there is no connection', async () => {
  const [a, b] = [await open('small'), await open('small')];
  await a.net.connect();
  await until(() => mine(a), 'player');
  heardOf.length = 0;
  expect(await a.net.connect({ how: 'code', code: 'nothing' })).toBe(false);
  expect(a.net.reason).toBe('not found');
  await a.net.connect();
  await b.net.connect({ how: 'code', code: a.net.code });
  expect(b.net.reason).toBe('full');
  const c = await open('unknown');
  await c.net.connect();
  expect(c.net.reason).toBe('refused');
  const d = await open('rules', 'ws://127.0.0.1:9');
  await d.net.connect();
  expect(d.net.reason).toBe('unreachable');
  const e = await open('rules');
  await e.net.connect();
  await until(() => mine(e), 'player');
  heardOf.length = 0;
  e.net.call('leaveMe');
  await until(() => heardOf.includes('offline: kicked'), 'kicked');
  const f = await open('rules');
  await f.net.connect();
  await until(() => mine(f) && f.net.players.length === 1, 'the kicked player is gone');
  done();
}, 30_000);

test('a broken connection comes back, with the player where they were', async () => {
  // Something between player and server that can fail
  const sockets = new Set<net.Socket>();
  const line = net.createServer((near) => {
    const far = net.connect(PORT, '127.0.0.1');
    for (const socket of [near, far]) { sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => { near.destroy(); far.destroy(); }); }
    near.pipe(far).pipe(near);
  });
  await new Promise<void>((ready) => line.listen(25672, '127.0.0.1', ready));
  const [a, b] = [await open('rules', 'ws://127.0.0.1:25672'), await open('rules')];
  await a.net.connect();
  await b.net.connect();
  await until(() => all(a, 'Hero').length === 2 && all(b, 'Hero').length === 2, 'both players');
  const id = a.net.id;
  heardOf.length = 0;
  for (const socket of sockets) socket.destroy();
  await until(() => a.net.status === 'reconnecting' && b.net.players.some((p) => !p.connected), 'broken');
  await until(() => a.net.status === 'online' && b.net.players.every((p) => p.connected), 'back');
  mine(a).position.z = 8;
  await until(() => Math.abs(theirs(b).position.z - 8) < 0.05, 'movement');
  mine(b).position.z = 9;
  await until(() => Math.abs(theirs(a).position.z - 9) < 0.05, 'movement of others');
  expect([a.net.id, all(b, 'Hero').length]).toEqual([id, 2]);
  expect([...new Set(heardOf)]).toEqual(['reconnecting', 'online']);
  done();
  line.close();
}, 30_000);

test('others move evenly although messages do not', async () => {
  const [a, b] = [await open('plain'), await open('plain')];
  await a.net.connect();
  await b.net.connect();
  await until(() => all(a, 'Hero').length === 2 && all(b, 'Hero').length === 2, 'both players');
  await frames(20);
  const speeds: number[] = [];
  const begin = performance.now();
  const from = mine(a).position.z;
  let [z, at] = [theirs(b).position.z, begin];
  while (performance.now() - begin < 1200) {
    const now = performance.now();
    mine(a).position.z = from + (now - begin) / 1000 * 6;
    await frames(1);
    const seen = theirs(b).position.z;
    const then = performance.now();
    if (then - begin > 500) speeds.push((seen - z) / ((then - at) / 1000));
    [z, at] = [seen, then];
  }
  const average = speeds.reduce((sum, v) => sum + v, 0) / speeds.length;
  expect(Math.abs(average - 6)).toBeLessThan(0.8);
  expect(speeds.filter((v) => v < 1).length).toBeLessThan(speeds.length * 0.1); // it never stops on the way
  done();
}, 30_000);

test('players log in, and the server remembers them', async () => {
  const kept = new Map<string, string>();
  const memory = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  const a = await open('town', url, { ...colyseus, memory });
  expect(await a.net.connect()).toBe(false);
  expect(a.net.reason).toBe('login');
  expect(await a.net.logIn('An', 'test-password')).toBe('wrong');
  expect(await a.net.signUp('x', 'test-password')).toBe('bad name');
  expect(await a.net.signUp('An', 'short')).toBe('weak password');
  expect(await a.net.signUp('An', 'test-password')).toBe('');
  expect(await a.net.signUp('AN', 'test-password')).toBe('taken');
  expect(await a.net.logIn('An', 'another-password')).toBe('wrong');
  expect(await a.net.connect({ name: 'Someone' })).toBe(true);
  await until(() => a.net.vars.An === 1 && a.net.vars.total === 1, 'first visit');
  expect([a.net.account, a.net.players.map((p) => p.name)]).toEqual(['An', ['An']]);

  // The same account from another place: the first one goes, with everything saved
  const b = await open('town', url, { ...colyseus, memory });
  expect(b.net.account).toBe('An');
  heardOf.length = 0;
  expect(await b.net.connect({ how: 'create' })).toBe(true);
  await until(() => a.net.reason === 'elsewhere' && b.net.vars.An === 2, 'second visit');
  expect(b.net.vars.total).toBe(2);
  let data: unknown;
  b.net.on('data', (got) => { data = got; });
  b.net.call('ask');
  await until(() => data, 'data');
  expect(data).toEqual({ visits: 2, left: true });

  const token = JSON.parse([...kept.values()][0]!).token as string;
  await b.net.logOut();
  expect([b.net.account, kept.size]).toEqual(['', 0]);
  kept.set('creeper login town', JSON.stringify({ name: 'An', token }));
  const c = await open('town', url, { ...colyseus, memory });
  expect(await c.net.connect()).toBe(false); // that login is over
  expect([c.net.reason, c.net.account]).toEqual(['login', '']);
  done();
}, 30_000);

test('players of a backend of the game itself', async () => {
  const a = await open('hosted');
  await a.net.connect();
  expect(a.net.reason).toBe('login');
  await a.net.connect({ token: 'made-up' });
  expect(a.net.reason).toBe('login');
  expect(await a.net.signUp('An', 'test-password')).toBe('unreachable'); // accounts are not kept here
  backend.down = true;
  await a.net.connect({ token: 'token-an' });
  expect(a.net.reason).toBe('refused');
  backend.down = false;

  expect(await a.net.connect({ token: 'token-an' })).toBe(true);
  await until(() => a.net.vars.gold === 5, 'first visit');
  expect([a.net.vars.account, a.net.players[0]!.name]).toEqual(['7', 'An']);
  // From another place, while the backend is busy: it is saved before it is loaded again
  backend.failing = 1;
  const b = await open('hosted');
  expect(await b.net.connect({ token: 'token-an', how: 'create' })).toBe(true);
  await until(() => b.net.vars.gold === 10 && a.net.reason === 'elsewhere', 'second visit');
  expect([backend.saves, backend.writes]).toEqual([{ 7: { gold: 5 } }, 1]);
  b.net.leave();
  await until(() => backend.writes === 2, 'saved on leaving');
  expect(backend.saves).toEqual({ 7: { gold: 10 } });
  done();
}, 30_000);

test('a server reads the .env file of its folder, and the machine has the last word', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'creeper-env-'));
  readEnv(dir); // there is none
  process.env.CREEPER_TEST_B = 'machine';
  await fs.writeFile(path.join(dir, '.env'), 'CREEPER_TEST_A="one two"\nCREEPER_TEST_B=file\n');
  readEnv(dir);
  expect([env.CREEPER_TEST_A, env.CREEPER_TEST_B]).toEqual(['one two', 'machine']);
  await fs.writeFile(path.join(dir, '.env'), 'CREEPER_TEST_A=three\n');
  readEnv(dir);
  expect(env.CREEPER_TEST_A).toBe('three');
  await fs.rm(dir, { recursive: true, force: true });
});

test('nobody can try passwords without end', async () => {
  const a = await open('town');
  const answers = await Promise.all(Array.from({ length: 12 }, () => a.net.logIn('Nobody', 'test-password')));
  expect([answers.filter((x) => x === 'wrong').length, answers.filter((x) => x === 'wait').length]).toEqual([10, 2]);
  done();
}, 30_000);

test('what is stored is there after a restart, and changes do not get lost', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'creeper-store-'));
  const store = fileStore(dir);
  expect(await store.get('game/a')).toBeUndefined();
  await Promise.all(Array.from({ length: 20 }, () => store.change('game/a', (n = 0) => n + 1)));
  await Promise.all([store.set('game/A', { x: 1 }), store.set('game/../../out', 2)]);
  expect(await Promise.all(['game/a', 'game/A', 'game/../../out'].map((k) => store.get(k)))).toEqual([20, { x: 1 }, 2]);
  expect(await fs.readdir(dir)).toEqual(['game']);
  expect((await fs.readdir(path.join(dir, 'game'))).length).toBe(3);
  await store.set('game/a', undefined);
  expect(await store.get('game/a')).toBeUndefined();
  expect(store.set('game/big', 'x'.repeat(2_000_000))).rejects.toThrow('too large');
  await store.idle();
  await fs.rm(dir, { recursive: true, force: true });
});

test('the server turns and animates objects', async () => {
  const [a, b] = [await open('guards'), await open('guards')];
  await a.net.connect();
  await b.net.connect();
  const guard = (game: Game) => all(game, 'Guard')[0]!;
  await until(() => guard(a) && guard(b) && theirs(a) && theirs(b), 'everyone');
  const state = (game: Game, object = guard(game)) => game.animator(object)!.state;
  a.net.call('turn');
  await until(() => Math.abs(guard(b).rotation.y - Math.PI / 2) < 0.01, 'turn');
  expect(b.net.vars.turned).toBeCloseTo(Math.PI / 2, 5);
  a.net.call('run', true);
  await until(() => state(a) === 'Run' && state(b) === 'Run', 'run');
  a.net.call('run', false);
  await until(() => state(b) === 'Idle', 'idle');
  for (let i = 0; i < 2; i++) { // again, although it is the same state
    a.net.call('strike');
    await until(() => state(b) === 'Strike', 'strike');
    await until(() => state(b) === 'Idle', 'the end of the strike');
  }
  // A player's own object: they show it, and the others follow
  a.net.call('spin');
  await until(() => Math.abs(mine(a).rotation.y - 1) < 0.01 && state(a, mine(a)) === 'Strike', 'own turn');
  await until(() => Math.abs(theirs(b).rotation.y - 1) < 0.01, 'turn of the other');
  done();
}, 30_000);

test('a game without server scripts still has a room', async () => {
  const a = await open('plain');
  await a.net.connect();
  await until(() => mine(a) && a.net.idOf(a.find('Door')!), 'player');
  expect(spawned.length).toBeGreaterThan(0);
  done();
});
