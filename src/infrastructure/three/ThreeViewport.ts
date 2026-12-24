import { CAMERA, Input, aimCamera, applyAmbient, createGame, enableShadows, type Game, type SceneData, type ScriptClass } from 'creeper';
import {
  Box3, Box3Helper, Color, DirectionalLight, GridHelper, Group, HemisphereLight, Matrix4, Object3D, Plane,
  Mesh, PerspectiveCamera, Raycaster, Scene, Timer, Vector2, Vector3, WebGLRenderer, type Intersection, type LineBasicMaterial, type Material,
} from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { ViewHelper } from 'three/examples/jsm/helpers/ViewHelper.js';
import type { Editor } from '../../application/editor';
import type { EditorState } from '../../application/editorState';
import type { Viewport, ViewportStats } from '../../application/ports';
import { Store } from '../../application/store';
import type { Project } from '../../domain/project';
import { ancestorsOf, topmost, type EntityId, type SceneDocument } from '../../domain/scene';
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

const SNAP = { translate: 0.5, rotate: Math.PI / 12, scale: 0.1 };
const CLICK_DISTANCE = 4;
/** Objects on this layer are clicked through. */
const UNPICKABLE_LAYER = 'IgnoreRaycast';
const GROUND = new Plane(new Vector3(0, 1, 0), 0);
const MAX_OUTLINES = 60;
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
  private readonly meter = new FrameMeter((rate) => this.stats.set({ ...rate, ...this.readAudio() }));
  private readonly audio = new AudioMeter();
  private readonly counter: DrawCounter;
  /** Color shown, color and depth being drawn; the last two once for each antialiasing sample. */
  private readonly bytesPerPixel: number;
  readonly models: ModelLoader;

  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly canvas = this.renderer.domElement;
  private readonly world = new Scene();
  private readonly sky = new Sky();
  private readonly grid = new GridHelper(400, 80, 0x6b756d, 0x4a524c);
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
  private mounted = false;
  private gridShown = true;
  private game: Game | null = null;
  private playToken = 0;
  private capture: ConsoleCapture | null = null;
  private playMaterials: Map<Material, Material> | null = null;

  constructor(
    private readonly editor: Editor,
    hrefOf: (assetUrl: string) => string | null,
    private readonly scriptsOf: () => Readonly<Record<string, ScriptClass>>,
  ) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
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
    this.world.background = new Color(0x2a2d2b);
    this.world.add(this.sky, this.grid, this.ambient, this.sun, this.mirror.root, this.pivot, this.outlines, this.gizmo.getHelper());

    this.bindGizmo();
    this.bindPointer();
    editor.store.subscribe(() => this.onState());
    this.onState();
  }

  // --- Panel ---------------------------------------------------------------------

  mount(container: HTMLElement): () => void {
    container.append(this.canvas);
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
    };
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
        this.rig.mouse = !this.game.cameraObject && !this.game.input.mouseCaptured;
      }
      const moving = this.rig.update(dt);
      if (this.compass.animating) this.compass.update(dt);
      const drawStarted = performance.now();
      this.draw();
      const finished = performance.now();
      const continues = moving || this.compass.animating || this.game !== null;
      this.meter.frame(time, finished - started, finished - drawStarted, continues);
      if (continues) this.invalidate();
    });
  };

  private readAudio(): AudioLevels {
    return this.game ? this.audio.read([this.game.root, this.rig.camera]) : SILENCE;
  }

  private draw(): void {
    const { info } = this.renderer;
    info.reset();
    this.renderer.autoClear = true;
    // The game does this for its own lights
    if (!this.game) this.mirror.lighting.update(this.rig.camera);
    this.renderer.render(this.world, this.rig.camera);
    const { width, height } = this.canvas;
    const { counter } = this;
    const next = {
      loadingModels: this.mirror.loading,
      drawCalls: info.render.calls, savedCalls: counter.saved, triangles: info.render.triangles, vertices: counter.vertices,
      materialChanges: counter.materialChanges, shadowCasters: counter.shadowCasters,
      skinnedMeshes: counter.skinnedMeshes, animations: counter.animations,
      width, height, screenBytes: width * height * this.bytesPerPixel,
    };

    this.drawPreview();
    this.renderer.autoClear = false;
    if (!this.game?.cameraObject) this.compass.render(this.renderer);
    counter.reset();
    const current = this.stats.getState();
    if ((Object.keys(next) as (keyof typeof next)[]).some((key) => next[key] !== current[key])) this.stats.set(next);
  }

  /** What the selected camera sees, in a corner. */
  private drawPreview(): void {
    const { scene, selection } = this.editor.state;
    const id = selection.at(-1);
    const data = id !== undefined ? scene?.entities.get(id)?.components[CAMERA] : undefined;
    const object = data !== undefined && !this.game ? this.mirror.objectOf(id!) : null;
    if (!object) return;
    const hidden: Object3D[] = [this.grid, this.outlines, this.gizmo.getHelper()].filter((o) => o.visible);
    this.mirror.root.traverseVisible((node) => { if (isHelper(node)) hidden.push(node); });
    for (const node of hidden) node.visible = false;

    const { renderer, preview } = this;
    const size = renderer.getSize(new Vector2());
    const { margin, border, part } = PREVIEW;
    const width = Math.round(size.x * part);
    const height = Math.round(size.y * part);
    if (preview.aspect !== width / height) {
      preview.aspect = width / height;
      preview.updateProjectionMatrix();
    }
    aimCamera(preview, object, data);
    this.mirror.lighting.update(preview);
    renderer.setScissorTest(true);
    renderer.setScissor(margin, margin, width + 2 * border, height + 2 * border);
    renderer.setClearColor(0x7ee092);
    renderer.clear();
    renderer.setScissor(margin + border, margin + border, width, height);
    renderer.setViewport(margin + border, margin + border, width, height);
    renderer.render(this.world, preview);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
    renderer.setScissor(0, 0, size.x, size.y);
    for (const node of hidden) node.visible = true;
  }

  // --- Playing ---------------------------------------------------------------------------

  async play(project: Project, scene: SceneDocument): Promise<boolean> {
    this.stop();
    const token = ++this.playToken;
    const materials = new Map<Material, Material>();
    const capture = new ConsoleCapture((messages) => this.editor.logFromGame(messages));
    this.capture = capture;
    const game = await createGame(serializeScene(scene) as unknown as SceneData, {
      camera: this.rig.camera,
      input: new Input(),
      scripts: this.scriptsOf(),
      loadModel: async (url) => ownMaterials(await this.models.instantiate(url), materials),
      loadTexture: this.models.loadTexture,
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
    this.showAuthoring(false);
    this.rig.lend();
    this.rig.mouse = !game.cameraObject;
    this.world.add(game.root);
    game.input.listen(this.canvas);
    this.canvas.focus({ preventScroll: true });
    this.invalidate();
    return true;
  }

  stop(): void {
    this.playToken++;
    const { game } = this;
    this.game = null;
    game?.destroy();
    this.capture?.stop();
    this.capture = null;
    this.audio.stop();
    if (!game) return;
    for (const material of this.playMaterials?.values() ?? []) material.dispose();
    this.playMaterials = null;
    this.rig.takeBack();
    this.showAuthoring(true);
    this.updateSelection();
    this.invalidate();
  }

  /** The scene being edited and its helpers make way for the running copy. */
  private showAuthoring(shown: boolean): void {
    this.mirror.root.visible = shown;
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
    applyAmbient(this.ambient, this.editor.state.scene?.settings.lighting);
  }

  // --- Following the editor state ------------------------------------------------------

  private onState(): void {
    const { state } = this.editor;
    const { last } = this;
    this.last = state;
    if (state.scene !== last?.scene || state.project !== last?.project) {
      if (state.scene && state.scene.name !== last?.scene?.name) this.frameScene = state.scene.name;
      this.mirror.sync(state.project, state.scene);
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
      if (!bounds.isEmpty()) this.outlines.add(new Box3Helper(bounds, new Color(id === selection.at(-1) ? 0x7ee092 : 0x4d8f5b)));
    }
    if (this.drag) return;
    const primary = selection.length ? this.mirror.objectOf(selection.at(-1)!) : null;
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
      if (!this.game?.cameraObject && this.compass.handleClick(e)) return this.invalidate();
      if (this.game) return;
      this.click(e);
    });
    this.canvas.addEventListener('dblclick', (e) => { if (!this.game) this.doubleClick(e); });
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
      const entity = this.mirror.entityOf(object);
      const { scene } = this.editor.state;
      return entity && scene && [entity, ...ancestorsOf(scene, entity.id)].every((e) => e.layer !== UNPICKABLE_LAYER);
    });
  }

  private click(event: PointerEvent): void {
    this.aim(event.clientX, event.clientY);
    const hit = this.hits();
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const { scene, selection } = this.editor.state;
    let entity = hit ? this.mirror.entityOf(hit.object) : null;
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
    const entity = hit && this.mirror.entityOf(hit.object);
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
    return hit ? this.mirror.entityOf(hit.object)?.id ?? null : null;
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

  nodeTransform(modelId: EntityId, nodePath: readonly string[]): Transform | null {
    const model = this.mirror.objectOf(modelId);
    const node = model && findNode(model, nodePath);
    return node ? normalizeTransform(readTransform(node)) : null;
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
