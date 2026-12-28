// Playing together, the side of a player. The server decides; this side asks, moves its own object and shows what it is told.
// How messages travel is given to it as a NetTransport.
import { Quaternion, Vector3, type Object3D } from 'three';
import type { Animator, AnimatorSnapshot } from './animator';
import type { Game } from './game';

/** Components of a scene file. Any of the last three makes an object shared by all players. */
export const NETWORK_MANAGER = 'NetworkManager';
export const NETWORK_OBJECT = 'NetworkObject';
export const NETWORK_TRANSFORM = 'NetworkTransform';
export const NETWORK_ANIMATOR = 'NetworkAnimator';

export const NETWORK_MANAGER_DEFAULTS = {
  enabled: true,
  /** Address of the server. Empty is port 2567 of the machine the game comes from. */
  server: '',
  autoJoin: true,
  maxPlayers: 8,
  /** Prefab made for every player, where this object is. */
  playerPrefab: '',
  spacing: 1.5,
  /** Fastest a player may move, checked by the server; 0 does not check. */
  maxSpeed: 20,
  /** Only players this close are sent; 0 sends everything. */
  viewDistance: 0,
  /** Only players who logged in may join. */
  login: false,
};
export const NETWORK_OBJECT_DEFAULTS = {
  /** Scripts of the object only run for its owner, so a single player script needs no change. */
  ownerScripts: false,
};
export const NETWORK_TRANSFORM_DEFAULTS = {
  enabled: true,
  /** Seconds the objects of others are shown late, so that uneven messages still make an even movement. */
  delay: 0.1,
  /** A longer way between two messages is a jump, not a movement. */
  snapDistance: 5,
};
export type ManagerSettings = typeof NETWORK_MANAGER_DEFAULTS;

/** Why there is no connection. `left` is this player's own choice, `refused` a server that does not have the game.
 * `login`: this game wants its players to log in first. `elsewhere`: the same account joined from another place. */
export type NetReason = '' | 'left' | 'kicked' | 'lost' | 'full' | 'not found' | 'refused' | 'unreachable' | 'login' | 'elsewhere';
/** `reconnecting`: the connection broke and is tried again; the room waits 15 seconds. */
export type NetStatus = 'offline' | 'connecting' | 'online' | 'reconnecting';

/** What a transport throws when it cannot join. */
export class NetError extends Error {
  constructor(readonly reason: NetReason, message: string) {
    super(message);
  }
}

/** Why logging in did not work; empty when it did. A name has 2 to 24 letters, a password at least 8. */
export type LoginProblem = '' | 'wrong' | 'taken' | 'bad name' | 'weak password' | 'wait' | 'unreachable';

export interface NetPlayer {
  readonly id: string;
  readonly name: string;
  /** False while the server waits for them to come back. */
  readonly connected: boolean;
  readonly isMe: boolean;
}

export interface NetObjectState {
  readonly prefab: string;
  readonly scene: string;
  readonly owner: string;
  readonly gone: boolean;
  /** Position, quaternion, scale. */
  readonly t: readonly number[];
  /** When it was there, in milliseconds by the clock of who moves it. */
  readonly at: number;
  readonly anim: string;
  readonly vars: Readonly<Record<string, string>>;
}

/** What the server keeps: a player who joins late gets all of it. */
export interface NetState {
  readonly scene: string;
  readonly players: Readonly<Record<string, { readonly name: string; readonly connected: boolean }>>;
  readonly objects: Readonly<Record<string, NetObjectState>>;
  readonly vars: Readonly<Record<string, string>>;
}

export interface NetJoin {
  readonly url: string;
  /** Players of different games never meet. */
  readonly game: string;
  /** `quick` joins an open room that began in the same scene or makes one, `code` joins the room with that id. */
  readonly how: 'quick' | 'create' | 'code';
  readonly code?: string;
  readonly name: string;
  /** The scene a new room starts in. */
  readonly scene: string;
  // What a new room is asked to be; server scripts of the game overrule it
  readonly maxPlayers: number;
  readonly maxSpeed: number;
  readonly viewDistance: number;
  readonly login: boolean;
  /** Proves who logged in. */
  readonly token?: string;
  /** Only joinable with its code. */
  readonly private: boolean;
}

export interface NetRoomInfo {
  readonly code: string;
  /** Where the first player was when the room was made. Quick play only joins rooms of the scene it is called from. */
  readonly scene: string;
  readonly players: number;
  readonly maxPlayers: number;
}

export interface NetLink {
  readonly id: string;
  readonly roomId: string;
  /** Null until the first state arrived. The same object until something changes. */
  state(): NetState | null;
  send(type: string, data: unknown): void;
  receive(handler: (type: string, data: unknown) => void): void;
  /** True when the connection broke and is tried again, false when it is back. */
  interrupted(handler: (broken: boolean) => void): void;
  closed(handler: (reason: NetReason) => void): void;
  leave(): void;
}

export interface NetTransport {
  join(join: NetJoin): Promise<NetLink>;
  rooms(url: string, game: string): Promise<NetRoomInfo[]>;
  account(url: string, game: string, ask: { readonly how: 'login' | 'register'; readonly name: string; readonly password: string }
    | { readonly how: 'logout'; readonly token: string }): Promise<{ readonly name?: string; readonly token?: string; readonly problem?: LoginProblem }>;
  /** Where to remember who logged in. */
  readonly memory?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export interface ConnectOptions {
  /** From a backend of your own, for `static auth` of a server script. */
  readonly token?: string;
  readonly how?: NetJoin['how'];
  readonly code?: string;
  readonly name?: string;
  readonly private?: boolean;
}

interface Item {
  readonly object: Object3D;
  /** Empty until it is shared: offline there is nothing to tell others. */
  id: string;
  /** Prefab it was spawned from; empty for an object of the scene file. */
  readonly prefab: string;
  readonly path: string;
  owner: string;
  readonly ownerScripts: boolean;
  readonly transform: typeof NETWORK_TRANSFORM_DEFAULTS | null;
  readonly animate: boolean;
  /** The server knows it. */
  known: boolean;
  told: boolean;
  sentMove: string;
  sentAnim: string;
  gotAnim: string;
  /** Where it was lately, oldest first, by the clock of who moves it. */
  track: { at: number; readonly t: readonly number[] }[];
  /** How far that clock is behind this one, with the time a message takes. */
  shift: number;
  /** By name, as JSON. */
  readonly vars: Map<string, string>;
}

/** Entry of a scene or prefab that was just built. */
export interface NetEntry { readonly object: Object3D; readonly path: readonly string[]; readonly components: Readonly<Record<string, unknown>> }
/** An instance of a prefab that is shared. */
export interface NetSpawn { readonly id: string; readonly owner: string; readonly prefab: string }

const SEND_EVERY = 1 / 20;
/** Milliseconds between two messages about an object that moves. */
const GAP = SEND_EVERY * 1000;
const round = (n: number) => Math.round(n * 1000) / 1000;
const parse = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
const read = <T extends object>(defaults: T, data: unknown): T => {
  const given = (data ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, typeof given[key] === typeof fallback ? given[key] : fallback])) as T;
};

/** @internal The Network Manager of a scene file with everything it leaves out. */
export const readManager = (data: unknown): ManagerSettings => read(NETWORK_MANAGER_DEFAULTS, data);

/** `game.net`: the room, its players and what they share. Everything also works without a connection. */
export class Net {
  /** Scripts hear of changes in `onConnection`. */
  status: NetStatus = 'offline';
  /** Why it is `offline`; empty before the first try. */
  reason: NetReason = '';
  private link: NetLink | null = null;
  private lastId = '';
  private seen: NetState | null = null;
  private attempt = 0;
  private items = new Map<Object3D, Item>();
  private manager: { object: Object3D; values: typeof NETWORK_MANAGER_DEFAULTS } | null = null;
  /** The settings outlive the scene of the manager, so a room stays usable in the next one. */
  private settings = NETWORK_MANAGER_DEFAULTS;
  private spawnedPlayer = false;
  private spawns = 0;
  /** By object: how often the server put it somewhere. It ignores what was sent before the last time. */
  private readonly turns = new Map<string, number>();
  private readonly pending = new Set<string>();
  private readonly outbox: [string, unknown][] = [];
  private readonly known = new Map<string, NetPlayer>();
  private readonly room = new Map<string, string>();
  private readonly seenRoom = new Map<string, string>();
  private readonly handlers = new Map<string, Set<(data: unknown) => void>>();
  private readonly warned = new Set<string>();
  private wait = 0;
  private loggedIn: { readonly name: string; readonly token: string } | null = null;
  private following = '';
  /** Values all players see, such as a score or whose turn it is. Online only server scripts set them. */
  readonly vars: Record<string, any>;

  /** @internal */
  constructor(private readonly game: Game, private readonly transport: NetTransport | undefined) {
    try {
      this.loggedIn = JSON.parse(transport?.memory?.getItem(this.loginKey) ?? 'null');
    } catch {
      // The browser may not let a page keep anything
    }
    this.vars = this.proxy(() => this.room, (key, json) => this.setRoomVar(key, json));
  }

  /** In a room, even while the connection is tried again. */
  get connected(): boolean {
    return this.link !== null;
  }

  /** Id of this player; `local` offline. */
  get id(): string {
    return this.link?.id ?? 'local';
  }

  /** Code others join this room with. */
  get code(): string {
    return this.link?.roomId ?? '';
  }

  get players(): NetPlayer[] {
    return [...this.known.values()];
  }

  /** Name this player logged in with; empty for a guest. The browser remembers it for the next visit. */
  get account(): string {
    return this.loggedIn?.name ?? '';
  }

  /** Resolves to an empty text, or to what is wrong: `wrong`, `wait`, `unreachable`. It counts from the next `connect`. */
  logIn(name: string, password: string): Promise<LoginProblem> {
    return this.askAccount('login', name, password);
  }

  /** Make an account and log in with it. Also `taken`, `bad name` (2 to 24 letters) or `weak password` (at least 8). */
  signUp(name: string, password: string): Promise<LoginProblem> {
    return this.askAccount('register', name, password);
  }

  /** Leaves the room too. */
  async logOut(): Promise<void> {
    const { loggedIn } = this;
    this.leave();
    this.remember(null);
    if (loggedIn) await this.transport?.account(this.settings.server, this.game.title, { how: 'logout', token: loggedIn.token }).catch(() => {});
  }

  /** Join with the settings of the Network Manager. */
  async connect({ how = 'quick', code, name = '', private: hidden = false, token }: ConnectOptions = {}): Promise<boolean> {
    if (!this.transport) {
      this.game.report('This game was built without a way to connect', new Error('no transport'));
      return false;
    }
    this.close();
    const attempt = ++this.attempt;
    const { server, maxPlayers, maxSpeed, viewDistance, login } = this.settings;
    this.become('connecting');
    try {
      const { transport } = this;
      const join = () => transport.join({
        url: server, game: this.game.title, how, ...(code ? { code } : {}), name, maxPlayers, maxSpeed, viewDistance, login, private: hidden, scene: this.game.sceneName,
        ...(token || this.loggedIn ? { token: token || this.loggedIn!.token } : {}),
      });
      const link = await join().catch((error: unknown) => {
        if (token || !this.loggedIn || attempt !== this.attempt || !(error instanceof NetError && error.reason === 'login')) throw error;
        // That was too long ago: a guest now, if the game takes them
        this.remember(null);
        return join();
      });
      if (attempt !== this.attempt) {
        link.leave();
        return false;
      }
      this.link = link;
      this.lastId = link.id;
      link.receive((type, data) => this.receive(type, data));
      link.interrupted((broken) => { if (this.link === link) this.become(broken ? 'reconnecting' : 'online'); });
      link.closed((reason) => {
        if (this.link !== link) return;
        this.drop();
        this.become('offline', reason);
      });
      this.become('online');
      return true;
    } catch (error) {
      if (attempt !== this.attempt) return false;
      const reason = error instanceof NetError ? error.reason : 'unreachable';
      this.become('offline', reason);
      // Part of a game with logins, and nothing that went wrong
      if (reason === 'login') return false;
      this.game.report(`Could not join a room: ${error instanceof Error ? error.message : String(error)}`, error);
      return false;
    }
  }

  /** Open rooms of this game. */
  rooms(): Promise<NetRoomInfo[]> {
    return this.transport?.rooms(this.settings.server, this.game.title) ?? Promise.resolve([]);
  }

  leave(): void {
    if (this.status === 'offline') return;
    this.close();
    this.become('offline', 'left');
  }

  private get loginKey(): string {
    return `creeper login ${this.game.title}`;
  }

  private async askAccount(how: 'login' | 'register', name: string, password: string): Promise<LoginProblem> {
    try {
      const { problem, token, name: known } = await this.transport!.account(this.settings.server, this.game.title, { how, name, password });
      if (problem || !token) return problem || 'wrong';
      this.remember({ name: known ?? name, token });
      return '';
    } catch {
      return 'unreachable';
    }
  }

  private remember(login: Net['loggedIn']): void {
    this.loggedIn = login;
    try {
      if (login) this.transport?.memory?.setItem(this.loginKey, JSON.stringify(login));
      else this.transport?.memory?.removeItem(this.loginKey);
    } catch {
      // Then it is for this visit only
    }
  }

  /** @internal Leave without telling scripts. */
  close(): void {
    this.attempt++;
    const { link } = this;
    this.drop();
    link?.leave();
  }

  /** Ask a server script to run one of its methods: `call('buy', 'sword')`. Offline there is no server, and nothing happens. */
  call(method: string, ...args: unknown[]): void {
    this.link?.send('call', { method, args });
  }

  /** Listen to what server scripts `send`. Returns a function that stops listening: call it in `destroy`. */
  on(type: string, handler: (data: unknown) => void): () => void {
    const set = this.handlers.get(type) ?? new Set();
    this.handlers.set(type, set.add(handler));
    return () => set.delete(handler);
  }

  /** The id server scripts know a shared object by; empty when it is not shared. */
  idOf(object: Object3D): string {
    return this.itemAbove(object)?.id ?? '';
  }

  /** The player who moves an object; empty when the server does. */
  owner(object: Object3D): string {
    const item = this.connected ? this.itemAbove(object) : null;
    return item ? item.owner : this.id;
  }

  isOwner(object: Object3D): boolean {
    return this.owner(object) === this.id;
  }

  /** `this.sync` of a script. */
  varsOf(object: Object3D): Record<string, any> {
    const item = this.itemAbove(object);
    if (!item) return (object.userData.sync ??= {}) as Record<string, any>;
    return this.proxy(() => item.vars, (key, json) => this.setVar(item, key, json));
  }

  /** @internal A script asked for another scene while online. */
  follow(name: string): Promise<void> {
    if (name === this.seen?.scene) return this.game.changeScene(name);
    this.refuse(`Only the server can change the scene: this.loadScene('${name}') in a server script`);
    return Promise.resolve();
  }

  /** @internal Whether scripts of an object run here. */
  runs(object: Object3D): boolean {
    if (!this.connected) return true;
    const item = this.itemAbove(object);
    return !item?.ownerScripts || item.owner === this.id;
  }

  /** @internal What to share a new instance of a prefab as, or null. */
  spawnFor(prefab: string, forced: boolean): NetSpawn | null {
    if (!this.connected) return null;
    if (!forced) {
      if (this.game.prefabHas(prefab, [NETWORK_OBJECT, NETWORK_TRANSFORM, NETWORK_ANIMATOR])) {
        this.refuse(`Only this player sees this ${prefab}: spawn shared objects in a server script`);
      }
      return null;
    }
    return { id: `${this.id}:${++this.spawns}`, owner: this.id, prefab };
  }

  /** @internal Before the scripts of what was just built are made. */
  register(entries: readonly NetEntry[], instance: { readonly spawn: NetSpawn | null; readonly object: Object3D } | null): void {
    for (const { object, path, components } of entries) {
      if (NETWORK_MANAGER in components) {
        const values = read(NETWORK_MANAGER_DEFAULTS, components[NETWORK_MANAGER]);
        if (!values.enabled) continue;
        this.manager = { object, values };
        this.settings = values;
        if (values.autoJoin && this.status === 'offline') void this.connect();
      }
      // Objects of an instance are not known by a path: the instance is shared as a whole, or not at all
      if (!instance && [NETWORK_OBJECT, NETWORK_TRANSFORM, NETWORK_ANIMATOR].some((type) => type in components)) {
        this.items.set(object, this.item(object, components, path.join('/'), null));
      }
    }
    if (instance?.spawn) {
      const { spawn, object } = instance;
      const components = entries.find((entry) => entry.object === object)?.components ?? {};
      const item = this.item(object, components, '', spawn);
      // What another player made is not for this one to announce
      item.told = spawn.owner !== this.id;
      this.items.set(object, item);
      this.physicsFor(item);
    }
  }

  /** @internal */
  removed(below: ReadonlySet<Object3D>): void {
    for (const [object, item] of [...this.items]) {
      if (!below.has(object)) continue;
      this.items.delete(object);
      if (item.id && item.owner === this.id && this.connected) this.outbox.push(['despawn', { id: item.id }]);
    }
    if (this.manager && below.has(this.manager.object)) this.manager = null;
  }

  /** @internal The scene goes away: what this player spawned in it goes for everyone. */
  clearScene(): void {
    for (const item of this.items.values()) {
      if (item.id && item.prefab && item.owner === this.id && this.connected) this.link!.send('despawn', { id: item.id });
    }
    this.items.clear();
    this.pending.clear();
    this.manager = null;
    this.spawnedPlayer = false;
    this.seen = null;
  }

  /** @internal Before the scripts of a frame: take in what the server says. */
  receiveState(): void {
    const state = this.link?.state() ?? null;
    if (state && state !== this.seen) this.apply(state);
    if (!this.seen) return;
    this.spawnPlayer();
    for (const item of this.items.values()) {
      if (item.owner !== this.id && item.transform?.enabled) follow(item, performance.now());
    }
  }

  /** @internal After the scripts and animations of a frame: tell the server. */
  sendState(dt: number): void {
    const { link, seen } = this;
    // What is said while the connection is broken would arrive all at once
    if (!link || !seen || this.status !== 'online') return;
    const scene = this.game.sceneName;
    // On the way to another scene there is nothing to say
    if (seen.scene && scene && seen.scene !== scene) return;
    for (const item of this.items.values()) {
      if (item.told || item.known) continue;
      item.id ||= `scene:${scene}:${item.path}`;
      item.told = true;
      // The server, which knows where everybody is, puts a new player beside the others
      link.send(item.prefab ? 'spawn' : 'claim', { id: item.id, prefab: item.prefab, scene, t: transformOf(item.object), spacing: this.settings.spacing });
    }
    for (const [type, data] of this.outbox.splice(0)) link.send(type, data);
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = SEND_EVERY;
    const moves: { id: string; turn: number; t?: number[]; anim?: string }[] = [];
    for (const item of this.items.values()) {
      if (item.owner !== this.id || !item.id) continue;
      const move: (typeof moves)[number] = { id: item.id, turn: this.turns.get(item.id) ?? 0 };
      if (item.transform?.enabled) {
        const t = transformOf(item.object);
        const text = t.join();
        if (text !== item.sentMove) [move.t, item.sentMove] = [t, text];
      }
      if (item.animate) {
        const anim = JSON.stringify(this.animatorsOf(item).map((animator) => animator.snapshot()));
        if (anim !== item.sentAnim) [move.anim, item.sentAnim] = [anim, anim];
      }
      if (move.t || move.anim) moves.push(move);
    }
    if (moves.length) link.send('move', { moves, at: Math.round(performance.now()) });
  }

  private apply(state: NetState): void {
    const first = !this.seen;
    this.seen = state;
    this.applyPlayers(state);
    const scene = this.game.sceneName;
    // Everyone is where the server says
    if (state.scene && scene && state.scene !== scene) {
      if (this.following !== state.scene) {
        this.following = state.scene;
        void this.game.changeScene(state.scene);
      }
      return;
    }
    const byId = new Map([...this.items.values()].filter((item) => item.id).map((item) => [item.id, item]));
    for (const item of this.items.values()) {
      if (!item.id) {
        const id = `scene:${scene}:${item.path}`;
        if (state.objects[id]) {
          item.id = id;
          byId.set(id, item);
        }
      }
    }
    for (const [id, data] of Object.entries(state.objects)) {
      if (data.scene !== scene) continue;
      const item = byId.get(id);
      if (item) this.update(item, data);
      else if (data.prefab && !data.gone && !this.pending.has(id) && !id.startsWith(`${this.id}:`)) this.spawn(id, data);
    }
    for (const item of byId.values()) {
      const data = state.objects[item.id];
      // Removed, or too far away to be sent
      if (item.known && (!data || data.gone)) {
        this.items.delete(item.object);
        this.game.remove(item.object);
      }
    }
    if (first) this.wait = 0;
    for (const [key, json] of Object.entries(state.vars)) {
      if (this.seenRoom.get(key) === json) continue;
      this.seenRoom.set(key, json);
      if (this.room.get(key) === json) continue;
      this.room.set(key, json);
      this.game.tell(null, (script) => script.onSync(key, parse(json)));
    }
  }

  private update(item: Item, data: NetObjectState): void {
    const appeared = !item.known;
    item.known = true;
    const mine = data.owner === this.id;
    const changed = item.owner !== data.owner;
    item.owner = data.owner;
    if (appeared || changed) this.physicsFor(item);
    if (mine) item.track = [];
    else {
      if (data.t.length === 10) note(item, data, performance.now());
      // The first time it is put there at once
      if (appeared && item.track.length && item.transform?.enabled) place(item.object, item.track[0]!.t);
      if (item.animate && data.anim && data.anim !== item.gotAnim) {
        item.gotAnim = data.anim;
        // A player tells what each Animator does, the server the same for all
        const told = parse(data.anim) as AnimatorSnapshot | AnimatorSnapshot[] | undefined;
        this.animatorsOf(item).forEach((animator, i) => {
          const snapshot = Array.isArray(told) ? told[i] : told;
          if (snapshot) animator.restore(snapshot);
        });
      }
    }
    for (const [key, json] of Object.entries(data.vars)) {
      if (item.vars.get(key) === json) continue;
      item.vars.set(key, json);
      this.game.tell(item.object, (script) => script.onSync(key, parse(json)));
    }
    if (appeared) this.game.tell(item.object, (script) => script.onNetworkSpawn());
    else if (changed) this.game.tell(item.object, (script) => script.onOwnerChanged(mine));
  }

  private applyPlayers(state: NetState): void {
    for (const [id, { name, connected }] of Object.entries(state.players)) {
      const before = this.known.get(id);
      const player = { id, name, connected, isMe: id === this.id };
      this.known.set(id, player);
      if (!before) this.game.tell(null, (script) => script.onPlayerJoin(player));
    }
    for (const [id, player] of [...this.known]) {
      if (state.players[id]) continue;
      this.known.delete(id);
      this.game.tell(null, (script) => script.onPlayerLeave(player));
    }
  }

  private spawn(id: string, data: NetObjectState): void {
    this.pending.add(id);
    this.game.spawnShared({ id, owner: data.owner, prefab: data.prefab }, data.t)
      .catch((error: unknown) => this.game.report(`Could not make ${data.prefab} of another player: ${String(error)}`, error))
      .then(() => {
        // It may come again after it left, out of sight and back
        this.pending.delete(id);
        // It may have been removed while it loaded
        const item = [...this.items.values()].find((other) => other.id === id);
        const now = this.link?.state()?.objects[id];
        if (item && (!now || now.gone)) {
          this.items.delete(item.object);
          this.game.remove(item.object);
        }
        // Whatever else changed meanwhile
        this.seen = null;
      });
  }

  private spawnPlayer(): void {
    const { manager } = this;
    if (this.spawnedPlayer || !manager?.values.playerPrefab) return;
    if (this.seen!.scene && this.seen!.scene !== this.game.sceneName) return;
    this.spawnedPlayer = true;
    const { playerPrefab } = manager.values;
    const position = manager.object.getWorldPosition(new Vector3());
    this.game.instantiate(playerPrefab, { position, quaternion: manager.object.getWorldQuaternion(new Quaternion()), shared: true })
      .catch((error: unknown) => this.game.report(`Could not make the player: ${String(error)}`, error));
  }

  private receive(type: string, data: unknown): void {
    const message = (data ?? {}) as { type?: string; data?: unknown; id?: string; t?: number[]; turn?: number; whole?: boolean; anim?: AnimatorSnapshot; message?: string };
    if (type === 'place') this.turns.set(message.id!, message.turn!);
    if (type === 'message') return this.deliver(message.type ?? '', message.data);
    if (type === 'error') return this.game.report(`Server: ${message.message}`, new Error(message.message));
    const item = [...this.items.values()].find((other) => other.id === message.id);
    if (!item) return;
    if (type === 'place' && message.t) {
      // The server did not accept where this player went, or moved them itself
      if (message.whole) place(item.object, message.t);
      else item.object.position.fromArray(message.t, 0);
      item.sentMove = '';
    } else if (type === 'animate' && message.anim) {
      for (const animator of this.animatorsOf(item)) animator.restore(message.anim);
    } else if (type === 'refused') {
      this.items.delete(item.object);
      this.game.remove(item.object);
    }
  }

  private deliver(type: string, data: unknown): void {
    for (const handler of this.handlers.get(type) ?? []) {
      try {
        handler(data);
      } catch (error) {
        this.game.report(`A handler of "${type}" failed: ${error instanceof Error ? error.message : String(error)}`, error);
      }
    }
  }

  private become(status: NetStatus, reason: NetReason = ''): void {
    this.status = status;
    this.reason = reason;
    this.game.tell(null, (script) => script.onConnection(status, reason));
  }

  private drop(): void {
    this.link = null;
    this.status = 'offline';
    this.seen = null;
    this.following = '';
    this.spawnedPlayer = false;
    this.known.clear();
    this.seenRoom.clear();
    this.outbox.length = 0;
    this.pending.clear();
    this.turns.clear();
    // What the others brought leaves with the room
    const mine = this.lastId;
    for (const item of [...this.items.values()]) {
      const foreign = item.prefab !== '' && !item.id.startsWith(`${mine}:`);
      item.owner = '';
      this.physicsFor(item);
      if (foreign) {
        this.items.delete(item.object);
        this.game.remove(item.object);
        continue;
      }
      Object.assign(item, { id: '', known: false, told: false, track: [], sentMove: '', sentAnim: '', gotAnim: '' });
    }
  }

  private item(object: Object3D, components: Readonly<Record<string, unknown>>, path: string, spawn: NetSpawn | null): Item {
    const transform = NETWORK_TRANSFORM in components ? read(NETWORK_TRANSFORM_DEFAULTS, components[NETWORK_TRANSFORM]) : null;
    return {
      object, path, id: spawn?.id ?? '', prefab: spawn?.prefab ?? '', owner: spawn?.owner ?? '',
      ownerScripts: read(NETWORK_OBJECT_DEFAULTS, components[NETWORK_OBJECT]).ownerScripts,
      // A spawned object without the component still has to be where its owner has it
      transform: transform ?? (spawn ? NETWORK_TRANSFORM_DEFAULTS : null),
      animate: NETWORK_ANIMATOR in components,
      known: false, told: false, sentMove: '', sentAnim: '', gotAnim: '', track: [], shift: 0, vars: new Map(),
    };
  }

  private itemAbove(object: Object3D): Item | null {
    for (let node: Object3D | null = object; node; node = node.parent) {
      const item = this.items.get(node);
      if (item) return item;
    }
    return null;
  }

  private animatorsOf(item: Item): Animator[] {
    const found: Animator[] = [];
    item.object.traverse((node) => {
      const animator = this.game.animator(node);
      if (animator) found.push(animator);
    });
    return found;
  }

  /** A body that another player moves must not fall on its own here. */
  private physicsFor(item: Item): void {
    const body = this.game.bodyOf(item.object);
    if (body) body.remote = item.owner !== '' && item.owner !== this.id;
  }

  private setVar(item: Item, key: string, json: string): void {
    if (this.connected) return this.refuse(`Only the server sets ${item.object.name}.sync.${key}: ask with this.game.net.call(…)`);
    item.vars.set(key, json);
  }

  private setRoomVar(key: string, json: string): void {
    if (this.connected) return this.refuse(`Only the server sets net.vars.${key}: ask with this.game.net.call(…)`);
    this.room.set(key, json);
  }

  private refuse(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.game.report(message, new Error(message));
  }

  private proxy(values: () => Map<string, string>, set: (key: string, json: string) => void): Record<string, any> {
    return new Proxy({} as Record<string, any>, {
      get: (_, key) => {
        const json = typeof key === 'string' ? values().get(key) : undefined;
        return json === undefined ? undefined : parse(json);
      },
      set: (_, key, value) => {
        if (typeof key === 'string') set(key, JSON.stringify(value ?? null));
        return true;
      },
      has: (_, key) => typeof key === 'string' && values().has(key),
      ownKeys: () => [...values().keys()],
      getOwnPropertyDescriptor: (_, key) => (typeof key === 'string' && values().has(key)
        ? { enumerable: true, configurable: true, value: parse(values().get(key)!) } : undefined),
    });
  }
}

function transformOf({ position, quaternion, scale }: Object3D): number[] {
  return [position.x, position.y, position.z, quaternion.x, quaternion.y, quaternion.z, quaternion.w, scale.x, scale.y, scale.z].map(round);
}

function place(object: Object3D, t: readonly number[]): void {
  object.position.fromArray(t, 0);
  object.quaternion.fromArray(t, 3);
  object.scale.fromArray(t, 7);
}

const goal = new Vector3();
const turn = new Quaternion();

/** Remember where an object was. Its clock is learned from the messages that came the fastest. */
function note(item: Item, { t, at }: NetObjectState, now: number): void {
  const { track } = item;
  const last = track.at(-1);
  if (last && last.at === at) return;
  const shift = now - at;
  if (!last || Math.abs(shift - item.shift) > 1000) {
    // Another clock: somebody else moves it now, or nothing came for long
    item.shift = shift;
    if (last) last.at = at - GAP;
    track.splice(0, track.length - 1);
  } else {
    item.shift = shift < item.shift ? shift : item.shift + (shift - item.shift) * 0.02;
    if (at < last.at) return;
    // It stood still since the last message, and only moves now
    if (at - last.at > GAP * 3) track.push({ at: at - GAP, t: last.t });
  }
  track.push({ at, t });
  if (track.length > 60) track.shift();
}

/** Show an object where it was a moment ago, between the two messages around that time. */
function follow({ object, track, shift, transform }: Item, now: number): void {
  const time = now - shift - transform!.delay * 1000;
  while (track.length > 1 && track[1]!.at <= time) track.shift();
  const [from, to] = track;
  if (!from) return;
  if (!to || time <= from.at) return place(object, from.t);
  goal.fromArray(to.t, 0);
  place(object, from.t);
  if (object.position.distanceTo(goal) > transform!.snapDistance) return;
  const part = (time - from.at) / (to.at - from.at);
  object.position.lerp(goal, part);
  object.quaternion.slerp(turn.fromArray(to.t, 3), part);
  object.scale.lerp(goal.fromArray(to.t, 7), part);
}
