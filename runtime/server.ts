// Logic of a game that runs on the server, where players cannot change it. Put such classes in the `server` folder of a project.

export interface ServerPlayer {
  readonly id: string;
  readonly name: string;
  /** False while the server waits for them to come back. */
  readonly connected: boolean;
  /** The same for every visit of a player who logged in; empty for a guest. */
  readonly account: string;
  /**
   * What the server remembers of the player: `player.data.gold = 5`. For one who logged in it is there again next time, already in `onJoin`;
   * for a guest it goes when they leave. Nobody else sees it: put what players may see in `vars`.
   */
  readonly data: Record<string, any>;
}

/** Values that outlive the room, for the whole game. Others may change them while you `await`: use `change` to add to one. */
export interface ServerStore {
  /** `undefined` when there is none. */
  get(key: string): Promise<any>;
  /** `undefined` removes it. */
  set(key: string, value: unknown): Promise<void>;
  /** `change('wins', (wins = 0) => wins + 1)`. */
  change<T>(key: string, change: (value: any) => T): Promise<T>;
}

/** The Animators of an object, for all players. It needs a Network Animator. */
export interface ServerAnimator {
  /** Set a number or boolean parameter. */
  set(parameter: string, value: number | boolean): void;
  /** Go to a state, from its start. */
  play(state: string): void;
}

/** An object all players see. The server has no 3D world: it knows where objects are and what they hold. */
export interface ServerObject {
  readonly id: string;
  /** Empty for an object of the scene file. */
  readonly prefab: string;
  /** The player who moves it; empty when only the server does. */
  owner: string;
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  /** Also moves it for its owner. */
  setPosition(x: number, y: number, z: number): void;
  /** In radians, as `object.rotation` in a script. */
  readonly rotation: { readonly x: number; readonly y: number; readonly z: number };
  /** Also turns it for its owner. */
  setRotation(x: number, y: number, z: number): void;
  readonly animator: ServerAnimator;
  /** `this.sync` of the scripts of the object. Assign whole values. */
  readonly vars: Record<string, any>;
  destroy(): void;
}

/** What the server gives a script. */
export interface ServerWorld {
  readonly scene: string;
  readonly vars: Record<string, any>;
  readonly store: ServerStore;
  players(): ServerPlayer[];
  objects(): ServerObject[];
  object(id: string): ServerObject | null;
  objectOf(player: string): ServerObject | null;
  spawn(prefab: string, x: number, y: number, z: number, owner: string): ServerObject;
  send(type: string, data: unknown, to: string | null): void;
  kick(player: string): void;
  lock(locked: boolean): void;
  loadScene(name: string): void;
}

/** Settings of the machine the server runs on, and of the `.env` file of the project: `env.API_KEY`. Always empty for players. */
export const env: Readonly<Record<string, string | undefined>> =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

/**
 * One instance per room. A public method you add can be called by any player with `this.game.net.call(name, ...)`
 * and gets the player first: `buy(player: ServerPlayer, item: string)`. Check what you are given: a player can send anything.
 */
export class ServerScript {
  /** Fastest a player may move their object, in units per second; 0 does not check. Unset: the Network Manager says. */
  static maxSpeed?: number;
  /** Players only get spawned objects this close to their own; 0 is everything. */
  static viewDistance?: number;
  static maxPlayers?: number;
  /** Only players who logged in may join. */
  static login?: boolean;
  /**
   * For players who log in at a backend of your own: who has the token given to `net.connect({ token })`? `null` lets nobody in.
   * Without it, `net.logIn` and `net.signUp` keep accounts on this server.
   */
  static auth?(token: string): Promise<{ id: string | number; name?: string } | null>;
  /** Fetch `player.data` of somebody who logged in; nothing for a new player. Without it, it comes from a file on this server. */
  static load?(id: string): Promise<object | null | undefined>;
  /** Keep it: when it changed, every 10 seconds, when they leave and when the server stops. Throw when it did not work, and it is tried again. */
  static save?(id: string, data: Record<string, any>): Promise<unknown>;
  /** How often a second a player may call a method: `{ chat: 1 }`. Others 20 times. Twice as many may come at once; more are ignored. */
  static limits?: Readonly<Record<string, number>>;

  /** @internal Set by the server before `onStart`. */
  world!: ServerWorld;

  /** Values all players see: `this.game.net.vars`. */
  get vars() { return this.world.vars; }
  /** Values that are kept when everybody has left, such as the best scores. */
  get store() { return this.world.store; }
  get scene() { return this.world.scene; }
  get players() { return this.world.players(); }
  get objects() { return this.world.objects(); }
  object(id: string) { return this.world.object(id); }
  /** The object made for a player. */
  objectOf(player: ServerPlayer | string) { return this.world.objectOf(typeof player === 'string' ? player : player.id); }
  /** Make a prefab for all players. Without an owner only the server moves it. */
  spawn(prefab: string, x = 0, y = 0, z = 0, owner = '') { return this.world.spawn(prefab, x, y, z, owner); }
  /** Reaches `this.game.net.on(type, …)` of one player, or of all. */
  send(type: string, data?: unknown, to: ServerPlayer | string | null = null) {
    this.world.send(type, data, to === null || typeof to === 'string' ? to : to.id);
  }
  kick(player: ServerPlayer | string) { this.world.kick(typeof player === 'string' ? player : player.id); }
  /** No new players. */
  lock(locked = true) { this.world.lock(locked); }
  /** Take everyone to another scene. */
  loadScene(name: string) { this.world.loadScene(name); }

  onStart(): void {}
  onJoin(_player: ServerPlayer): void {}
  /** What it changes in `player.data` is still saved, after `await` too. */
  onLeave(_player: ServerPlayer): void | Promise<void> {}
  /** About 20 times a second. */
  update(_dt: number): void {}
  /** Whether a player gets the object they ask for when they arrive. */
  allowSpawn(_player: ServerPlayer, _prefab: string): boolean { return true; }
}

export type ServerClass = typeof ServerScript;

/** A method a subclass added, which players may call. */
export function isCallable(script: ServerScript, method: string): boolean {
  if (method.startsWith('_') || method === 'constructor' || method in ServerScript.prototype) return false;
  for (let proto = Object.getPrototypeOf(script) as object | null; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto) as object | null) {
    if (Object.hasOwn(proto, method)) return typeof Object.getOwnPropertyDescriptor(proto, method)!.value === 'function';
  }
  return false;
}
