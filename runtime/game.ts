import { Group, HemisphereLight, MathUtils, PerspectiveCamera, TextureLoader, type Light, type Object3D } from 'three';
import { CAMERA, aimCamera } from './camera';
import { Input } from './input';
import { LIGHT, Lighting, applyAmbient, enableShadows } from './lights';
import { MATERIAL, Painter, type LoadTexture, type Painting } from './materials';
import { FIXED_STEP, Physics, needsPhysics, type ContactKind } from './physics';
import { SHAPE, createShape } from './shapes';
import { assignFields, type Script, type ScriptClass } from './script';

type Triple = readonly [number, number, number];

/** What the runtime reads from an entry of a scene file. */
interface SceneEntry {
  readonly name: string;
  readonly path?: string;
  readonly isEmpty?: boolean;
  readonly assetUrl?: string;
  readonly visible?: boolean;
  readonly tag?: string;
  readonly layer?: string;
  readonly position?: Triple;
  readonly rotationDeg?: Triple;
  readonly scale?: Triple;
  readonly components?: Readonly<Record<string, unknown>>;
}

export interface SceneData {
  readonly objects: readonly SceneEntry[];
  readonly deleted?: readonly string[];
  /** Light from everywhere. */
  readonly lighting?: unknown;
}

export interface GameOptions {
  /** Must return a new instance on every call. */
  loadModel(url: string): Promise<Object3D>;
  /** Pictures of Material components. By default the URL in the scene file is loaded as it is. */
  readonly loadTexture?: LoadTexture;
  /** Script classes by component name. */
  readonly scripts: Readonly<Record<string, ScriptClass>>;
  readonly camera?: PerspectiveCamera;
  readonly input?: Input;
  /** Objects the game builds in code for a component. Return null for the others. */
  build?(componentType: string, data: unknown): Promise<Object3D> | null;
  onError?(message: string, error: unknown): void;
}

interface Running {
  readonly type: string;
  readonly script: Script;
  started: boolean;
}

/** A game that was away for a while does not catch up on more than this. */
const MAX_STEPS = 8;

const nameOf = (object: Object3D) => object.name || object.type;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function pathOf(entry: SceneEntry): string[] {
  const path = (entry.path || entry.name).replace(/^Scene\//, '');
  // A name may itself contain a slash
  return path.endsWith(`/${entry.name}`) ? [...path.slice(0, -entry.name.length - 1).split('/'), entry.name] : path.split('/');
}

/** A running scene: add `root` to a three.js scene and call `update` every frame. */
export class Game {
  readonly root = new Group();
  readonly camera: PerspectiveCamera;
  readonly input: Input;
  /** Seconds since the start. */
  time = 0;
  /** The object `camera` sees from: one with a Camera component, or any you choose. Null leaves `camera` to the scripts. */
  cameraObject: Object3D | null = null;
  private running: Running[] = [];
  private engine: Physics | null = null;
  private readonly lighting = new Lighting();
  private readonly painter: Painter;
  /** Seconds that physics is behind the game. */
  private behind = 0;

  constructor(private readonly options: GameOptions) {
    this.camera = options.camera ?? new PerspectiveCamera(55, 1, 0.1, 4000);
    this.input = options.input ?? new Input();
    this.painter = new Painter({
      loadTexture: options.loadTexture ?? ((url) => new TextureLoader().loadAsync(url)),
      onError: (message, error) => this.report(message, error),
    });
  }

  /** Rays, bodies and characters. Only a scene with a collider, Rigidbody or Character Controller has it. */
  get physics(): Physics {
    if (!this.engine) throw new Error('the scene has no physics: add a collider to an object first');
    return this.engine;
  }

  /** @internal */
  async startPhysics(entries: readonly { object: Object3D; components: Readonly<Record<string, unknown>> }[]): Promise<void> {
    this.engine = await Physics.load({
      contact: (kind, entered, object, other) => this.contact(kind, entered, object, other),
      report: (message, error) => this.report(message, error),
    });
    this.root.updateMatrixWorld(true);
    this.engine.build(entries);
    this.engine.settle();
  }

  /** Object at a path such as `Town/House`, or null. */
  find(path: string, from: Object3D = this.root): Object3D | null {
    let node: Object3D | undefined = from;
    for (const name of path.split('/')) node = node?.children.find((child) => nameOf(child) === name);
    return node ?? null;
  }

  findByTag(tag: string): Object3D[] {
    const found: Object3D[] = [];
    this.root.traverse((object) => { if (object.userData.tag === tag) found.push(object); });
    return found;
  }

  /** Whether the scene has lights of its own. Without any, the program around the game has to light it. */
  get lit(): boolean {
    return this.lighting.any;
  }

  /** The three.js light of an object with a Light component, or null. */
  light(object: Object3D): Light | null {
    return this.lighting.lightOf(object);
  }

  /** @internal */
  async dress(lights: readonly { object: Object3D; data: unknown }[], ambient: unknown, paintings: readonly Painting[], isApart: (node: Object3D) => boolean): Promise<void> {
    const painted = this.painter.sync(paintings, isApart);
    this.lighting.sync(lights);
    if (this.lit) {
      const everywhere = new HemisphereLight();
      applyAmbient(everywhere, ambient);
      enableShadows(this.root);
      this.root.add(everywhere);
    }
    await painted;
  }

  async loadModel(url: string): Promise<Object3D> {
    const model = await this.options.loadModel(url);
    if (this.lit) enableShadows(model);
    return model;
  }

  addScript<T extends Script>(object: Object3D, Class: ScriptClass<T>, values: Readonly<Record<string, unknown>> = {}, type = Class.name): T | null {
    try {
      const script = new Class();
      assignFields(script, values);
      Object.assign(script, { object, game: this });
      this.running.push({ type, script, started: false });
      return script;
    } catch (error) {
      this.report(`${type} on ${nameOf(object)}: ${messageOf(error)}`, error);
      return null;
    }
  }

  /** The script of a class on an object, or null. */
  getScript<T extends Script>(object: Object3D, Class: ScriptClass<T>): T | null {
    const found = this.running.find(({ script, type }) => script.object === object && (script instanceof Class || type === Class.name));
    return (found?.script as T | undefined) ?? null;
  }

  /** Remove an object, everything below it and their scripts. */
  remove(object: Object3D): void {
    const below = new Set<Object3D>();
    object.traverse((node) => below.add(node));
    const gone = this.running.filter(({ script }) => below.has(script.object));
    this.running = this.running.filter((entry) => !gone.includes(entry));
    for (const entry of gone) this.finish(entry);
    this.engine?.remove(below);
    if (this.cameraObject && below.has(this.cameraObject)) this.cameraObject = null;
    object.removeFromParent();
  }

  update(dt: number): void {
    this.time += dt;
    // Copies: scripts may add and remove scripts
    for (const entry of [...this.running]) {
      if (entry.started || !entry.script.enabled || !this.running.includes(entry)) continue;
      entry.started = true;
      this.run(entry, () => entry.script.start());
    }
    this.behind = Math.min(this.behind + dt, MAX_STEPS * FIXED_STEP);
    // The margin keeps rounding from skipping a step at exactly 60 frames a second
    while (this.behind >= FIXED_STEP - 1e-6) {
      this.behind = Math.max(0, this.behind - FIXED_STEP);
      this.each((script) => script.fixedUpdate(FIXED_STEP));
      this.engine?.step();
    }
    if (this.engine) {
      this.engine.draw(this.behind / FIXED_STEP);
      this.engine.frame = Math.max(dt, 1e-3);
    }
    this.each((script) => script.update(dt));
    this.input.endFrame();
    // After the scripts, so the view does not lag a frame behind what it follows
    if (this.cameraObject) aimCamera(this.camera, this.cameraObject, this.cameraObject.userData.camera);
    this.lighting.update(this.camera);
  }

  destroy(): void {
    const { running } = this;
    this.running = [];
    for (const entry of running) this.finish(entry);
    this.engine?.destroy();
    this.engine = null;
    this.lighting.dispose();
    this.painter.dispose();
    this.input.stop();
    this.root.removeFromParent();
  }

  report(message: string, error: unknown): void {
    if (this.options.onError) this.options.onError(message, error);
    else console.error(message, error);
  }

  private each(action: (script: Script) => unknown): void {
    // A copy: scripts may add and remove scripts
    for (const entry of [...this.running]) {
      if (entry.started && entry.script.enabled && this.running.includes(entry)) this.run(entry, () => action(entry.script));
    }
  }

  private contact(kind: ContactKind, entered: boolean, object: Object3D, other: Object3D): void {
    this.each((script) => {
      if (script.object !== object) return;
      if (kind === 'trigger') return entered ? script.onTriggerEnter(other) : script.onTriggerExit(other);
      return entered ? script.onCollisionEnter(other) : script.onCollisionExit(other);
    });
  }

  private finish(entry: Running): void {
    if (entry.started) this.run(entry, () => entry.script.destroy());
  }

  /** A script that fails is switched off, so it cannot fail again every frame. */
  private run(entry: Running, action: () => unknown): void {
    const fail = (error: unknown) => {
      entry.script.enabled = false;
      this.report(`${entry.type} on ${nameOf(entry.script.object)}: ${messageOf(error)}`, error);
    };
    try {
      const result = action();
      if (result instanceof Promise) result.catch(fail);
    } catch (error) {
      fail(error);
    }
  }
}

function applyEntry(object: Object3D, entry: SceneEntry): void {
  object.position.fromArray(entry.position ?? [0, 0, 0]);
  const [x, y, z] = (entry.rotationDeg ?? [0, 0, 0]).map(MathUtils.degToRad) as [number, number, number];
  object.rotation.set(x, y, z, 'XYZ');
  object.scale.fromArray(entry.scale ?? [1, 1, 1]);
  object.visible = entry.visible !== false;
  object.userData.tag = entry.tag;
  object.userData.layer = entry.layer;
}

/** Not in a part the scene file deleted. */
function isInside(object: Object3D, root: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) if (node === root) return true;
  return false;
}

/** Build the objects of a scene file and put their scripts on them. */
export async function createGame(data: SceneData, options: GameOptions): Promise<Game> {
  const game = new Game(options);
  const attempt = async (what: string, load: () => Promise<Object3D> | null | undefined): Promise<Object3D | null> => {
    try {
      return await load() ?? null;
    } catch (error) {
      game.report(`Could not load ${what}: ${messageOf(error)}`, error);
      return null;
    }
  };

  // Objects the scene file owns. The rest of the entries change nodes inside a model.
  const owned = new Map<string, Group>();
  const entries = await Promise.all(data.objects.map(async (entry) => {
    const path = pathOf(entry);
    const key = path.join('/');
    let object: Object3D | null = null;
    if (entry.isEmpty || entry.assetUrl) {
      const group = new Group();
      group.name = entry.name;
      object = group;
      if (!owned.has(key)) owned.set(key, group);
      const { assetUrl } = entry;
      const model = assetUrl ? await attempt(assetUrl, () => options.loadModel(assetUrl)) : null;
      if (model) {
        group.add(...model.children);
        group.animations = model.animations;
      }
    }
    if (object) {
      for (const [type, value] of Object.entries(entry.components ?? {})) {
        const built = await attempt(type, () => options.build?.(type, value));
        if (built) object.add(built);
      }
    }
    return { entry, path, object };
  }));

  /** The node at a path, or its closest existing ancestor. */
  const resolve = (path: readonly string[]): { node: Object3D; exact: boolean } => {
    let depth = path.length;
    while (depth > 0 && !owned.has(path.slice(0, depth).join('/'))) depth--;
    let node: Object3D = owned.get(path.slice(0, depth).join('/')) ?? game.root;
    for (const name of path.slice(depth)) {
      const next = node.children.find((child) => nameOf(child) === name);
      if (!next) return { node, exact: false };
      node = next;
    }
    return { node, exact: true };
  };

  for (const { path, object } of entries) if (object) resolve(path.slice(0, -1)).node.add(object);
  for (const item of entries) {
    if (!item.object) {
      const { node, exact } = resolve(item.path);
      if (exact) item.object = node;
    }
    if (item.object) applyEntry(item.object, item.entry);
  }
  for (const path of data.deleted ?? []) {
    const { node, exact } = resolve(path.split('/'));
    if (exact && node !== game.root) node.removeFromParent();
  }
  for (const { entry, object } of entries) {
    if (!object) continue;
    for (const [type, values] of Object.entries(entry.components ?? {})) {
      if (type === CAMERA) {
        object.userData.camera = values;
        const on = (values as { enabled?: unknown } | null)?.enabled !== false && entry.visible !== false;
        if (on) game.cameraObject ??= object;
      }
      if (type === SHAPE) object.add(createShape(values));
      const Class = options.scripts[type];
      if (Class) game.addScript(object, Class, (values ?? {}) as Record<string, unknown>, type);
    }
  }
  const having = (type: string) => entries.flatMap(({ entry, object, path }) =>
    (object && type in (entry.components ?? {}) && isInside(object, game.root) ? [{ object, path, entry, data: entry.components![type] }] : []));
  const apart = new Set<Object3D>(owned.values());
  const paintings = having(MATERIAL).sort((a, b) => a.path.length - b.path.length)
    .map(({ object, data, entry }) => ({ object, data, fromFile: !entry.isEmpty }));
  await game.dress(having(LIGHT), data.lighting, paintings, (node) => apart.has(node));
  const solid = entries.flatMap(({ entry: { components }, object }) =>
    (object && components && needsPhysics(components) && isInside(object, game.root) ? [{ object, components }] : []));
  if (solid.length) {
    try {
      await game.startPhysics(solid);
    } catch (error) {
      game.report(`Could not start physics: ${messageOf(error)}`, error);
    }
  }
  return game;
}

/** Name script classes after their files, for `import.meta.glob('./scripts/[A-Z]*.ts', { eager: true })`. */
export function scriptsFrom(modules: Readonly<Record<string, unknown>>): Record<string, ScriptClass> {
  return Object.fromEntries(Object.entries(modules).map(([file, module]) => [
    file.split('/').at(-1)!.replace(/\.[jt]s$/, ''), (module as { default: ScriptClass }).default,
  ]));
}
