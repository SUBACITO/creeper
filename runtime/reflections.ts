import {
  Box3, CubeCamera, HalfFloatType, InstancedMesh, Material, Matrix4, Mesh, PMREMGenerator, PerspectiveCamera, ShaderChunk, Vector3, WebGLCubeRenderTarget,
  type Camera, type MeshStandardMaterial, type Object3D, type Scene, type WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import type { Lighting } from './lights';

/** Component of a scene file that takes a picture of its surroundings, for the things in its box to reflect. */
export const REFLECTION_PROBE = 'ReflectionProbe';

export const PROBE_REFRESH = ['On start', 'Every frame'] as const;
/** Pixels of each of the six sides. three.js does not blur smaller ones. */
export const PROBE_RESOLUTIONS = ['256', '512', '1024'] as const;

type Triple = [number, number, number];

export const PROBE_DEFAULTS = {
  enabled: true,
  refresh: 'On start' as (typeof PROBE_REFRESH)[number],
  /** Where the box is, from the object. The picture is always taken at the object itself. */
  center: [0, 0, 0] as Triple,
  size: [10, 5, 10] as Triple,
  /** Reflect the walls of the box where they are, instead of endlessly far away. */
  boxProjection: true,
  intensity: 1,
  /** Where boxes overlap, the highest wins. */
  importance: 1,
  resolution: '256' as (typeof PROBE_RESOLUTIONS)[number],
  near: 0.1,
  far: 1000,
  /** Objects on this layer are not in the picture. */
  hiddenLayer: '',
};

type ProbeValues = typeof PROBE_DEFAULTS;

function readProbe(data: unknown): ProbeValues {
  const given = (data ?? {}) as Record<string, unknown>;
  const values = Object.fromEntries(Object.entries(PROBE_DEFAULTS).map(([key, fallback]) => {
    const value = given[key];
    const right = Array.isArray(fallback) ? Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
      : typeof value === typeof fallback && !Number.isNaN(value);
    return [key, right ? value : fallback];
  })) as ProbeValues;
  if (!PROBE_REFRESH.includes(values.refresh)) values.refresh = PROBE_DEFAULTS.refresh;
  if (!PROBE_RESOLUTIONS.includes(values.resolution)) values.resolution = PROBE_DEFAULTS.resolution;
  values.near = Math.max(values.near, 0.001);
  values.far = Math.max(values.far, values.near + 0.1);
  return values;
}

/**
 * The part of three.js that reads surroundings, with the box of a probe. Like in Unity a probe only gives reflections:
 * the light from everywhere stays that of the scene.
 */
const PROBE_SHADER = `
#ifdef USE_ENVMAP
  uniform mat4 probeBox; uniform vec3 probePosition; uniform bool probeProjects; uniform float probeIntensity;
  /** From where the picture was taken to what a ray from here meets on the box, which is 1 wide around 0 for probeBox. */
  vec3 probeDirection(vec3 direction) {
    if (!probeProjects) return direction;
    vec3 here = (vec4(-vViewPosition - viewMatrix[3].xyz, 0.0) * viewMatrix).xyz;
    vec3 from = (probeBox * vec4(here, 1.0)).xyz;
    vec3 along = mat3(probeBox) * direction;
    along += step(abs(along), vec3(1e-6)) * 2e-6;
    vec3 sides = (step(0.0, along) - 0.5 - from) / along;
    return here + direction * max(min(min(sides.x, sides.y), sides.z), 0.0) - probePosition;
  }
#endif
${ShaderChunk.envmap_physical_pars_fragment
    .replace('return PI * envMapColor.rgb * envMapIntensity;', 'return vec3( 0.0 );')
    .replace(/envMapRotation \* (reflectVec|retroVec)/g, 'probeDirection( envMapRotation * $1 )')
    .replaceAll('return envMapColor.rgb * envMapIntensity;', 'return envMapColor.rgb * envMapIntensity * probeIntensity;')}`;

/** The sides of the box of a probe, in its own space. */
const UNIT = new Box3(new Vector3().setScalar(-0.5), new Vector3().setScalar(0.5));
const DOWN = new Vector3(0, -1, 0);
const SIDES = 6;
/** Aims the shadows of a sun at what is around a probe. */
const below = new PerspectiveCamera();
const bounds = new Box3();
const inBox = new Box3();
const extent = new Vector3();
const moved = new Matrix4();

/** One Reflection Probe. */
export class ReflectionProbe {
  /** @internal */
  data: unknown = null;
  /** @internal */
  values: ProbeValues = readProbe(null);
  /** @internal */
  due = true;
  /** @internal Whether anything that was drawn reflects it. */
  used = false;
  /** The side that is next. */
  private side = 0;
  private readonly camera = new CubeCamera(0.1, 1000, null as never);
  private volume = 0;
  private cube: WebGLCubeRenderTarget | null = null;
  private blurred: WebGLRenderTarget | null = null;
  private readonly looks = new Map<Material, { look: Material; forget: () => void }>();
  private readonly uniforms = {
    probeBox: { value: new Matrix4() }, probePosition: { value: new Vector3() }, probeProjects: { value: true }, probeIntensity: { value: 1 },
  };

  constructor(readonly object: Object3D) {}

  /** Take the picture again, before the next frame: a door opened, the light went out. */
  render(): void {
    this.due = true;
  }

  /** @internal */
  configure(data: unknown): void {
    const { near, far, resolution, hiddenLayer } = this.values;
    this.data = data;
    this.values = readProbe(data);
    // The box and the strength do not change the picture
    const now = this.values;
    if (near !== now.near || far !== now.far || resolution !== now.resolution || hiddenLayer !== now.hiddenLayer) this.due = true;
  }

  /** @internal The box goes where the object goes. */
  place(): void {
    const { center, size, boxProjection, intensity } = this.values;
    this.object.updateWorldMatrix(true, false);
    const box = this.uniforms.probeBox.value.copy(this.object.matrixWorld)
      .multiply(moved.makeTranslation(...center)).scale(extent.fromArray(size).max(new Vector3().setScalar(1e-3)));
    this.volume = Math.abs(box.determinant());
    box.invert();
    this.uniforms.probeProjects.value = boxProjection;
    this.uniforms.probeIntensity.value = intensity;
  }

  /** @internal How much of a box in the world is in that of the probe; null when they do not touch. */
  overlap(box: Box3): number | null {
    inBox.copy(box).applyMatrix4(this.uniforms.probeBox.value).intersect(UNIT);
    if (inBox.isEmpty()) return null;
    const { x, y, z } = inBox.getSize(extent);
    return x * y * z * this.volume;
  }

  /** @internal Memory for the picture. It starts black, so materials need not compile once without it. */
  prepare(renderer: WebGLRenderer, generator: PMREMGenerator): void {
    const size = Number(this.values.resolution);
    if (this.cube?.width === size) return;
    this.cube?.dispose();
    this.blurred?.dispose();
    this.cube = new WebGLCubeRenderTarget(size, { type: HalfFloatType });
    renderer.initRenderTarget(this.cube);
    this.blurred = generator.fromCubemap(this.cube.texture);
    for (const { look } of this.looks.values()) (look as MeshStandardMaterial).envMap = this.blurred.texture;
  }

  /** @internal Take the whole picture now. */
  capture(renderer: WebGLRenderer, scene: Scene, generator: PMREMGenerator, lighting: Lighting): void {
    this.side = 0;
    this.shoot(renderer, scene, lighting, SIDES);
    this.finish(generator);
    this.due = false;
  }

  /** @internal One side for each frame, and then the blur: all at once would hold up every frame. */
  advance(renderer: WebGLRenderer, scene: Scene, generator: PMREMGenerator, lighting: Lighting): void {
    if (this.side < SIDES) this.shoot(renderer, scene, lighting, 1);
    else this.finish(generator);
  }

  private shoot(renderer: WebGLRenderer, scene: Scene, lighting: Lighting, count: number): void {
    const { values: { near, far, hiddenLayer }, camera } = this;
    if (this.side === 0) {
      this.object.getWorldPosition(camera.position);
      camera.updateMatrixWorld();
      for (const side of camera.children as PerspectiveCamera[]) {
        Object.assign(side, { near, far });
        side.updateProjectionMatrix();
      }
      if (camera.coordinateSystem !== renderer.coordinateSystem) {
        camera.coordinateSystem = renderer.coordinateSystem;
        camera.updateCoordinateSystem();
      }
    }
    const hidden: Object3D[] = [];
    if (hiddenLayer) scene.traverseVisible((node) => { if (node.userData.layer === hiddenLayer) hidden.push(node); });
    for (const node of hidden) node.visible = false;
    below.position.copy(camera.position);
    below.lookAt(DOWN.clone().add(camera.position));
    lighting.update(below);
    const { shadowMap } = renderer;
    const { autoUpdate } = shadowMap;
    const target = renderer.getRenderTarget();
    // The sides have the same shadows
    shadowMap.autoUpdate = false;
    shadowMap.needsUpdate = true;
    try {
      for (const end = this.side + count; this.side < end; this.side++) {
        renderer.setRenderTarget(this.cube, this.side);
        renderer.render(scene, camera.children[this.side] as PerspectiveCamera);
      }
    } finally {
      renderer.setRenderTarget(target);
      shadowMap.autoUpdate = autoUpdate;
      for (const node of hidden) node.visible = true;
    }
  }

  private finish(generator: PMREMGenerator): void {
    generator.fromCubemap(this.cube!.texture, this.blurred as WebGLCubeRenderTarget);
    this.uniforms.probePosition.value.copy(this.camera.position);
    this.side = 0;
  }

  /** @internal Black while pictures are taken: a reflection in a reflection would differ each time. */
  mute(muted: boolean): void {
    this.uniforms.probeIntensity.value = muted ? 0 : this.values.intensity;
  }

  /**
   * @internal The material with the reflections of this probe. It inherits every value from the original, now and later,
   * because objects with the same material may be in different probes.
   */
  lookOf(material: MeshStandardMaterial): Material {
    let entry = this.looks.get(material);
    if (!entry) {
      const { uniforms } = this;
      const own = (value: unknown) => ({ value, writable: true });
      const look = Object.create(material, {
        id: own(new Material().id), // three.js only sends values to the graphics card when the id changes
        _listeners: own(undefined),
        envMap: own(this.blurred!.texture),
        onBeforeCompile: own((shader: Parameters<Material['onBeforeCompile']>[0], renderer: WebGLRenderer) => {
          material.onBeforeCompile(shader, renderer);
          Object.assign(shader.uniforms, uniforms);
          shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', PROBE_SHADER);
        }),
        customProgramCacheKey: own(() => `probe ${material.customProgramCacheKey()}`),
      }) as Material;
      const forget = () => {
        material.removeEventListener('dispose', forget);
        this.looks.delete(material);
        look.dispose();
      };
      material.addEventListener('dispose', forget);
      this.looks.set(material, entry = { look, forget });
    }
    return entry.look;
  }

  /** @internal */
  dispose(): void {
    for (const { forget } of [...this.looks.values()]) forget();
    this.cube?.dispose();
    this.blurred?.dispose();
    this.cube = this.blurred = null;
  }
}

/** The reflections each renderer draws with now. */
const inUse = new WeakMap<WebGLRenderer, { current: Reflections }>();

/** The Reflection Probes of a scene, for the editor and for the game. */
export class Reflections {
  private readonly probes = new Map<Object3D, ReflectionProbe>();
  /** Those that are on, for the picture being drawn. */
  private active: ReflectionProbe[] = [];
  /** The probe of each object, for the picture being drawn: glass and the like draw it several times. */
  private readonly found = new Map<Object3D, ReflectionProbe | null>();
  private readonly standIns = new WeakMap<Object3D, Object3D>();
  private generator: PMREMGenerator | null = null;

  constructor(private readonly lighting: Lighting) {}

  of(object: Object3D): ReflectionProbe | null {
    return this.probes.get(object) ?? null;
  }

  /** The Reflection Probe components there are now. */
  sync(entries: readonly { object: Object3D; data: unknown }[]): void {
    const kept = new Set(entries.map(({ object }) => object));
    for (const [object, probe] of [...this.probes]) {
      if (kept.has(object)) continue;
      this.probes.delete(object);
      probe.dispose();
    }
    for (const { object, data } of entries) {
      let probe = this.probes.get(object);
      if (!probe) this.probes.set(object, probe = new ReflectionProbe(object));
      if (probe.data !== data) probe.configure(data);
    }
    this.gather();
  }

  /** Take all pictures again. */
  refresh(): void {
    for (const probe of this.probes.values()) probe.render();
  }

  /** @internal Which probes there are for the next picture, and where. */
  gather(): void {
    this.found.clear();
    this.active = [...this.probes.values()].filter(({ values, object }) => values.enabled && isShown(object));
    for (const probe of this.active) probe.place();
  }

  /** Whether the next `update` takes a picture. */
  get due(): boolean {
    return [...this.probes.values()].some((probe) => needsPicture(probe) && isShown(probe.object));
  }

  /** Before every picture of the scene: takes those of the probes that need a new one. */
  update(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    const hook = inUse.get(renderer);
    if (hook) hook.current = this;
    else if (this.probes.size) install(renderer, this);
    this.gather();
    const { active } = this;
    if (!active.length) return;
    const generator = this.generator ??= new PMREMGenerator(renderer);
    for (const probe of active) probe.prepare(renderer, generator);
    const due = active.filter(needsPicture);
    if (due.length) {
      for (const probe of active) probe.mute(true);
      for (const probe of due) {
        if (probe.due) probe.capture(renderer, scene, generator, this.lighting);
        else probe.advance(renderer, scene, generator, this.lighting);
      }
      for (const probe of active) probe.mute(false);
    }
    // From here on only what the camera sees counts
    for (const probe of active) probe.used = false;
    this.found.clear();
    if (!due.length) return;
    this.lighting.update(camera);
  }

  /** @internal `drawn` reflects what `object` would. */
  standIn(drawn: Object3D, object: Object3D): void {
    this.standIns.set(drawn, object);
  }

  /** The probe an object reflects: the most important one whose box it touches, then the one it is in the most. */
  probeFor(object: Object3D): ReflectionProbe | null {
    const { active } = this;
    object = this.standIns.get(object) ?? object;
    if (!active.length || !(object instanceof Mesh)) return null;
    const known = this.found.get(object);
    if (known !== undefined) return known;
    const source = object instanceof InstancedMesh ? object : object.geometry;
    if (!source.boundingBox) source.computeBoundingBox();
    // A floor has no height, and may be exactly on the edge
    bounds.copy(source.boundingBox!).applyMatrix4(object.matrixWorld).expandByScalar(0.001);
    let best: ReflectionProbe | null = null;
    let most = 0;
    for (const probe of active) {
      const overlap = probe.overlap(bounds);
      if (overlap === null) continue;
      const lead = best ? probe.values.importance - best.values.importance : 1;
      if (lead < 0 || (lead === 0 && overlap <= most)) continue;
      best = probe;
      most = overlap;
    }
    if (best) best.used = true;
    this.found.set(object, best);
    return best;
  }

  dispose(): void {
    this.sync([]);
    this.generator?.dispose();
    this.generator = null;
  }
}

/** One that nothing in view reflects can wait. */
const needsPicture = ({ due, used, values }: ReflectionProbe) => values.enabled && (due || (used && values.refresh === 'Every frame'));

function isShown(object: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
  return true;
}

/** Everything a renderer draws comes past here, so that things made or moved while the game runs need no care. */
function install(renderer: WebGLRenderer, reflections: Reflections): void {
  const hook = { current: reflections };
  inUse.set(renderer, hook);
  const draw = renderer.renderBufferDirect;
  renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    const standard = material as MeshStandardMaterial;
    // Shadows are drawn without a scene. Surroundings a script chose stay
    const probe = scene && standard.isMeshStandardMaterial && !standard.envMap ? hook.current.probeFor(object) : null;
    draw.call(renderer, camera, scene, geometry, probe ? probe.lookOf(standard) : material, object, group);
  };
}
