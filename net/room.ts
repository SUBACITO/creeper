// The room every Creeper game uses, and the authority of it: clients ask, the server decides.
// What only one game knows is in the server scripts of its project.
import { ErrorCode, Room, ServerError, type Client, type Deferred } from '@colyseus/core';
import { ArraySchema, MapSchema, StateView, schema, t } from '@colyseus/schema';
import { isCallable, type ServerClass, type ServerObject, type ServerPlayer, type ServerScript, type ServerWorld } from '../runtime/server';
import { Euler, Quaternion } from 'three';
import { Accounts, type LoggedIn } from './accounts';
import type { NetGame } from './game';
import { ELSEWHERE, KICKED, LOGIN_NEEDED } from './name';
import { MemoryStore, type Store } from './store';

const Player = schema({ name: t.string(), connected: t.boolean() });
const NetObject = schema({
  prefab: t.string(),
  scene: t.string(),
  owner: t.string(),
  gone: t.boolean(),
  t: t.array('number'),
  /** When it was there, in milliseconds by the clock of who moves it. */
  at: t.number(),
  anim: t.string(),
  vars: t.map('string'),
});
const State = schema({
  scene: t.string(),
  players: t.map(Player),
  // Each client only gets the objects in its view
  objects: t.map(NetObject).view(),
  vars: t.map('string'),
});
type Entity = InstanceType<typeof NetObject>;

const MAX_OBJECTS = 2000;
const MAX_KEYS = 256;
const MAX_TEXT = 4096;
/** Seconds a player who lost the connection has to come back. */
const COME_BACK = 15;

/** Milliseconds between two updates. */
const TICK = 50;
/** Seconds of running a player may catch up on after the network stood still. */
const CATCH_UP = 2;
/** Calls of one method per second, unless the script says otherwise. */
const CALLS = 20;

/** Milliseconds between two looks at what players have to be remembered. */
const SAVE_EVERY = 10_000;
/** Milliseconds the scripts have when a player leaves. */
const LAST_WORDS = 5000;

/** A player of the room, and what is remembered of them. */
interface Seat {
  readonly account: string;
  readonly name: string;
  data: Record<string, any>;
  /** The data that is in the store, as JSON. */
  saved: string;
  /** One save at a time, or an old one could come last. */
  saving: Promise<boolean>;
  /** Set when they leave: until everything is saved. */
  parting: Promise<void> | null;
}

/** Where each account plays now. It plays in one place at a time, or two rooms would overwrite what is remembered. */
const playing = new WeakMap<Store, Map<string, { leave(): Promise<void> }>>();
/** For what a backend answers. */
const PATIENCE = 8000;
const promptly = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error(`no answer in ${PATIENCE / 1000} seconds`)), PATIENCE); })])
    .finally(() => clearTimeout(timer));
};
/** Milliseconds before each new try to save somebody who left. */
const RETRY = [0, 1000, 4000];
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const within = (ms: number, work: Promise<unknown>) => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise((done) => { timer = setTimeout(done, ms); })]).finally(() => clearTimeout(timer));
};
/** Players whose leaving is not saved yet, in every room. */
const partings = new Set<Promise<void>>();
export const everyoneGone = async (): Promise<void> => { while (partings.size) await Promise.allSettled(partings); };

const euler = new Euler();
const quaternion = new Quaternion();

export type LoadGame = (name: string) => Promise<NetGame | null>;

// Everything from a client is checked: it can send anything
const text = (value: unknown, max = 200): value is string => typeof value === 'string' && value.length <= max;
const transform = (value: unknown): value is number[] => Array.isArray(value) && value.length === 10 && value.every((n) => Number.isFinite(n));
const fields = (data: unknown) => (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
const limit = (value: unknown, fallback: number, min: number, max: number) =>
  (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback);
const parse = (json: string): unknown => { try { return JSON.parse(json); } catch { return undefined; } };

function proxy(map: MapSchema<string>): Record<string, any> {
  return new Proxy({} as Record<string, any>, {
    get: (_, key) => (typeof key === 'string' && map.has(key) ? parse(map.get(key)!) : undefined),
    set: (_, key, value) => {
      const json = JSON.stringify(value ?? null);
      if (typeof key === 'string' && (map.has(key) || map.size < MAX_KEYS) && map.get(key) !== json) map.set(key, json);
      return true;
    },
    has: (_, key) => typeof key === 'string' && map.has(key),
    ownKeys: () => [...map.keys()],
    getOwnPropertyDescriptor: (_, key) => (typeof key === 'string' && map.has(key)
      ? { enumerable: true, configurable: true, value: parse(map.get(key)!) } : undefined),
  });
}

export class CreeperRoom extends Room {
  override state = new State();
  protected loadGame: LoadGame = async () => null;
  protected developing = false;
  private game: NetGame | null = null;
  private scripts: ServerScript[] = [];
  private maxSpeed = 0;
  private viewDistance = 0;
  private spawns = 0;
  private loginNeeded = false;
  /** Object made for each player. */
  private readonly own = new Map<string, string>();
  private readonly seen = new Map<string, Set<string>>();
  private readonly budget = new Map<string, { left: number; at: number }>();
  /** Calls left, by player and method. */
  private readonly calls = new Map<string, Map<string, { left: number; at: number }>>();
  /** How often the server put an object somewhere: what its owner said before the last time no longer counts. */
  private readonly turns = new Map<string, number>();
  /** Objects the server moved, to tell their owners; true when it turned them too. */
  private readonly placed = new Map<string, boolean>();
  /** What the server last said about the animation of an object. */
  private readonly acting = new Map<string, { state: string | null; values: Record<string, number | boolean>; round: number }>();
  private readonly seats = new Map<string, Seat>();
  private readonly places = new Map<string, { leave(): Promise<void> }>();
  /** Those who lost the connection. */
  private readonly missing = new Map<string, Deferred<Client>>();
  private store: Store = new MemoryStore();

  override async onCreate(options: unknown): Promise<void> {
    const proposed = fields(options);
    const { game: name, scene, private: hidden } = proposed;
    this.game = await this.loadGame(text(name) ? name : '');
    if (this.game) this.store = this.game.store;
    if (!this.game && !this.developing) throw new Error('this server does not have that game');
    // A room can start in any scene made for playing together, such as the one after a menu
    const known = this.game?.scenes.get(text(scene) ? scene : '');
    this.state.scene = text(scene) && (this.developing || known?.manager) ? scene : this.game?.start ?? '';
    this.loginNeeded = this.setting('login', proposed) === true;
    this.maxClients = Math.trunc(limit(this.setting('maxPlayers', proposed), 8, 1, 200));
    this.enterScene(proposed);
    // Above what a game sends, so that messages which arrive together after a pause pass
    this.maxMessagesPerSecond = 300;
    this.patchRate = TICK;
    if (hidden === true) await this.setPrivate(true);

    this.on('claim', (_, data) => {
      // While a game is made its scene may not be saved: the first player tells what the file does not have
      if (this.developing && text(data.id, 300) && data.id.startsWith(`scene:${this.state.scene}:`)) this.create(data.id, '', '', data.t);
    });
    this.on('spawn', (client, data) => this.spawnOwn(client, data));
    this.on('despawn', (client, data) => {
      if (data.id === this.own.get(client.sessionId)) this.remove(data.id as string);
    });
    this.on('move', (client, data) => {
      for (const entry of Array.isArray(data.moves) ? data.moves.slice(0, 64) : []) this.move(client, fields(entry), data.at);
    });
    this.on('call', (client, data) => {
      const { method, args } = data;
      const player = this.player(client.sessionId);
      if (!player || !text(method, 64)) return;
      const able = this.scripts.filter((script) => isCallable(script, method));
      if (!able.length) {
        if (this.developing) this.complain(`no server script has a method "${method}"`);
        return;
      }
      if (!this.mayCall(client.sessionId, method)) return;
      for (const script of able) {
        this.guard(script, method, () => (script as unknown as Record<string, (...all: unknown[]) => void>)[method]!(player, ...(Array.isArray(args) ? args : [])));
      }
    });

    const world = this.world();
    this.scripts = (this.game?.scripts ?? []).flatMap((Class) => {
      try {
        const script = new Class();
        script.world = world;
        return [script];
      } catch (error) {
        this.complain(`${Class.name}: ${String(error)}`);
        return [];
      }
    });
    this.each('onStart', (script) => script.onStart());
    this.setSimulationInterval((ms) => {
      this.each('update', (script) => script.update(ms / 1000));
      this.sendPlaced();
      this.look();
    }, TICK);
    this.clock.setInterval(() => { for (const seat of this.seats.values()) void this.save(seat); }, SAVE_EVERY);
  }

  override async onAuth(client: Client, options: unknown): Promise<boolean> {
    const { token } = fields(options);
    const found = text(token, 8000) && token ? await this.whoHas(token) : null;
    if (!found && (token !== undefined || this.loginNeeded)) throw new ServerError(ErrorCode.AUTH_FAILED, LOGIN_NEEDED);
    const seat: Seat = { account: found?.id ?? '', name: found?.name ?? '', data: {}, saved: '{}', saving: Promise.resolve(true), parting: null };
    if (found) {
      const places = playing.get(this.store) ?? new Map<string, { leave(): Promise<void> }>();
      playing.set(this.store, places);
      for (let other = places.get(found.id); other; other = places.get(found.id)) await other.leave();
      const place = {
        leave: async () => {
          await this.part(client.sessionId, seat);
          if (places.get(found.id) === place) places.delete(found.id);
          // Not one that waits to come back either
          this.missing.get(client.sessionId)?.reject(new Error('elsewhere'));
          this.clients.getById(client.sessionId)?.leave(ELSEWHERE, 'elsewhere');
        },
      };
      places.set(found.id, place);
      this.places.set(client.sessionId, place);
      try {
        const backend = this.backend('load');
        const data: unknown = await (backend ? promptly((async () => backend.load!(found.id))()) : this.store.get(`players/${found.id}`));
        seat.data = { ...fields(data) };
        seat.saved = JSON.stringify(seat.data);
      } catch (error) {
        // Without what is remembered they would start again, and overwrite it
        if (places.get(found.id) === place) places.delete(found.id);
        this.places.delete(client.sessionId);
        this.complain(`what ${found.name || found.id} has could not be loaded: ${messageOf(error)}`);
        throw new ServerError(ErrorCode.AUTH_FAILED, 'the player could not be loaded');
      }
    }
    this.seats.set(client.sessionId, seat);
    return true;
  }

  private backend(what: 'auth' | 'load' | 'save'): ServerClass | undefined {
    return this.game?.scripts.find((script) => typeof script[what] === 'function');
  }

  private async whoHas(token: string): Promise<LoggedIn | null> {
    const backend = this.backend('auth');
    if (!backend) return this.game ? new Accounts(this.store, this.game.name).find(token) : null;
    try {
      const found = await promptly((async () => backend.auth!(token))());
      if (!found) return null;
      const id = typeof found.id === 'number' ? String(found.id) : found.id;
      if (!text(id) || !id) throw new Error('auth has to return { id, name } or null');
      return { id, name: typeof found.name === 'string' ? found.name.slice(0, 40) : '' };
    } catch (error) {
      this.complain(`a login could not be checked: ${messageOf(error)}`);
      // Not their fault, so not the answer that asks them to log in again
      throw new ServerError(ErrorCode.AUTH_FAILED, 'the login could not be checked');
    }
  }

  override onJoin(client: Client, options: unknown): void {
    const { name } = fields(options);
    const seat = this.seats.get(client.sessionId);
    // The same account came in elsewhere at this very moment
    if (!seat || seat.parting) throw new ServerError(ErrorCode.AUTH_FAILED, 'elsewhere');
    const player = new Player();
    player.name = seat.name || (text(name, 40) && name) ? seat.name || name as string : `Player ${this.state.players.size + 1}`;
    player.connected = true;
    this.state.players.set(client.sessionId, player);
    client.view = new StateView();
    this.seen.set(client.sessionId, new Set());
    this.look();
    const joined = this.player(client.sessionId)!;
    this.each('onJoin', (script) => script.onJoin(joined));
  }

  override async onDrop(client: Client, code?: number): Promise<void> {
    // Thrown out is gone: nothing to wait for
    const player = this.state.players.get(client.sessionId);
    if (code === KICKED || !player) return;
    player.connected = false;
    try {
      const back = this.allowReconnection(client, COME_BACK);
      this.missing.set(client.sessionId, back);
      await back;
    } catch {
      // They did not come back: onLeave follows
    }
    this.missing.delete(client.sessionId);
  }

  override onReconnect(client: Client): void {
    const player = this.state.players.get(client.sessionId);
    if (player) player.connected = true;
    // What was sent while they were away is lost
    for (const [id, object] of this.state.objects) if (object.owner === client.sessionId) this.disturb(id, false);
  }

  override async onLeave(client: Client): Promise<void> {
    const place = this.places.get(client.sessionId);
    const seat = this.seats.get(client.sessionId);
    this.places.delete(client.sessionId);
    if (place) await place.leave();
    else if (seat) await this.part(client.sessionId, seat);
  }

  /** The player is gone for everyone at once; what is remembered of them follows. */
  private part(id: string, seat: Seat): Promise<void> {
    if (seat.parting) return seat.parting;
    const parting = this.sayGoodbye(id, seat).finally(() => partings.delete(parting));
    partings.add(parting);
    return seat.parting = parting;
  }

  private async sayGoodbye(id: string, seat: Seat): Promise<void> {
    const left = this.player(id);
    const words = left ? this.scripts.map((script) => this.guard(script, 'onLeave', () => script.onLeave(left))) : [];
    this.forget(id);
    await within(LAST_WORDS, Promise.all(words));
    for (const wait of RETRY) {
      if (wait) await new Promise((done) => setTimeout(done, wait));
      if (await this.save(seat)) return;
    }
    // The last resort: somebody can still put it back by hand
    await this.store.set(`unsaved/${seat.account}`, seat.data)
      .then(() => this.complain(`gave up on ${seat.name || seat.account}: what they have is in the folder "unsaved" of the data of this server`))
      .catch(() => {});
  }

  /** False when it did not work. */
  private save(seat: Seat): Promise<boolean> {
    return seat.saving = seat.saving.then(() => this.write(seat));
  }

  private async write(seat: Seat): Promise<boolean> {
    if (!seat.account) return true;
    try {
      const json = JSON.stringify(seat.data);
      if (json === seat.saved) return true;
      const backend = this.backend('save');
      // A copy, which scripts do not change on the way
      await (backend ? promptly((async () => backend.save!(seat.account, JSON.parse(json)))()) : this.store.set(`players/${seat.account}`, seat.data));
      seat.saved = json;
      return true;
    } catch (error) {
      this.complain(`what ${seat.name || seat.account} has could not be saved: ${messageOf(error)}`);
      return false;
    }
  }

  /** Colyseus does not wait for all of them when the server stops. */
  override async onDispose(): Promise<void> {
    await Promise.all([...this.seats].map(([id, seat]) => this.part(id, seat)));
  }

  private forget(id: string): void {
    this.state.players.delete(id);
    this.seats.delete(id);
    this.seen.delete(id);
    this.own.delete(id);
    this.calls.delete(id);
    for (const [key, object] of [...this.state.objects]) {
      if (object.owner !== id) continue;
      if (object.prefab) this.remove(key);
      else object.owner = '';
    }
  }

  private on(type: string, handle: (client: Client, data: Record<string, unknown>) => void): void {
    this.onMessage(type, (client, data) => handle(client, fields(data)));
  }

  /** Server scripts have the last word, then the Network Manager. What a player proposes only counts while a game is made. */
  private setting(name: 'login' | 'maxPlayers' | 'maxSpeed' | 'viewDistance', proposed: Record<string, unknown>): unknown {
    return this.game?.scripts.map((script) => script[name]).find((value) => value !== undefined)
      ?? (this.developing ? proposed[name] : undefined)
      ?? this.game?.scenes.get(this.state.scene)?.manager?.[name];
  }

  private enterScene(proposed: Record<string, unknown>): void {
    this.maxSpeed = limit(this.setting('maxSpeed', proposed), this.maxSpeed, 0, 10_000);
    this.viewDistance = limit(this.setting('viewDistance', proposed), this.viewDistance, 0, 1e9);
    for (const { path, t: values } of this.game?.scenes.get(this.state.scene)?.objects ?? []) this.create(`scene:${this.state.scene}:${path}`, '', '', values);
  }

  /** Not more often than the script allows; twice as many at once. */
  private mayCall(player: string, method: string): boolean {
    const rate = this.game?.scripts.map((script) => script.limits?.[method]).find((value) => value !== undefined) ?? CALLS;
    const calls = this.calls.get(player) ?? new Map<string, { left: number; at: number }>();
    this.calls.set(player, calls);
    const now = Date.now();
    const most = Math.max(1, rate * 2);
    const { left, at } = calls.get(method) ?? { left: most, at: now };
    const have = Math.min(most, left + ((now - at) / 1000) * rate);
    calls.set(method, { left: have >= 1 ? have - 1 : have, at: now });
    return have >= 1;
  }

  private create(id: string, prefab: string, owner: string, values: unknown): boolean {
    if (this.state.objects.has(id) || this.state.objects.size >= MAX_OBJECTS) return false;
    const object = new NetObject();
    object.prefab = prefab;
    object.scene = this.state.scene;
    object.owner = owner;
    object.gone = false;
    object.anim = '';
    object.at = performance.now();
    object.t = new ArraySchema<number>(...(transform(values) ? values : []));
    object.vars = new MapSchema<string>();
    this.state.objects.set(id, object);
    this.look();
    return true;
  }

  private remove(id: string): void {
    const object = this.state.objects.get(id);
    if (!object) return;
    // An object of the scene stays as removed, for those who join later
    if (!object.prefab) object.gone = true;
    else this.state.objects.delete(id);
    for (const [player, own] of this.own) if (own === id) this.own.delete(player);
    for (const set of this.seen.values()) if (object.prefab) set.delete(id);
    this.budget.delete(id);
    this.turns.delete(id);
    this.placed.delete(id);
    this.acting.delete(id);
  }

  /** The one object a client may ask for: the player's own. */
  private spawnOwn(client: Client, data: Record<string, unknown>): void {
    const { id, prefab, scene } = data;
    // Ids start with the player, so nobody can take the id of another
    if (!text(id, 300) || !id.startsWith(`${client.sessionId}:`) || !text(prefab) || !prefab) return;
    const player = this.player(client.sessionId);
    const manager = this.game?.scenes.get(this.state.scene)?.manager;
    const allowed = player && (this.developing || manager?.playerPrefab === prefab) && scene === this.state.scene && !this.own.has(client.sessionId)
      && this.scripts.every((script) => { let yes = false; this.guard(script, 'allowSpawn', () => { yes = script.allowSpawn(player, prefab); }); return yes; });
    // Players start at the Network Manager, wherever they say they are
    const t = this.developing || !manager ? (transform(data.t) ? [...data.t] : [0, 0, 0, 0, 0, 0, 1, 1, 1, 1])
      : [...manager.position, ...manager.quaternion, ...this.game!.prefabs.get(prefab) ?? [1, 1, 1]];
    this.beside(t, limit(this.developing ? data.spacing : manager?.spacing, 0, 0, 100));
    if (!allowed || !this.create(id, prefab, client.sessionId, t)) return client.send('refused', { id });
    this.place(id, client);
    this.own.set(client.sessionId, id);
    this.look();
  }

  /** Shift a position along x until no other player stands there. */
  private beside(t: number[], spacing: number): void {
    const others = [...this.own.values()].map((id) => this.state.objects.get(id)).filter((object) => object && object.t.length === 10);
    for (let place = 0; spacing > 0 && place < this.maxClients
      && others.some((object) => Math.hypot(object!.t[0]! - t[0]!, object!.t[2]! - t[2]!) <= spacing / 2); place++) t[0]! += spacing;
  }

  private move(client: Client, move: Record<string, unknown>, at: unknown): void {
    const { id, t: values, anim } = move;
    const object = text(id, 300) ? this.state.objects.get(id) : undefined;
    if (!object || object.owner !== client.sessionId) return;
    if (text(anim, MAX_TEXT)) object.anim = anim;
    if (!transform(values) || (this.turns.get(id as string) ?? 0) !== (move.turn ?? 0)) return;
    if (this.maxSpeed > 0 && object.t.length === 10) {
      const now = Date.now();
      // Room to catch up, so messages that arrive together pass
      const most = this.maxSpeed * CATCH_UP + 1;
      const budget = this.budget.get(id as string) ?? { left: most, at: now };
      budget.left = Math.min(most, budget.left + ((now - budget.at) / 1000) * this.maxSpeed * 1.25);
      budget.at = now;
      this.budget.set(id as string, budget);
      // Falling is not checked: it gets faster than running
      const distance = Math.hypot(values[0]! - object.t[0]!, Math.max(0, values[1]! - object.t[1]!), values[2]! - object.t[2]!);
      if (distance > budget.left) return this.place(id as string, client);
      budget.left -= distance;
    }
    values.forEach((n, i) => { object.t[i] = n; });
    object.at = typeof at === 'number' && Number.isFinite(at) ? at : object.at + TICK;
  }

  private place(id: string, owner: Client): void {
    const whole = this.placed.get(id) ?? false;
    if (!this.placed.delete(id)) this.turns.set(id, (this.turns.get(id) ?? 0) + 1);
    owner.send('place', { id, t: [...this.state.objects.get(id)!.t], turn: this.turns.get(id), whole });
  }

  /** From now on what its owner says is old, until they know. */
  private disturb(id: string, whole: boolean): void {
    if (!this.placed.has(id)) this.turns.set(id, (this.turns.get(id) ?? 0) + 1);
    this.placed.set(id, whole || this.placed.get(id) === true);
  }

  private sendPlaced(): void {
    for (const id of [...this.placed.keys()]) {
      const owner = this.clients.getById(this.state.objects.get(id)?.owner ?? '');
      if (owner) this.place(id, owner);
    }
    this.placed.clear();
  }

  /** Who gets which objects. */
  private look(): void {
    const far = this.viewDistance;
    for (const client of this.clients) {
      const seen = this.seen.get(client.sessionId);
      if (!seen || !client.view) continue;
      const mine = this.state.objects.get(this.own.get(client.sessionId) ?? '');
      for (const [id, object] of this.state.objects) {
        let near = !far || !mine || !object.prefab || object.owner === client.sessionId || object.t.length < 3;
        // A little farther to lose sight than to gain it, so nothing flickers at the edge
        if (!near) near = Math.hypot(object.t[0]! - mine!.t[0]!, object.t[2]! - mine!.t[2]!) <= far * (seen.has(id) ? 1.15 : 1);
        if (near === seen.has(id)) continue;
        if (near) { client.view.add(object); seen.add(id); } else { client.view.remove(object); seen.delete(id); }
      }
    }
  }

  private player(id: string): ServerPlayer | null {
    const player = this.state.players.get(id);
    const seat = this.seats.get(id);
    return player && seat ? { id, name: player.name, connected: player.connected, account: seat.account, data: seat.data } : null;
  }

  private handle(id: string, object: Entity): ServerObject {
    const room = this;
    const put = (values: number[], from: number, whole: boolean) => {
      if (object.t.length !== 10) [0, 0, 0, 0, 0, 0, 1, 1, 1, 1].forEach((n, i) => { object.t[i] = n; });
      values.forEach((n, i) => { object.t[from + i] = n; });
      // By the clock of its owner, which is not this one
      object.at = object.owner ? object.at + TICK : performance.now();
      room.disturb(id, whole);
    };
    const act = (state: string | null, values: Record<string, number | boolean>) => {
      const before = room.acting.get(id) ?? { state: null, values: {}, round: 0 };
      const round = before.round + (state === null ? 0 : 1);
      const now = { state: state ?? before.state, values: { ...before.values, ...values }, round };
      room.acting.set(id, now);
      // The owner shows it, and tells the others
      if (object.owner) room.clients.getById(object.owner)?.send('animate', { id, anim: { state, values, round } });
      else object.anim = JSON.stringify(now);
    };
    return {
      id,
      prefab: object.prefab,
      get owner() { return object.owner; },
      set owner(player: string) { 
        if (player === object.owner || (player && !room.state.players.has(player))) return;
        object.owner = player;
        room.disturb(id, true);
      },
      position: { get x() { return object.t[0] ?? 0; }, get y() { return object.t[1] ?? 0; }, get z() { return object.t[2] ?? 0; } },
      setPosition(x, y, z) {
        put([x, y, z], 0, false);
      },
      get rotation() {
        const { x, y, z } = euler.setFromQuaternion(quaternion.fromArray(object.t.length === 10 ? [...object.t] : [0, 0, 0, 0, 0, 0, 1], 3));
        return { x, y, z };
      },
      setRotation(x, y, z) {
        put(quaternion.setFromEuler(euler.set(x, y, z)).toArray(), 3, true);
      },
      animator: {
        set: (parameter, value) => act(null, { [parameter]: value }),
        play: (state) => act(state, {}),
      },
      vars: proxy(object.vars),
      destroy: () => room.remove(id),
    };
  }

  private world(): ServerWorld {
    const room = this;
    const find = (id: string) => {
      const object = room.state.objects.get(id);
      return object && !object.gone ? room.handle(id, object) : null;
    };
    const vars = proxy(this.state.vars);
    const keyOf = (key: string) => {
      if (typeof key !== 'string' || !key || key.length > 200) throw new Error('a key is a text of 1 to 200 letters');
      return `game/${key}`;
    };
    return {
      store: {
        get: async (key) => this.store.get(keyOf(key)),
        set: async (key, value) => this.store.set(keyOf(key), value),
        change: async (key, change) => this.store.change(keyOf(key), change),
      },
      get scene() { return room.state.scene; },
      vars,
      players: () => [...room.state.players.keys()].map((id) => room.player(id)!),
      objects: () => [...room.state.objects.keys()].flatMap((id) => find(id) ?? []),
      object: find,
      objectOf: (player) => find(room.own.get(player) ?? ''),
      spawn(prefab, x, y, z, owner) {
        if (room.game && !room.game.prefabs.has(prefab)) throw new Error(`there is no prefab "${prefab}"`);
        const id = `server:${++room.spawns}`;
        if (!room.create(id, prefab, owner, [x, y, z, 0, 0, 0, 1, 1, 1, 1])) throw new Error(`the room cannot hold more than ${MAX_OBJECTS} objects`);
        return find(id)!;
      },
      send(type, data, to) {
        if (to === null) room.broadcast('message', { type, data });
        else room.clients.getById(to)?.send('message', { type, data });
      },
      kick: (player) => { room.clients.getById(player)?.leave(KICKED, 'kicked'); },
      lock: (locked) => { void (locked ? room.lock() : room.unlock()); },
      loadScene(name) {
        if (name === room.state.scene) return;
        if (room.game && !room.game.scenes.has(name)) throw new Error(`there is no scene "${name}"`);
        room.state.scene = name;
        for (const id of [...room.state.objects.keys()]) room.state.objects.delete(id);
        for (const set of room.seen.values()) set.clear();
        room.own.clear();
        room.budget.clear();
        room.turns.clear();
        room.placed.clear();
        room.acting.clear();
        room.enterScene({});
      },
    };
  }

  private each(what: string, run: (script: ServerScript) => void): void {
    for (const script of this.scripts) this.guard(script, what, () => run(script));
  }

  /** A mistake in one script must not take the room down. */
  private guard(script: ServerScript, what: string, run: () => unknown): Promise<unknown> | undefined {
    const failed = (error: unknown) => this.complain(`${script.constructor.name}.${what}: ${error instanceof Error ? error.message : String(error)}`);
    try {
      const result = run();
      if (result instanceof Promise) return result.catch(failed);
    } catch (error) {
      failed(error);
    }
    return undefined;
  }

  private complain(message: string): void {
    console.error(`[server] ${message}`);
    if (this.developing) this.broadcast('error', { message });
  }
}
