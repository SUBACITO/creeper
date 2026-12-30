import { Group, HemisphereLight, MathUtils, PerspectiveCamera, TextureLoader, type Light, type Mesh, type Object3D, type Quaternion, Vector3 } from 'three';
import { ANIMATOR, Animator, animatedPart } from './animator';
import { AUDIO_SOURCE, Sounds, type LoadSound, type PlayOptions, type Sound } from './audio';
import { CAMERA, DOLLY_TRACK, aimCamera } from './camera';
import { CINEMA, CinemaPlayer, type CinemaHost } from './cinema';
import { Copies } from './copies';
import { Input } from './input';
import { LIGHT, Lighting, applyAmbient, enableShadows } from './lights';
import { Net, type NetSpawn, type NetTransport } from './net';
import { MATERIAL, Painter, type LoadTexture, type Painting } from './materials';
import { PARTICLES, Particles, type ParticleSystem } from './particles';
import { FIXED_STEP, Physics, needsPhysics, type ContactKind } from './physics';
import { POST_PROCESSING, readPost, type PostEffects } from './post';
import { expandPrefabs, type Prefabs } from './prefab';
import { REFLECTION_PROBE, Reflections, type ReflectionProbe } from './reflections';
import { CANVAS, Overlay, UI, type UiElement } from './ui';
import { SHAPE, createShape } from './shapes';
import { assignFields, type Script, type ScriptClass } from './script';

type Triple = readonly [number, number, number];

/** What the runtime reads from an entry of a scene file. */
export interface SceneEntry {
  readonly name: string;
  readonly path?: string;
  readonly isEmpty?: boolean;
  readonly assetUrl?: string;
  /** Name of the prefab this object is an instance of. */
  readonly prefab?: string;
  readonly visible?: boolean;
  readonly tag?: string;
  readonly layer?: string;
  /** It stays where it is, and so does what is in it. */
  readonly static?: boolean;
  /** Only this object is static, not those in it. */
  readonly staticSelfOnly?: boolean;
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
  /** Sounds of Audio Source components and `playSound`. By default the URL is loaded as it is. */
  readonly loadSound?: LoadSound;
  /** Where the UI goes: something with a position that has the canvas in it. By default the page. */
  readonly screen?: HTMLElement;
  /** Address of a picture in the UI. By default the URL in the scene file. */
  hrefOf?(url: string): string | null;
  /** Prefab files by name. */
  readonly prefabs?: Prefabs;
  /** Read a scene file, for `game.loadScene`. */
  loadScene?(name: string): Promise<SceneData>;
  /** Called when `game.loadScene` has replaced the scene: the sky and the light around the game may have to change. */
  onScene?(data: SceneData, name: string): void;
  /** How to reach other players. Without it the game is for one. */
  readonly net?: NetTransport;
  /** Name of the game and of the scene it starts with, for playing together. */
  readonly title?: string;
  readonly scene?: string;
  /** Script classes by component name. */
  readonly scripts: Readonly<Record<string, ScriptClass>>;
  readonly camera?: PerspectiveCamera;
  readonly input?: Input;
  /** Objects the game builds in code for a component. Return null for the others. */
  build?(componentType: string, data: unknown): Promise<Object3D> | null;
  onError?(message: string, error: unknown): void;
}

export interface SpawnOptions {
  readonly position?: Vector3;
  readonly quaternion?: Quaternion;
  /** The scene itself when left out. */
  readonly parent?: Object3D;
  /** Make it for all players even without a Network Object. */
  readonly shared?: boolean;
}

/** An entry of a scene file and what was built for it. */
interface Built {
  readonly entry: SceneEntry;
  readonly path: readonly string[];
  object: Object3D | null;
}

interface Part {
  readonly root: Object3D;
  readonly items: readonly Built[];
  /** Objects the file owns; the rest are nodes of a model. */
  readonly owned: ReadonlySet<Object3D>;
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
  private lights: { object: Object3D; data: unknown }[] = [];
  /** For who draws the game: call its `update` before each picture. */
  readonly reflections = new Reflections(this.lighting);
  private readonly copies = new Copies(this.root, this.reflections);
  private probes: { object: Object3D; data: unknown }[] = [];
  private emitters: { object: Object3D; data: unknown }[] = [];
  private readonly particleSystems: Particles;
  private everywhere: HemisphereLight | null = null;
  /** By the object whose content they paint. */
  private readonly painters = new Map<Object3D, Painter>();
  private readonly sounds: Sounds;
  private readonly overlay: Overlay;
  private canvases: { object: Object3D; data: unknown }[] = [];
  private interfaces: { object: Object3D; data: unknown }[] = [];
  /** How fast time goes for scripts, physics and animations. 0 is a pause: `update` still runs, with a `dt` of 0. */
  timeScale = 1;
  /** Sharpness of the picture: 0.5 draws half as many pixels each way, which is faster. For who draws the game to follow. */
  renderScale = 1;
  /** Most frames in a second, to save power; 0 is no limit. For who draws the game to follow. */
  maxFps = 0;
  private readonly animators = new Map<Object3D, Animator>();
  private readonly effects = new Map<Object3D, PostEffects>();
  private readonly cinemas = new Map<Object3D, CinemaPlayer>();
  /** The room and the players, when playing together. */
  readonly net: Net;
  readonly title: string;
  /** Name of the scene that is loaded, or empty. */
  sceneName: string;
  /** Yours to use. Unlike objects and scripts it stays when another scene is loaded. */
  readonly shared: Record<string, unknown> = {};
  /** Changes when the scene goes away, so that work still under way for it can tell. */
  private epoch = 0;
  private opening = false;
  private queue: Promise<void> = Promise.resolve();
  /** Seconds that physics is behind the game. */
  private behind = 0;

  constructor(private readonly options: GameOptions) {
    this.camera = options.camera ?? new PerspectiveCamera(55, 1, 0.1, 4000);
    this.input = options.input ?? new Input();
    this.sounds = new Sounds(this.camera, this.root, options.loadSound, (message, error) => this.report(message, error));
    this.overlay = new Overlay({ hrefOf: options.hrefOf, onClick: (element) => this.click(element),
      onInput: ({ object, text }) => this.each((script) => { if (script.object === object) return script.onInput(text); }),
      onChange: ({ object, values, choices }) => {
        const value = values.kind === 'Slider' ? values.value : values.kind === 'Toggle' ? values.on : choices[values.choice] ?? '';
        this.each((script) => { if (script.object === object) return script.onChange(value); });
      },
      onSubmit: ({ object, text }) => this.each((script) => { if (script.object === object) return script.onSubmit(text); }),
    });
    this.particleSystems = new Particles({
      loadTexture: options.loadTexture ?? ((url) => new TextureLoader().loadAsync(url)),
      onError: (message, error) => this.report(message, error),
    });
    this.title = options.title ?? 'game';
    this.sceneName = options.scene ?? '';
    this.net = new Net(this, options.net);
  }

  /** Rays, bodies and characters. Only a scene with a collider, Rigidbody or Character Controller has it. */
  get physics(): Physics {
    if (!this.engine) throw new Error('the scene has no physics: add a collider to an object first');
    return this.engine;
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
    return this.everywhere !== null;
  }

  /** The three.js light of an object with a Light component, or null. */
  light(object: Object3D): Light | null {
    return this.lighting.lightOf(object);
  }

  /** The Reflection Probe of an object, or null. Its `render()` takes the picture again. */
  reflectionProbe(object: Object3D): ReflectionProbe | null {
    return this.reflections.of(object);
  }

  /** The Particle System of an object, or null. */
  particles(object: Object3D): ParticleSystem | null {
    return this.particleSystems.of(object);
  }

  /** The sound of an object with an Audio Source, or null. */
  audio(object: Object3D): Sound | null {
    return this.sounds.of(object);
  }

  /** Play a sound once, over whatever else plays. */
  playSound(url: string, options: PlayOptions = {}): void {
    this.sounds.play(url, options);
  }

  /** Loudness of the whole game, 0 to 1. */
  get volume(): number {
    return this.sounds.volume;
  }

  set volume(value: number) {
    this.sounds.volume = value;
  }

  /** The text, button, bar or other UI of an object, or null. Hide it with `object.visible`. */
  ui(object: Object3D): UiElement | null {
    return this.overlay.of(object);
  }

  /**
   * The effects of an object with Post Processing, or null; by default those of the camera in use.
   * Change them at any time: `this.game.postProcessing()!.vignette = 0.6`.
   */
  postProcessing(object: Object3D | null = this.cameraObject): PostEffects | null {
    return (object && this.effects.get(object)) ?? null;
  }

  /** The states of an object with an Animator, or null. */
  animator(object: Object3D): Animator | null {
    return this.animators.get(object) ?? null;
  }

  /** The Cinema sequence player of an object with a Cinema component, or null. */
  cinema(object: Object3D): CinemaPlayer | null {
    return this.cinemas.get(object) ?? null;
  }

  async loadModel(url: string): Promise<Object3D> {
    const model = await this.options.loadModel(url);
    if (this.lit) enableShadows(model);
    return model;
  }

  /**
   * Make a new instance of a prefab. Its models load only the first time.
   * When the scene is replaced meanwhile, the object is not put in the new one.
   */
  async instantiate(prefab: string, { position, quaternion, parent = this.root, shared = false }: SpawnOptions = {}): Promise<Object3D> {
    return this.make(prefab, { position, quaternion, parent }, this.net.spawnFor(prefab, shared));
  }

  /** @internal An instance another player made. */
  async spawnShared(spawn: NetSpawn, t: readonly number[]): Promise<void> {
    const position = new Vector3().fromArray(t.length === 10 ? t : [0, 0, 0]);
    const object = await this.make(spawn.prefab, { position, parent: this.root }, spawn);
    if (t.length === 10) object.quaternion.fromArray(t, 3);
  }

  private async make(prefab: string, { position, quaternion, parent = this.root }: Omit<SpawnOptions, 'shared'>, spawn: NetSpawn | null): Promise<Object3D> {
    const prefabs = this.options.prefabs ?? {};
    if (!Object.hasOwn(prefabs, prefab)) throw new Error(`there is no prefab "${prefab}"`);
    const { epoch } = this;
    const holder = new Group();
    const part = await this.assemble(this.expand({ objects: [{ name: prefab, prefab, isEmpty: true }] }), holder);
    const object = holder.children[0]!;
    if (position) object.position.copy(position);
    if (quaternion) object.quaternion.copy(quaternion);
    if (this.lit) enableShadows(object);
    // By now the scene may be gone, or the object it goes in
    const isWanted = () => epoch === this.epoch && (parent === this.root || isInside(parent, this.root));
    await this.activate(part, isWanted, () => parent.add(object), { spawn, object });
    return object;
  }

  /**
   * Replace everything by another scene of the project. The scripts of this one are destroyed;
   * `shared`, `time` and `input` stay.
   */
  loadScene(name: string): Promise<void> {
    if (this.net.connected && name !== this.sceneName) return this.net.follow(name);
    return this.changeScene(name);
  }

  /** @internal */
  changeScene(name: string): Promise<void> {
    this.queue = this.queue.then(async () => {
      const { epoch } = this;
      try {
        if (!this.options.loadScene) throw new Error('this game was not told where its scenes are');
        const data = await this.options.loadScene(name);
        if (epoch !== this.epoch) return;
        this.net.clearScene();
        this.clear();
        this.sceneName = name;
        await this.open(data);
        if (!this.opening) this.options.onScene?.(data, name);
      } catch (error) {
        this.report(`Could not load the scene ${name}: ${messageOf(error)}`, error);
      }
    });
    return this.queue;
  }

  /** @internal Build the objects of a scene file and put their scripts on them. */
  async open(data: SceneData): Promise<void> {
    const { epoch } = this;
    this.opening = true;
    const part = await this.assemble(this.expand(data), this.root);
    if (epoch !== this.epoch) return;
    await this.activate(part, () => epoch === this.epoch, () => {
      if (!this.lights.length) return;
      this.everywhere = new HemisphereLight();
      applyAmbient(this.everywhere, data.lighting);
      enableShadows(this.root);
      this.root.add(this.everywhere);
    });
    if (epoch === this.epoch) this.opening = false;
  }

  private expand(data: SceneData): SceneData {
    return expandPrefabs(data, this.options.prefabs ?? {}, (message) => this.report(message, new Error(message)));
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
    this.net.removed(below);
    this.engine?.remove(below);
    this.sounds.remove(below);
    for (const [target, animator] of [...this.animators]) {
      if (!below.has(target)) continue;
      this.animators.delete(target);
      animator.dispose();
    }
    for (const target of [...this.cinemas.keys()]) {
      if (below.has(target)) this.cinemas.delete(target);
    }
    if ([...this.interfaces, ...this.canvases].some((item) => below.has(item.object))) {
      this.interfaces = this.interfaces.filter((item) => !below.has(item.object));
      this.canvases = this.canvases.filter((item) => !below.has(item.object));
      this.overlay.sync(this.interfaces, this.canvases);
    }
    if (this.lights.some((light) => below.has(light.object))) {
      this.lights = this.lights.filter((light) => !below.has(light.object));
      this.lighting.sync(this.lights);
    }
    if (this.probes.some((probe) => below.has(probe.object))) {
      this.probes = this.probes.filter((probe) => !below.has(probe.object));
      this.reflections.sync(this.probes);
      this.copies.regroup();
    }
    if (this.emitters.some((emitter) => below.has(emitter.object))) {
      this.emitters = this.emitters.filter((emitter) => !below.has(emitter.object));
      this.particleSystems.sync(this.emitters);
    }
    for (const [target, painter] of [...this.painters]) {
      if (!below.has(target)) continue;
      this.painters.delete(target);
      painter.dispose();
    }
    for (const target of below) this.effects.delete(target);
    if (this.cameraObject && below.has(this.cameraObject)) this.cameraObject = null;
    object.removeFromParent();
  }

  update(elapsed: number): void {
    if (this.opening) return this.input.endFrame();
    const dt = elapsed * this.timeScale;
    this.time += dt;
    // A pause stops this player only, not the others
    this.net.receiveState();
    // Copies: scripts may add and remove scripts
    for (const entry of [...this.running]) {
      if (entry.started || !entry.script.enabled || !this.running.includes(entry) || !this.net.runs(entry.script.object)) continue;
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
    for (const animator of this.animators.values()) animator.update(dt);
    this.net.sendState(elapsed);
    this.input.endFrame();
    // Cinema sequences run with unscaled elapsed time so timeScale ramps remain smooth
    let cinemaDroveCamera = false;
    if (this.cinemas.size) {
      const host: CinemaHost = {
        camera: this.camera,
        find: (p) => this.find(p),
        playAnimator: (obj, state, fade) => {
          const anim = this.animators.get(obj);
          if (anim) {
            try { anim.play(state, fade); } catch (error) { this.report(`Cinema animator: ${messageOf(error)}`, error); }
          }
        },
        playSound: (url, volume) => this.sounds.play(url, { volume }),
        setTimeScale: (value) => { this.timeScale = value; },
      };
      for (const player of this.cinemas.values()) {
        if (player.update(elapsed, host)) cinemaDroveCamera = true;
      }
    }
    // After the scripts, so the view does not lag a frame behind what it follows
    if (!cinemaDroveCamera && this.cameraObject) {
      aimCamera(this.camera, this.cameraObject, this.cameraObject.userData.camera, {
        find: (p) => this.find(p),
        dt: elapsed,
        time: this.time,
      });
    }
    this.particleSystems.update(dt);
    this.copies.follow();
    this.lighting.update(this.camera);
    this.overlay.update(this.camera);
  }

  destroy(): void {
    this.net.close();
    this.clear();
    this.sounds.dispose();
    this.overlay.dispose();
    this.input.stop();
    this.root.removeFromParent();
  }

  /** Take everything out of the scene. */
  private clear(): void {
    this.epoch++;
    this.opening = false;
    const { running } = this;
    this.running = [];
    for (const entry of running) this.finish(entry);
    this.engine?.destroy();
    this.engine = null;
    this.behind = 0;
    this.timeScale = 1;
    this.interfaces = [];
    this.canvases = [];
    this.overlay.sync([], []);
    this.sounds.clear();
    for (const animator of this.animators.values()) animator.dispose();
    this.animators.clear();
    this.effects.clear();
    this.cinemas.clear();
    this.emitters = [];
    this.particleSystems.sync([]);
    this.copies.clear();
    this.lights = [];
    this.lighting.dispose();
    this.probes = [];
    this.reflections.dispose();
    this.everywhere = null;
    for (const painter of this.painters.values()) painter.dispose();
    this.painters.clear();
    this.cameraObject = null;
    this.root.clear();
  }

  report(message: string, error: unknown): void {
    if (this.options.onError) this.options.onError(message, error);
    else console.error(message, error);
  }

  /** Build what a scene file or a prefab lists, below `root`. Nothing runs yet. */
  private async assemble(data: SceneData, root: Object3D): Promise<Part> {
    const { options } = this;
    const attempt = async (what: string, load: () => Promise<Object3D> | null | undefined): Promise<Object3D | null> => {
      try {
        return await load() ?? null;
      } catch (error) {
        this.report(`Could not load ${what}: ${messageOf(error)}`, error);
        return null;
      }
    };

    // Objects the file owns. The rest of the entries change nodes inside a model.
    const owned = new Map<string, Group>();
    const items: Built[] = await Promise.all(data.objects.map(async (entry) => {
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
      let node: Object3D = owned.get(path.slice(0, depth).join('/')) ?? root;
      for (const name of path.slice(depth)) {
        const next = node.children.find((child) => nameOf(child) === name);
        if (!next) return { node, exact: false };
        node = next;
      }
      return { node, exact: true };
    };

    for (const { path, object } of items) if (object) resolve(path.slice(0, -1)).node.add(object);
    for (const item of items) {
      if (!item.object) {
        const { node, exact } = resolve(item.path);
        if (exact) item.object = node;
      }
      if (item.object) applyEntry(item.object, item.entry);
    }
    for (const path of data.deleted ?? []) {
      const { node, exact } = resolve(path.split('/'));
      if (exact && node !== root) node.removeFromParent();
    }
    for (const { entry, object } of items) if (object && entry.components && SHAPE in entry.components) object.add(createShape(entry.components[SHAPE]));
    return { root, items, owned: new Set(owned.values()) };
  }

  /** Bring what was built to life. `attach` puts it in the scene. Does nothing when the scene is gone by then. */
  private async activate({ root, items, owned }: Part, isWanted: () => boolean, attach: () => void, instance: { spawn: NetSpawn | null; object: Object3D } | null = null): Promise<void> {
    const present = items.flatMap(({ entry, object, path }) =>
      (object && isInside(object, root) ? [{ entry, object, path, components: entry.components ?? {} }] : []));
    const having = (type: string) => present.flatMap((item) => (type in item.components ? [{ ...item, data: item.components[type] }] : []));

    const paintings: Painting[] = having(MATERIAL).sort((a, b) => a.path.length - b.path.length)
      .map(({ object, data, entry }) => ({ object, data, fromFile: !entry.isEmpty }));
    if (paintings.length) {
      const painter = new Painter({
        loadTexture: this.options.loadTexture ?? ((url) => new TextureLoader().loadAsync(url)),
        onError: (message, error) => this.report(message, error),
      });
      const target = root === this.root ? root : root.children[0]!;
      this.painters.set(target, painter);
      await painter.sync(paintings, (node) => owned.has(node));
      if (!isWanted()) return this.dropPainter(target);
    }

    const solid = present.filter(({ components }) => needsPhysics(components));
    if (solid.length && !this.engine) {
      try {
        const engine = await Physics.load({
          contact: (kind, entered, object, other) => this.contact(kind, entered, object, other),
          report: (message, error) => this.report(message, error),
        });
        // Several objects may have asked for it at once
        if (!isWanted() || this.engine) engine.destroy();
        else this.engine = engine;
      } catch (error) {
        this.report(`Could not start physics: ${messageOf(error)}`, error);
      }
    }
    if (!isWanted()) return this.dropPainter(root.children[0]);

    // From here on nothing waits, so no frame sees half an object
    const lights = having(LIGHT);
    this.lights.push(...lights.map(({ object, data }) => ({ object, data })));
    attach();
    if (lights.length) this.lighting.sync(this.lights);
    const probes = having(REFLECTION_PROBE);
    if (probes.length) {
      this.probes.push(...probes.map(({ object, data }) => ({ object, data })));
      this.reflections.sync(this.probes);
      this.copies.regroup();
    }
    const emitters = having(PARTICLES);
    if (emitters.length) {
      this.emitters.push(...emitters.map(({ object, data }) => ({ object, data })));
      this.root.add(this.particleSystems.root);
      for (const system of this.particleSystems.sync(this.emitters)) if (system.values.playOnStart) system.play();
    }
    if (this.engine && solid.length) {
      this.root.updateMatrixWorld(true);
      this.engine.build(solid);
      // A step here would run the contacts of a game that is already going
      if (root === this.root) this.engine.settle();
    }
    if (root === this.root) this.copies.add(staticMeshes(present, owned));
    this.net.register(present, instance);
    for (const { object, data } of having(POST_PROCESSING)) this.effects.set(object, readPost(data));
    // The camera in the player of someone else is theirs
    const foreign = instance?.spawn != null && instance.spawn.owner !== this.net.id;
    for (const { object, data } of having(DOLLY_TRACK)) {
      object.userData.dollyTrack = data;
    }
    for (const { object, data, entry } of having(CAMERA)) {
      object.userData.camera = data;
      if (foreign) continue;
      if ((data as { enabled?: unknown } | null)?.enabled !== false && entry.visible !== false) this.cameraObject ??= object;
    }
    for (const { object, data } of having(CINEMA)) {
      this.cinemas.set(object, new CinemaPlayer(data));
    }
    const interfaces = having(UI);
    const canvases = having(CANVAS);
    if (interfaces.length || canvases.length) {
      this.canvases.push(...canvases.map(({ object, data }) => ({ object, data })));
      this.interfaces.push(...interfaces.map(({ object, data }) => ({ object, data })));
      this.overlay.sync(this.interfaces, this.canvases);
      const { root } = this.overlay;
      if (root && !root.parentNode) (this.options.screen ?? document.body).append(root);
    }
    for (const { object, data } of having(ANIMATOR)) {
      if ((data as { enabled?: unknown } | null)?.enabled === false) continue;
      const model = animatedPart(object);
      const complain = (message: string) => this.report(`Animator on ${nameOf(object)}: ${message}`, new Error(message));
      if (model) this.animators.set(object, new Animator(model, data, complain));
      else complain('there is no model with animations on this object or inside it');
    }
    for (const { object, data } of having(AUDIO_SOURCE)) {
      try {
        this.sounds.add(object, data);
      } catch (error) {
        this.report(`Audio Source on ${nameOf(object)}: ${messageOf(error)}`, error);
      }
    }
    for (const { object, components } of present) {
      for (const [type, values] of Object.entries(components)) {
        const Class = this.options.scripts[type];
        if (Class) this.addScript(object, Class, (values ?? {}) as Record<string, unknown>, type);
      }
    }
  }

  private dropPainter(target: Object3D | undefined): void {
    if (!target) return;
    this.painters.get(target)?.dispose();
    this.painters.delete(target);
  }

  private each(action: (script: Script) => unknown): void {
    // A copy: scripts may add and remove scripts
    for (const entry of [...this.running]) {
      if (entry.started && entry.script.enabled && this.running.includes(entry) && this.net.runs(entry.script.object)) this.run(entry, () => action(entry.script));
    }
  }

  /** @internal Call something on the scripts of an object, or on all of them. */
  tell(object: Object3D | null, action: (script: Script) => unknown): void {
    for (const entry of [...this.running]) {
      if (!entry.script.enabled || !this.running.includes(entry)) continue;
      if (object && !isInside(entry.script.object, object)) continue;
      this.run(entry, () => action(entry.script));
    }
  }

  /** @internal */
  bodyOf(object: Object3D) {
    return this.engine?.body(object) ?? null;
  }

  /** @internal Whether the root of a prefab has one of these components. */
  prefabHas(prefab: string, types: readonly string[]): boolean {
    if (!Object.hasOwn(this.options.prefabs ?? {}, prefab)) return false;
    const [root] = this.expand({ objects: [{ name: prefab, prefab, isEmpty: true }] }).objects;
    return types.some((type) => type in (root?.components ?? {}));
  }

  private click({ object, values }: UiElement): void {
    this.each((script) => { if (script.object === object) return script.onClick(); });
    if (values.goTo) void this.loadScene(values.goTo);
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

/** The meshes of static objects. Objects in a static one are static too, unless it is so for itself only. */
function staticMeshes(items: readonly { entry: SceneEntry; object: Object3D }[], owned: ReadonlySet<Object3D>): Set<Mesh> {
  const found = new Set<Mesh>();
  const collect = (node: Object3D, selfOnly: boolean) => {
    if ((node as Mesh).isMesh) found.add(node as Mesh);
    for (const child of node.children) if (!selfOnly || !owned.has(child)) collect(child, selfOnly);
  };
  for (const { entry, object } of items) if (entry.static) collect(object, entry.staticSelfOnly === true);
  return found;
}

/** Not in a part the scene file deleted. */
function isInside(object: Object3D, root: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) if (node === root) return true;
  return false;
}

/** Build the objects of a scene file and put their scripts on them. */
export async function createGame(data: SceneData, options: GameOptions): Promise<Game> {
  const game = new Game(options);
  await game.open(data);
  return game;
}

/** Name script classes after their files, for `import.meta.glob('./scripts/[A-Z]*.ts', { eager: true })`. */
export function scriptsFrom(modules: Readonly<Record<string, unknown>>): Record<string, ScriptClass> {
  return Object.fromEntries(Object.entries(modules).map(([file, module]) => [
    file.split('/').at(-1)!.replace(/\.[jt]s$/, ''), (module as { default: ScriptClass }).default,
  ]));
}
