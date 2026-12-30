import {
  CAMERA, CinemaPlayer, Input, POST_PROCESSING, PostProcessor, ReplayRecorder, aimCamera, animatedPart, applyAmbient, applyReplayFrame,
  createGame, enableShadows, readPost, type Game, type NetTransport, type ReplayClip, type SceneData, type ScriptClass, stretchOf,
} from 'creeper';
import {
  AudioLoader, Box3, Box3Helper, Color, DirectionalLight, GridHelper, Group, HemisphereLight, Light, Matrix4, Object3D, Plane,
  Mesh, PerspectiveCamera, Quaternion, Raycaster, Scene, Timer, Vector2, Vector3, WebGLRenderer,
  type Camera, type Intersection, type LineBasicMaterial, type Material,
} from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { ViewHelper } from 'three/examples/jsm/helpers/ViewHelper.js';
import type { Editor } from '../../application/editor';
import type { EditorState } from '../../application/editorState';
import type {
  CinemaViewportState, PlayWorld, ReplayCameraMode, ReplaySummary, VideoRenderOptions, Viewport, ViewportStats,
} from '../../application/ports';
import { Store } from '../../application/store';
import type { CinemaSequence } from '../../domain/cinema';
import type { JsonObject } from '../../domain/json';
import { componentsOf, instanceIdOf } from '../../domain/prefab';
import type { Project } from '../../domain/project';
import { ancestorsOf, topmost, type Entity, type EntityId, type SceneDocument } from '../../domain/scene';
import { UI_COMPONENT, isLaidOut } from '../../domain/ui';
import { normalizeTransform, type Transform, type Vec3 } from '../../domain/transform';
import { serializeScene } from '../format/sceneFormat';
import { ConsoleCapture } from '../scripts/consoleCapture';
import { AudioMeter, SILENCE, type AudioLevels } from './AudioMeter';
import { CameraRig } from './CameraRig';
import { DrawCounter } from './DrawCounter';
import { FrameMeter } from './FrameMeter';
import { isHelper } from './gizmos';
import { ModelLoader } from './ModelLoader';
import { SceneMirror, findNode, readTransform } from './SceneMirror';
import { Sky } from './Sky';
import { VideoRecorder } from './VideoRecorder';

const SNAP = { translate: 0.5, rotate: Math.PI / 12, scale: 0.1 };
const CLICK_DISTANCE = 4;
/** Objects on this layer are clicked through. */
const UNPICKABLE_LAYER = 'IgnoreRaycast';
const GROUND = new Plane(new Vector3(0, 1, 0), 0);
const MAX_OUTLINES = 60;
/** Milliseconds without a change before reflections are taken again. */
const REFLECTION_DELAY = 150;
/** The picture of the selected camera, in CSS pixels and as a part of the panel. */
const PREVIEW = { margin: 10, border: 2, part: 0.28 };

interface Drag {
  readonly startInverse: Matrix4;
  readonly items: readonly { id: EntityId; object: Object3D; world: Matrix4; before: Transform }[];
}

export class ThreeViewport implements Viewport {
  readonly stats = new Store<ViewportStats>({
    loadingModels: 0, ...SILENCE, fps: null, frameMs: 0, renderMs: 0, drawCalls: 0, savedCalls: 0, triangles: 0, vertices: 0,
    materialChanges: 0, shadowCasters: 0, skinnedMeshes: 0, animations: 0, width: 0, height: 0, screenBytes: 0,
  });
  readonly cinema = new Store<CinemaViewportState>({
    previewActive: false,
    lookThrough: false,
    letterbox: 'Free',
    guides: false,
    recording: { status: 'idle', progress: 0, elapsed: 0, frames: 0, lastFile: null, error: null },
    replayAutoRecord: false,
    replayRecording: false,
    replays: [],
    activeReplayId: null,
    replayCameraMode: 'original',
    replayFollowPath: '',
  });
  private readonly videoRecorder = new VideoRecorder();
  private readonly replayRecorder = new ReplayRecorder(30, 120);
  private readonly replayClips = new Map<string, ReplayClip>();
  private readonly cinemaCamera = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  private mirrorSnapshot: Map<Object3D, { pos: Vector3; quat: Quaternion; scale: Vector3; visible: boolean }> | null = null;
  private readonly meter = new FrameMeter((rate) => this.stats.set({ ...rate, ...this.readAudio() }));
  private readonly audio = new AudioMeter();
  private readonly counter: DrawCounter;
  /** Color shown, color and depth being drawn; the last two once for each antialiasing sample. */
  private readonly bytesPerPixel: number;
  readonly models: ModelLoader;

  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly post = new PostProcessor(this.renderer);
  private readonly canvas = this.renderer.domElement;
  private readonly world = new Scene();
  private readonly sky = new Sky();
  private readonly grid = new GridHelper(400, 80, 0x707070, 0x4e4e4e);
  private readonly outlines = new Group();
  /** For scenes without a light of their own. */
  private readonly sun = new DirectionalLight(0xffffff, 2.2);
  private readonly ambient = new HemisphereLight();
  private readonly rig: CameraRig;
  private readonly gizmo: TransformControls;
  private readonly preview = new PerspectiveCamera();
  private readonly pivot = new Object3D();
  private readonly compass: ViewHelper;
  private readonly mirror: SceneMirror;
  private readonly raycaster = new Raycaster();
  private readonly timer = new Timer();
  private drag: Drag | null = null;
  private last: EditorState | null = null;
  private frameScene: string | null = null;
  private frameRequested = false;
  private reflectionTimer: ReturnType<typeof setTimeout> | undefined;
  private mounted = false;
  private gridShown = true;
  private uiShown = true;
  private game: Game | null = null;
  private playToken = 0;
  /** Settings of the scene a running game went to. */
  private surround: JsonObject | null = null;
  private capture: ConsoleCapture | null = null;
  private playMaterials: Map<Material, Material> | null = null;

  constructor(
    private readonly editor: Editor,
    hrefOf: (assetUrl: string) => string | null,
    private readonly scriptsOf: () => Readonly<Record<string, ScriptClass>>,
    private readonly net?: NetTransport,
  ) {
    this.scalePicture(1);
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = true; // costs nothing until a script adds a light that casts shadows
    this.counter = new DrawCounter(this.renderer);
    const gl = this.renderer.getContext();
    this.bytesPerPixel = 4 + 8 * Math.max(1, gl.getParameter(gl.SAMPLES) as number);
    this.canvas.style.display = 'block';
    this.canvas.tabIndex = 0;
    this.raycaster.firstHitOnly = true;

    this.models = new ModelLoader(this.renderer, hrefOf);
    this.mirror = new SceneMirror({
      loadModel: (url) => this.models.instantiate(url),
      loadPreview,
      loadTexture: this.models.loadTexture,
      hrefOf: this.models.hrefOf,
      onChange: () => this.onMirrorChange(),
      onError: (message) => editor.log('error', message),
    });

    this.rig = new CameraRig(this.canvas, this.invalidate);
    this.gizmo = new TransformControls(this.rig.camera, this.canvas);
    this.gizmo.setSize(0.8);
    this.compass = new ViewHelper(this.rig.camera, this.canvas);
    this.compass.center = this.rig.orbit.target;

    this.sun.position.set(40, 80, 30);
    this.grid.position.y = -0.01;
    Object.assign(this.grid.material, { transparent: true, opacity: 0.35, depthWrite: false });
    this.world.background = new Color(0x2b2b2b);
    this.world.add(this.sky, this.grid, this.ambient, this.sun, this.mirror.root, this.pivot, this.outlines, this.gizmo.getHelper());

    this.bindGizmo();
    this.bindPointer();
    this.bindUi();
    editor.store.subscribe(() => this.onState());
    this.onState();
  }

  // --- Panel ---------------------------------------------------------------------

  mount(container: HTMLElement): () => void {
    container.append(this.canvas);
    if (this.mirror.overlay.root) container.append(this.mirror.overlay.root);
    this.mounted = true;
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = container;
      if (!width || !height) return;
      this.renderer.setSize(width, height);
      this.rig.camera.aspect = width / height;
      this.rig.camera.updateProjectionMatrix();
      this.draw(); // resizing clears the canvas; waiting a frame would flicker
    });
    observer.observe(container);
    this.invalidate();
    return () => {
      observer.disconnect();
      this.mounted = false;
      this.canvas.remove();
      this.mirror.overlay.root?.remove();
    };
  }

  setUiVisible(visible: boolean): void {
    this.uiShown = visible;
    this.showUi(!this.game);
  }

  private showUi(shown: boolean): void {
    const { root } = this.mirror.overlay;
    if (root) root.style.display = shown && this.uiShown ? 'block' : 'none';
    this.invalidate();
  }

  setGridVisible(visible: boolean): void {
    this.gridShown = visible;
    this.grid.visible = visible && !this.game;
    this.invalidate();
  }

  // --- Drawing: only when something changed ------------------------------------------

  private readonly invalidate = (): void => {
    if (this.frameRequested || !this.mounted) return;
    this.frameRequested = true;
    requestAnimationFrame((time) => {
      this.frameRequested = false;
      const started = performance.now();
      this.timer.update(time);
      const dt = Math.min(this.timer.getDelta(), 0.05);
      if (this.game) {
        this.game.update(dt);
        this.scalePicture(this.game.renderScale);
        if (this.replayRecorder.recording) {
          this.replayRecorder.capture(dt, this.game.root, this.game.camera);
        }
        this.rig.mouse = !this.game.cameraObject && !this.game.input.mouseCaptured;
      }
      const animated = !this.game && this.mirror.animate(dt);
      const moving = this.rig.update(dt) || animated;
      if (this.compass.animating) this.compass.update(dt);
      const drawStarted = performance.now();
      this.draw();
      const finished = performance.now();
      const continues = moving || this.compass.animating || this.game !== null;
      this.meter.frame(time, finished - started, finished - drawStarted, continues);
      if (continues) this.invalidate();
    });
  };

  private scalePicture(scale: number): void {
    const ratio = Math.min(devicePixelRatio, 2) * scale;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
  }

  private readAudio(): AudioLevels {
    return this.game ? this.audio.read([this.game.root, this.rig.camera]) : SILENCE;
  }

  private draw(): void {
    const { info } = this.renderer;
    info.reset();
    this.renderer.autoClear = true;
    const lookThrough = !this.game && this.cinema.getState().lookThrough;
    const hidden = lookThrough ? this.hideHelpers() : [];
    if (lookThrough) {
      const size = this.renderer.getSize(new Vector2());
      if (size.x > 0 && size.y > 0) {
        const aspect = size.x / size.y;
        if (this.cinemaCamera.aspect !== aspect) {
          this.cinemaCamera.aspect = aspect;
          this.cinemaCamera.updateProjectionMatrix();
        }
      }
    }
    const activeCamera = lookThrough ? this.cinemaCamera : this.rig.camera;
    // The game does this for its own lights
    if (!this.game) this.mirror.lighting.update(activeCamera);
    this.drawReflections(activeCamera);
    this.post.render(this.world, activeCamera, this.game?.postProcessing() ?? null);
    if (!this.game) this.mirror.overlay.update(activeCamera);
    for (const node of hidden) node.visible = true;
    const { width, height } = this.canvas;
    const { counter } = this;
    const next = {
      loadingModels: this.mirror.loading,
      drawCalls: info.render.calls, savedCalls: counter.saved, triangles: info.render.triangles, vertices: counter.vertices,
      materialChanges: counter.materialChanges, shadowCasters: counter.shadowCasters,
      skinnedMeshes: counter.skinnedMeshes, animations: counter.animations,
      width, height, screenBytes: width * height * this.bytesPerPixel + this.post.bytes,
    };

    if (!lookThrough) this.drawPreview();
    this.renderer.autoClear = false;
    if (!this.game?.cameraObject && !lookThrough && this.zoom() === 1) this.compass.render(this.renderer);
    counter.reset();
    const current = this.stats.getState();
    if ((Object.keys(next) as (keyof typeof next)[]).some((key) => next[key] !== current[key])) this.stats.set(next);
  }

  private drawReflections(camera: Camera): void {
    const reflections = (this.game ?? this.mirror).reflections;
    const shown = reflections.due ? this.hideHelpers() : [];
    reflections.update(this.renderer, this.world, camera);
    for (const node of shown) node.visible = true;
  }

  /** What is drawn for the author only. Returns what was visible. */
  private hideHelpers(): Object3D[] {
    const shown: Object3D[] = [this.grid, this.outlines, this.gizmo.getHelper()].filter((o) => o.visible);
    // Lights are helpers too, as nothing of them can be clicked, but pictures need them
    this.mirror.root.traverseVisible((node) => { if (isHelper(node) && !(node instanceof Light)) shown.push(node); });
    for (const node of shown) node.visible = false;
    return shown;
  }

  /** What the selected camera sees, in a corner. */
  private drawPreview(): void {
    const { scene, selection } = this.editor.state;
    const id = selection.at(-1);
    const entity = id !== undefined ? scene?.entities.get(id) : undefined;
    const components = entity && componentsOf(entity, this.editor.state.prefabs);
    const data = components?.[CAMERA];
    const object = data !== undefined && !this.game ? this.mirror.objectOf(id!) : null;
    if (!object) return;
    const hidden = this.hideHelpers();

    const { renderer, preview } = this;
    const size = renderer.getSize(new Vector2());
    const { margin, border, part } = PREVIEW;
    const width = Math.round(size.x * part);
    const height = Math.round(size.y * part);
    if (preview.aspect !== width / height) {
      preview.aspect = width / height;
      preview.updateProjectionMatrix();
    }
    aimCamera(preview, object, data, { find: (p) => findNode(this.mirror.root, p.split('/')), time: 0 });
    this.mirror.lighting.update(preview);
    renderer.setScissorTest(true);
    renderer.setScissor(margin, margin, width + 2 * border, height + 2 * border);
    renderer.setClearColor(0xffa31a);
    renderer.clear();
    renderer.setScissor(margin + border, margin + border, width, height);
    renderer.setViewport(margin + border, margin + border, width, height);
    this.post.render(this.world, preview, POST_PROCESSING in components! ? readPost(components[POST_PROCESSING]) : null);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
    renderer.setScissor(0, 0, size.x, size.y);
    for (const node of hidden) node.visible = true;
  }

  // --- Playing ---------------------------------------------------------------------------

  async play(project: Project, scene: SceneDocument, { prefabs, loadScene }: PlayWorld): Promise<boolean> {
    this.stop();
    const token = ++this.playToken;
    const materials = new Map<Material, Material>();
    const capture = new ConsoleCapture((messages) => this.editor.logFromGame(messages));
    this.capture = capture;
    const write = (document: SceneDocument) => serializeScene(document) as unknown as SceneData;
    const game = await createGame(write(scene), {
      camera: this.rig.camera,
      input: new Input(),
      scripts: this.scriptsOf(),
      ...(this.net ? { net: this.net } : {}),
      title: project.name,
      scene: scene.name,
      loadModel: async (url) => ownMaterials(await this.models.instantiate(url), materials),
      loadTexture: this.models.loadTexture,
      hrefOf: this.models.hrefOf,
      screen: this.canvas.parentElement ?? undefined,
      loadSound: async (url) => {
        const href = this.models.hrefOf(url);
        if (!href) throw new Error('file not found');
        return new AudioLoader().loadAsync(href);
      },
      prefabs: Object.fromEntries([...prefabs].map(([name, prefab]) => [name, write(prefab)])),
      loadScene: async (name) => write(await loadScene(name)),
      onScene: (data) => {
        this.surround = data as unknown as JsonObject;
        this.sky.apply(project.settings.sky, this.surround.sky);
        this.updateLight();
      },
      build: (type) => (project.previews[type] ? loadPreview(project, type) : null),
      onError: (message, error) => {
        capture.nativeError(message, error);
        capture.flush(); // keep the order
        this.editor.log('error', message);
      },
    });
    if (token !== this.playToken) {
      game.destroy();
      return false;
    }
    this.game = game;
    this.playMaterials = materials;
    this.stopCinemaPreview();
    this.showAuthoring(false);
    this.rig.lend();
    this.rig.mouse = !game.cameraObject;
    this.world.add(game.root);
    game.input.listen(this.canvas);
    this.canvas.focus({ preventScroll: true });
    if (this.cinema.getState().replayAutoRecord) {
      this.replayRecorder.start();
      this.cinema.set({ replayRecording: true });
    }
    this.invalidate();
    return true;
  }

  stop(): void {
    this.playToken++;
    const { game } = this;
    if (this.replayRecorder.recording) {
      const clip = this.replayRecorder.stop(`${this.editor.state.scene?.name ?? 'Scene'} · ${new Date().toLocaleTimeString()}`);
      if (clip) {
        this.replayClips.set(clip.id, clip);
        this.syncReplaySummaries();
      }
      this.cinema.set({ replayRecording: false });
    }
    this.game = null;
    game?.destroy();
    if (this.surround) {
      this.surround = null;
      this.sky.apply(this.editor.state.project?.settings.sky, this.editor.state.scene?.settings.sky);
    }
    this.capture?.stop();
    this.capture = null;
    this.audio.stop();
    if (!game) return;
    for (const material of this.playMaterials?.values() ?? []) material.dispose();
    this.playMaterials = null;
    this.scalePicture(1);
    this.rig.takeBack();
    this.showAuthoring(true);
    this.updateSelection();
    this.invalidate();
  }

  /** The scene being edited and its helpers make way for the running copy. */
  private showAuthoring(shown: boolean): void {
    this.mirror.root.visible = shown;
    this.showUi(shown);
    this.outlines.visible = shown;
    this.grid.visible = shown && this.gridShown;
    if (!shown) this.gizmo.detach();
    this.updateLight();
  }

  /** A scene with lights has only those; the running game brings its ambient light too. */
  private updateLight(): void {
    const lit = this.game ? this.game.lit : this.mirror.lighting.any;
    this.sun.visible = !lit;
    this.ambient.visible = !(this.game && lit);
    applyAmbient(this.ambient, (this.surround ?? this.editor.state.scene?.settings)?.lighting);
  }

  // --- Following the editor state ------------------------------------------------------

  private onState(): void {
    const { state } = this.editor;
    const { last } = this;
    this.last = state;
    if (state.scene !== last?.scene || state.project !== last?.project || state.prefabs !== last?.prefabs) {
      if (state.scene && (state.scene.name !== last?.scene?.name || state.scene.prefab !== last?.scene?.prefab)) this.frameScene = state.scene.name;
      this.mirror.sync(state.project, state.scene, state.prefabs);
      this.sky.apply(state.project?.settings.sky, state.scene?.settings.sky);
      this.updateLight();
    }
    if (state.scene !== last?.scene || state.selection !== last?.selection || state.tool !== last?.tool || state.space !== last?.space) {
      this.updateSelection();
    }
    if (state.snap !== last?.snap) {
      this.gizmo.setTranslationSnap(state.snap ? SNAP.translate : null);
      this.gizmo.setRotationSnap(state.snap ? SNAP.rotate : null);
      this.gizmo.setScaleSnap(state.snap ? SNAP.scale : null);
    }
    this.invalidate();
  }

  private onMirrorChange(): void {
    // While a number is dragged there is a change for every step
    clearTimeout(this.reflectionTimer);
    this.reflectionTimer = setTimeout(() => {
      this.mirror.reflections.refresh();
      this.invalidate();
    }, REFLECTION_DELAY);
    if (this.mirror.loading !== this.stats.getState().loadingModels) this.stats.set({ loadingModels: this.mirror.loading });
    if (this.frameScene && this.mirror.loading === 0 && !this.game) this.frameStart();
    if (!this.drag && this.last) this.updateSelection();
    this.invalidate();
  }

  /** First look at a scene: around a marker such as the player spawn, else the whole scene. */
  private frameStart(): void {
    const { state } = this.editor;
    if (state.scene?.name !== this.frameScene) return;
    this.frameScene = null;
    const bounds = new Box3();
    const marked = [...state.scene!.entities.values()].find((e) =>
      Object.keys(e.components).some((type) => state.project?.components[type]?.gizmo === 'marker'));
    const marker = marked && this.mirror.objectOf(marked.id);
    if (marker) bounds.setFromCenterAndSize(marker.getWorldPosition(new Vector3()), new Vector3(30, 10, 30));
    else for (const id of state.scene!.entities.keys()) bounds.union(this.mirror.boundsOf(id));
    this.rig.frame(bounds);
  }

  private updateSelection(): void {
    if (this.game) return;
    const { selection, tool, space } = this.editor.state;
    this.mirror.select(selection);
    for (const outline of [...this.outlines.children] as Box3Helper[]) {
      outline.geometry.dispose();
      (outline.material as LineBasicMaterial).dispose();
      outline.removeFromParent();
    }
    for (const id of selection.slice(-MAX_OUTLINES)) {
      const bounds = this.mirror.boundsOf(id);
      if (!bounds.isEmpty()) this.outlines.add(new Box3Helper(bounds, new Color(id === selection.at(-1) ? 0xffa31a : 0xb87614)));
    }
    if (this.drag) return;
    const { scene, prefabs } = this.editor.state;
    const entity = scene?.entities.get(selection.at(-1) ?? '');
    const primary = entity && !isLaidOut(componentsOf(entity, prefabs)) ? this.mirror.objectOf(entity.id) : null;
    if (!primary || tool === 'select') {
      this.gizmo.detach();
      return;
    }
    primary.updateWorldMatrix(true, false);
    primary.matrixWorld.decompose(this.pivot.position, this.pivot.quaternion, this.pivot.scale);
    this.pivot.scale.setScalar(1);
    this.pivot.updateMatrixWorld(true);
    this.gizmo.setMode(tool);
    this.gizmo.setSpace(space);
    this.gizmo.attach(this.pivot);
  }

  // --- Dragging the gizmo -----------------------------------------------------------------

  private bindGizmo(): void {
    this.gizmo.addEventListener('change', this.invalidate);
    this.gizmo.addEventListener('dragging-changed', ({ value }) => {
      this.rig.orbit.enabled = !value;
      if (value) this.beginDrag();
      else this.endDrag();
    });
    this.gizmo.addEventListener('objectChange', () => this.moveDrag());
  }

  private beginDrag(): void {
    const { scene, selection } = this.editor.state;
    if (!scene) return;
    this.pivot.updateMatrixWorld(true);
    this.drag = {
      startInverse: this.pivot.matrixWorld.clone().invert(),
      items: topmost(scene, selection).flatMap((id) => {
        const object = this.mirror.objectOf(id);
        return object ? [{ id, object, world: object.matrixWorld.clone(), before: scene.entities.get(id)!.transform }] : [];
      }),
    };
  }

  private moveDrag(): void {
    if (!this.drag) return;
    this.pivot.updateMatrixWorld(true);
    const change = this.pivot.matrixWorld.clone().multiply(this.drag.startInverse);
    for (const { object, world } of this.drag.items) {
      const local = object.parent!.matrixWorld.clone().invert().multiply(change).multiply(world);
      local.decompose(object.position, object.quaternion, object.scale);
    }
    this.mirror.root.updateMatrixWorld(true);
    this.editor.previewTransforms(this.dragResult(this.drag));
    this.updateSelection();
  }

  /** Only the values the tool is about change; the rest would pick up rounding noise. */
  private dragResult({ items }: Drag): Map<EntityId, Transform> {
    const { tool } = this.editor.state;
    return new Map(items.map(({ id, object, before }) => {
      const now = normalizeTransform(readTransform(object));
      return [id, {
        position: now.position,
        rotation: tool === 'rotate' ? now.rotation : before.rotation,
        scale: tool === 'scale' ? now.scale : before.scale,
      }];
    }));
  }

  private endDrag(): void {
    const { drag } = this;
    if (!drag) return;
    const result = this.dragResult(drag);
    this.drag = null;
    this.editor.setTransforms(result);
    this.mirror.refresh(result.keys());
  }

  // --- Clicking ------------------------------------------------------------------------------

  private bindPointer(): void {
    const down = new Vector2();
    let gizmoUsed = false;
    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.focus({ preventScroll: true });
      down.set(e.clientX, e.clientY);
      gizmoUsed = this.gizmo.dragging;
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (e.button !== 0 || gizmoUsed || down.distanceTo(new Vector2(e.clientX, e.clientY)) > CLICK_DISTANCE) return;
      if (!this.game?.cameraObject && this.zoom() === 1 && this.compass.handleClick(e)) return this.invalidate();
      if (this.game) return;
      this.click(e);
    });
    this.canvas.addEventListener('dblclick', (e) => { if (!this.game) this.doubleClick(e); });
  }

  /** Click the UI of the scene to select it, and drag it to another place. */
  private bindUi(): void {
    const { overlay } = this.mirror;
    let gesture = 0;
    overlay.root?.addEventListener('pointerdown', (down) => {
      const element = down.button === 0 ? overlay.from(down.target) : null;
      const inner = element && this.mirror.entityOf(element.object);
      const entity = element && this.entityOf(element.object);
      if (!element?.node || !inner || !entity) return;
      down.preventDefault();
      this.canvas.focus({ preventScroll: true });
      if (down.ctrlKey || down.metaKey || down.shiftKey) return this.editor.toggleSelected(entity.id);
      this.editor.select([entity.id]);
      // What a panel arranges, and what is inside a prefab, has no place of its own
      if (element.placement === 'row' || inner.id !== entity.id) return;

      const { node, values: { x, y, anchor } } = element;
      const [wide, tall] = stretchOf(anchor);
      const scale = overlay.scaleOf(element) * this.zoom();
      const mergeKey = `ui-drag-${++gesture}`;
      const listening = new AbortController();
      const { signal } = listening;
      const step = this.editor.state.snap ? 10 : 1;
      const to = (from: number, moved: number) => (Math.abs(moved) < 0.5 ? from : Math.round((from + moved) / step) * step);
      const offset = (event: PointerEvent) => [
        wide ? 0 : to(x, (event.clientX - down.clientX) / scale) - x, tall ? 0 : to(y, (event.clientY - down.clientY) / scale) - y,
      ] as const;
      const moved = (event: PointerEvent) => Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > CLICK_DISTANCE;
      let dragging = false;
      const end = () => {
        listening.abort();
        node.style.translate = 'none';
      };
      window.addEventListener('pointermove', (event) => {
        dragging ||= moved(event);
        const [dx, dy] = offset(event);
        if (dragging) node.style.translate = `${dx}px ${dy}px`;
      }, { signal });
      window.addEventListener('pointerup', (event) => {
        end();
        if (!dragging) return;
        const [dx, dy] = offset(event);
        this.editor.setComponentField(UI_COMPONENT, 'x', x + dx, mergeKey);
        this.editor.setComponentField(UI_COMPONENT, 'y', y + dy, mergeKey);
      }, { signal });
      window.addEventListener('pointercancel', end, { signal });
    });
  }

  /** Pixels of the page in a pixel of the canvas; below 1 when a device preview is shrunk to fit. */
  private zoom(): number {
    const { clientWidth } = this.canvas;
    const zoom = clientWidth ? this.canvas.getBoundingClientRect().width / clientWidth : 1;
    return Math.abs(zoom - 1) < 0.01 ? 1 : zoom;
  }

  private aim(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    ), this.rig.camera);
  }

  private hits(accept: (object: Object3D) => boolean = () => true): Intersection | undefined {
    const shown = (object: Object3D) => {
      for (let node: Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
      return true;
    };
    return this.raycaster.intersectObject(this.mirror.root, true).find(({ object }) => {
      if (!shown(object) || !accept(object)) return false;
      const entity = this.entityOf(object);
      const { scene } = this.editor.state;
      return entity && scene && [entity, ...ancestorsOf(scene, entity.id)].every((e) => e.layer !== UNPICKABLE_LAYER);
    });
  }

  /** The object of the scene a three.js object is part of; for the content of a prefab, its instance. */
  private entityOf(object: Object3D): Entity | null {
    const entity = this.mirror.entityOf(object);
    return entity && (this.editor.state.scene?.entities.get(instanceIdOf(entity.id)) ?? null);
  }

  private click(event: PointerEvent): void {
    this.aim(event.clientX, event.clientY);
    const hit = this.hits();
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const { scene, selection } = this.editor.state;
    let entity = hit ? this.entityOf(hit.object) : null;
    if (!entity || !scene) {
      if (!additive) this.editor.select([]);
      return;
    }
    // A click selects the whole model first, and an edited node inside it on the next click
    if (entity.kind === 'override') {
      const model = ancestorsOf(scene, entity.id).find((e) => e.kind !== 'override');
      const inside = model && [model.id, ...selection].some((id) => selection.includes(id)
        && (id === model.id || ancestorsOf(scene, id).some((a) => a.id === model.id)));
      if (model && !inside) entity = model;
    }
    if (additive) this.editor.toggleSelected(entity.id);
    else this.editor.select([entity.id]);
  }

  private doubleClick(event: MouseEvent): void {
    this.aim(event.clientX, event.clientY);
    const hit = this.hits((object) => !isHelper(object));
    const entity = hit && this.entityOf(hit.object);
    if (!hit || !entity) return;
    if (entity.kind !== 'model') return this.editor.select([entity.id]);
    const model = this.mirror.objectOf(entity.id)!;
    const path: string[] = [];
    for (let node = hit.object; node !== model; node = node.parent!) path.unshift(node.name || node.type);
    this.editor.editModelNode(entity.id, path);
  }

  // --- Questions from use cases ------------------------------------------------------------------

  entityAt(clientX: number, clientY: number): EntityId | null {
    this.aim(clientX, clientY);
    const hit = this.hits((object) => !isHelper(object));
    return hit ? this.entityOf(hit.object)?.id ?? null : null;
  }

  uiAt(target: EventTarget): EntityId | null {
    const element = this.mirror.overlay.from(target);
    return element && (this.entityOf(element.object)?.id ?? null);
  }

  pointAt(clientX: number, clientY: number): Vec3 {
    this.aim(clientX, clientY);
    const point = this.hits((object) => !isHelper(object))?.point ?? this.raycaster.ray.intersectPlane(GROUND, new Vector3());
    // Near the horizon the ground is kilometres away
    return point && point.distanceTo(this.rig.camera.position) < 1000 ? point.toArray() : this.focusPoint();
  }

  focusPoint(): Vec3 {
    return this.rig.orbit.target.toArray();
  }

  viewTransform(): Transform {
    // Flying leaves the camera with its angles in another order than scenes use
    const { position, quaternion } = this.rig.camera;
    const seen = new Object3D();
    seen.position.copy(position);
    seen.quaternion.copy(quaternion);
    return normalizeTransform(readTransform(seen));
  }

  focus(ids: readonly EntityId[]): void {
    const bounds = new Box3();
    for (const id of ids) {
      const part = this.mirror.boundsOf(id);
      const object = this.mirror.objectOf(id);
      if (part.isEmpty() && object) part.setFromCenterAndSize(object.getWorldPosition(new Vector3()), new Vector3(2, 2, 2));
      bounds.union(part);
    }
    this.rig.frame(bounds);
  }

  dropDistances(ids: readonly EntityId[]): Map<EntityId, number> {
    const distances = new Map<EntityId, number>();
    for (const id of ids) {
      const own = this.mirror.objectOf(id);
      if (!own) continue;
      const bounds = this.mirror.boundsOf(id);
      if (bounds.isEmpty()) bounds.expandByPoint(own.getWorldPosition(new Vector3()));
      const from = bounds.getCenter(new Vector3()).setY(bounds.max.y + 0.5);
      this.raycaster.set(from, new Vector3(0, -1, 0));
      const hit = this.hits((object) => {
        if (isHelper(object)) return false;
        for (let node: Object3D | null = object; node; node = node.parent) if (node === own) return false;
        return true;
      });
      if (hit) distances.set(id, hit.point.y - bounds.min.y);
    }
    return distances;
  }

  toParentSpace(id: EntityId, worldOffset: Vec3): Vec3 {
    const parent = this.mirror.objectOf(id)?.parent;
    if (!parent) return worldOffset;
    const inverse = parent.matrixWorld.clone().invert();
    const origin = new Vector3().applyMatrix4(inverse);
    return new Vector3(...worldOffset).applyMatrix4(inverse).sub(origin).toArray();
  }

  localBounds(id: EntityId): { center: Vec3; size: Vec3 } | null {
    const object = this.mirror.objectOf(id);
    if (!object) return null;
    const bounds = this.mirror.boundsOf(id, object.matrixWorld.clone().invert());
    if (bounds.isEmpty()) return null;
    return { center: bounds.getCenter(new Vector3()).toArray(), size: bounds.getSize(new Vector3()).toArray() };
  }

  async modelBase(assetUrl: string): Promise<number> {
    const bounds = new Box3().setFromObject(await this.models.instantiate(assetUrl));
    return bounds.isEmpty() ? 0 : bounds.min.y;
  }

  clipsOf(id: EntityId): readonly string[] {
    const object = this.mirror.objectOf(id);
    const model = object && animatedPart(object);
    return model ? [...new Set(model.animations.map((clip) => clip.name))] : [];
  }

  listen(assetUrl: string, onEnd: () => void): () => void {
    const href = this.models.hrefOf(assetUrl);
    if (!href) {
      onEnd();
      return () => {};
    }
    const audio = new Audio(href);
    const stop = () => {
      audio.pause();
      onEnd();
    };
    audio.addEventListener('ended', onEnd, { once: true });
    audio.play().catch((error: unknown) => {
      // Stopping before it began is not a mistake
      if (!(error instanceof DOMException && error.name === 'AbortError')) this.editor.log('error', `Could not play ${assetUrl}`);
      onEnd();
    });
    return stop;
  }

  nodeTransform(modelId: EntityId, nodePath: readonly string[]): Transform | null {
    const model = this.mirror.objectOf(modelId);
    const node = model && findNode(model, nodePath);
    return node ? normalizeTransform(readTransform(node)) : null;
  }

  // --- Cinema Preview, Video Recorder & Rockstar Replay Director Mode -------

  private ensureMirrorSnapshot(): void {
    if (this.mirrorSnapshot) return;
    const snap = new Map<Object3D, { pos: Vector3; quat: Quaternion; scale: Vector3; visible: boolean }>();
    this.mirror.root.traverse((obj) => {
      if (obj === this.mirror.root || isHelper(obj)) return;
      snap.set(obj, {
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
        scale: obj.scale.clone(),
        visible: obj.visible,
      });
    });
    this.mirrorSnapshot = snap;
  }

  private restoreMirrorSnapshot(): void {
    if (!this.mirrorSnapshot) return;
    for (const [obj, saved] of this.mirrorSnapshot) {
      obj.position.copy(saved.pos);
      obj.quaternion.copy(saved.quat);
      obj.scale.copy(saved.scale);
      obj.visible = saved.visible;
    }
    this.mirrorSnapshot = null;
    this.mirror.root.updateMatrixWorld(true);
  }

  private findInMirror = (path: string): Object3D | null => findNode(this.mirror.root, path.split('/'));

  previewCinema(
    sequence: CinemaSequence,
    time: number,
    options?: { lookThrough?: boolean; letterbox?: string; guides?: boolean },
  ): void {
    if (this.game) return;
    this.ensureMirrorSnapshot();
    // Reset to rest pose before evaluating so removed keyframes/tracks do not leave stale values
    for (const [obj, saved] of this.mirrorSnapshot!) {
      obj.position.copy(saved.pos);
      obj.quaternion.copy(saved.quat);
      obj.scale.copy(saved.scale);
      obj.visible = saved.visible;
    }
    const player = new CinemaPlayer({ enabled: true, sequence });
    player.seek(time, { camera: this.cinemaCamera, find: this.findInMirror });
    // If no camera track drove the cinema camera, fall back to the selected camera or rig camera
    if (!player.controlsCamera) {
      const selected = this.editor.state.selection.at(-1);
      const selectedObj = selected ? this.mirror.objectOf(selected) : null;
      if (selectedObj?.userData.camera) {
        aimCamera(this.cinemaCamera, selectedObj, selectedObj.userData.camera, { find: this.findInMirror, time });
      } else {
        this.cinemaCamera.position.copy(this.rig.camera.position);
        this.cinemaCamera.quaternion.copy(this.rig.camera.quaternion);
        this.cinemaCamera.fov = this.rig.camera.fov;
        this.cinemaCamera.updateProjectionMatrix();
      }
    }
    this.mirror.root.updateMatrixWorld(true);
    const prev = this.cinema.getState();
    this.cinema.set({
      previewActive: true,
      lookThrough: options?.lookThrough ?? prev.lookThrough,
      letterbox: options?.letterbox ?? prev.letterbox,
      guides: options?.guides ?? prev.guides,
    });
    this.invalidate();
  }

  stopCinemaPreview(): void {
    if (this.mirrorSnapshot) this.restoreMirrorSnapshot();
    const prev = this.cinema.getState();
    if (prev.previewActive || prev.lookThrough || prev.activeReplayId) {
      this.cinema.set({ previewActive: false, lookThrough: false, activeReplayId: null });
    }
    this.invalidate();
  }

  setViewportFraming(letterbox: string, guides: boolean): void {
    this.cinema.set({ letterbox, guides });
    this.invalidate();
  }

  startRealtimeRecording(options: VideoRenderOptions): void {
    if (this.videoRecorder.active) return;
    this.cinema.set({
      recording: { status: 'recording', progress: 0, elapsed: 0, frames: 0, lastFile: null, error: null },
    });
    this.videoRecorder.startRealtime(this.canvas, options, {
      onProgress: ({ progress, elapsed, frames }) => {
        this.cinema.set({
          recording: { ...this.cinema.getState().recording, status: 'recording', progress, elapsed, frames },
        });
      },
      onError: (error) => {
        this.editor.log('error', error);
        this.cinema.set({
          recording: { status: 'idle', progress: 0, elapsed: 0, frames: 0, lastFile: null, error },
        });
      },
      onFinish: (filename) => {
        this.editor.log('success', `Saved video ${filename}`);
        this.cinema.set({
          recording: { status: 'idle', progress: 1, elapsed: 0, frames: 0, lastFile: filename, error: null },
        });
      },
    });
  }

  async stopRecording(cancel = false): Promise<void> {
    await this.videoRecorder.stop(cancel);
    if (cancel) {
      this.cinema.set({
        recording: { status: 'idle', progress: 0, elapsed: 0, frames: 0, lastFile: null, error: null },
      });
    }
  }

  async renderCinemaVideo(sequence: CinemaSequence, options: VideoRenderOptions): Promise<void> {
    if (this.videoRecorder.active || this.game) return;
    const prevSize = this.renderer.getSize(new Vector2());
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevState = this.cinema.getState();

    this.cinema.set({
      lookThrough: true,
      recording: { status: 'rendering', progress: 0, elapsed: 0, frames: 0, lastFile: null, error: null },
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(options.width, options.height, false);
    this.cinemaCamera.aspect = options.width / options.height;
    this.cinemaCamera.updateProjectionMatrix();

    try {
      await this.videoRecorder.renderOffline(
        this.canvas,
        sequence.duration,
        options,
        (t) => {
          this.previewCinema(sequence, t, { lookThrough: true });
          this.draw();
        },
        {
          onProgress: ({ progress, elapsed, frames }) => {
            this.cinema.set({
              recording: { ...this.cinema.getState().recording, status: 'rendering', progress, elapsed, frames },
            });
          },
          onError: (error) => {
            this.editor.log('error', error);
            this.cinema.set({
              recording: { status: 'idle', progress: 0, elapsed: 0, frames: 0, lastFile: null, error },
            });
          },
          onFinish: (filename) => {
            this.editor.log('success', `Rendered movie ${filename}`);
            this.cinema.set({
              recording: { status: 'idle', progress: 1, elapsed: sequence.duration, frames: 0, lastFile: filename, error: null },
            });
          },
        },
      );
    } finally {
      this.renderer.setPixelRatio(prevPixelRatio);
      this.renderer.setSize(prevSize.x, prevSize.y, false);
      this.cinema.set({ lookThrough: prevState.lookThrough });
      this.invalidate();
    }
  }

  async renderReplayVideo(replayId: string, options: VideoRenderOptions, directorCuts?: CinemaSequence | null): Promise<void> {
    const clip = this.replayClips.get(replayId);
    if (!clip || this.videoRecorder.active || this.game) return;
    const prevSize = this.renderer.getSize(new Vector2());
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevState = this.cinema.getState();

    this.enterReplay(replayId);
    this.cinema.set({
      lookThrough: this.cinema.getState().replayCameraMode !== 'free' || Boolean(directorCuts),
      recording: { status: 'rendering', progress: 0, elapsed: 0, frames: 0, lastFile: null, error: null },
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(options.width, options.height, false);
    this.cinemaCamera.aspect = options.width / options.height;
    this.cinemaCamera.updateProjectionMatrix();
    this.rig.camera.aspect = options.width / options.height;
    this.rig.camera.updateProjectionMatrix();

    try {
      await this.videoRecorder.renderOffline(
        this.canvas,
        clip.duration,
        options,
        (t) => {
          this.scrubReplay(t, directorCuts);
          this.draw();
        },
        {
          onProgress: ({ progress, elapsed, frames }) => {
            this.cinema.set({
              recording: { ...this.cinema.getState().recording, status: 'rendering', progress, elapsed, frames },
            });
          },
          onError: (error) => {
            this.editor.log('error', error);
            this.cinema.set({
              recording: { status: 'idle', progress: 0, elapsed: 0, frames: 0, lastFile: null, error },
            });
          },
          onFinish: (filename) => {
            this.editor.log('success', `Rendered replay movie ${filename}`);
            this.cinema.set({
              recording: { status: 'idle', progress: 1, elapsed: clip.duration, frames: 0, lastFile: filename, error: null },
            });
          },
        },
      );
    } finally {
      this.renderer.setPixelRatio(prevPixelRatio);
      this.renderer.setSize(prevSize.x, prevSize.y, false);
      this.rig.camera.aspect = prevSize.x / Math.max(1, prevSize.y);
      this.rig.camera.updateProjectionMatrix();
      this.cinema.set({ lookThrough: prevState.lookThrough });
      this.invalidate();
    }
  }

  setReplayAutoRecord(enabled: boolean): void {
    this.cinema.set({ replayAutoRecord: enabled });
  }

  enterReplay(replayId: string): void {
    const clip = this.replayClips.get(replayId);
    if (!clip || this.game) return;
    this.ensureMirrorSnapshot();
    const mode = this.cinema.getState().replayCameraMode;
    this.cinema.set({
      previewActive: true,
      activeReplayId: replayId,
      lookThrough: mode !== 'free',
    });
    this.scrubReplay(0);
  }

  scrubReplay(time: number, directorCuts?: CinemaSequence | null): void {
    const { activeReplayId, replayCameraMode, replayFollowPath } = this.cinema.getState();
    const clip = activeReplayId ? this.replayClips.get(activeReplayId) : null;
    if (!clip || this.game) return;
    this.ensureMirrorSnapshot();

    const useOriginalCam = replayCameraMode === 'original' && !directorCuts;
    applyReplayFrame(clip, time, this.mirror.root, useOriginalCam ? this.cinemaCamera : null);
    this.mirror.root.updateMatrixWorld(true);

    if (directorCuts) {
      const player = new CinemaPlayer({ enabled: true, sequence: directorCuts });
      player.seek(time, { camera: this.cinemaCamera, find: this.findInMirror });
    } else if (replayCameraMode === 'follow' && replayFollowPath) {
      const target = this.findInMirror(replayFollowPath);
      if (target) {
        const pos = target.getWorldPosition(new Vector3());
        this.cinemaCamera.position.set(pos.x, pos.y + 2.5, pos.z + 6);
        this.cinemaCamera.lookAt(pos);
        this.cinemaCamera.updateMatrixWorld(true);
      }
    }
    this.invalidate();
  }

  setReplayCamera(mode: ReplayCameraMode, followPath?: string): void {
    this.cinema.set({
      replayCameraMode: mode,
      ...(followPath !== undefined ? { replayFollowPath: followPath } : {}),
      lookThrough: mode !== 'free',
    });
    this.invalidate();
  }

  exitReplay(): void {
    this.stopCinemaPreview();
  }

  deleteReplay(replayId: string): void {
    if (this.cinema.getState().activeReplayId === replayId) this.exitReplay();
    this.replayClips.delete(replayId);
    this.syncReplaySummaries();
  }

  private syncReplaySummaries(): void {
    const replays: ReplaySummary[] = [...this.replayClips.values()].map((clip) => ({
      id: clip.id,
      name: clip.name,
      createdAt: clip.createdAt,
      duration: clip.duration,
      frameCount: clip.frames.length,
      sampleRate: clip.sampleRate,
      objectPaths: Object.keys(clip.frames[0]?.objects ?? {}),
    })).sort((a, b) => b.createdAt - a.createdAt);
    this.cinema.set({ replays });
  }
}

/** Instances share materials; a running game gets its own, so scripts cannot change the scene being edited. */
function ownMaterials(model: Object3D, copies: Map<Material, Material>): Object3D {
  const copy = (material: Material) => {
    if (!copies.has(material)) copies.set(material, material.clone());
    return copies.get(material)!;
  };
  model.traverse((node) => {
    if (node instanceof Mesh) node.material = Array.isArray(node.material) ? node.material.map(copy) : copy(node.material as Material);
  });
  return model;
}

/** Runs code of the game that builds an object, e.g. a map generated in JavaScript. */
async function loadPreview(project: Project, componentType: string): Promise<Object3D> {
  const preview = project.previews[componentType]!;
  const module = await import(/* @vite-ignore */ preview.url) as Record<string, unknown>;
  const build = module[preview.export];
  if (typeof build !== 'function') throw new Error(`"${preview.export}" is not a function`);
  const result = await build() as Object3D | { group?: Object3D };
  const object = result instanceof Object3D ? result : result?.group;
  if (!(object instanceof Object3D)) throw new Error('the module did not return a three.js object');
  enableShadows(object);
  return object;
}
