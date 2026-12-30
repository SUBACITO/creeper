import {
  AdditiveBlending, Box3, Color, DataTexture, DataUtils, DynamicDrawUsage, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, MathUtils, Matrix4, Mesh, NormalBlending, PlaneGeometry, RGBAFormat, SRGBColorSpace, ShaderMaterial, Vector3, type Object3D, type Texture,
} from 'three';
import type { LoadTexture } from './materials';

/** Component of a scene file that makes fire, smoke, snow and the like. */
export const PARTICLES = 'ParticleSystem';

export const PARTICLE_SHAPES = ['Cone', 'Sphere', 'Circle', 'Box', 'Line'] as const;
export const PARTICLE_LOOKS = ['Soft', 'Cloud', 'Disc', 'Square'] as const;
export const PARTICLE_BLENDING = ['Normal', 'Additive'] as const;

type Triple = [number, number, number];
/** Each particle gets a value between the two. */
type Range = [number, number];
/** `at` is the part of the lifetime, 0 to 1. Between two stops it blends. */
export interface ColorStop { readonly at: number; readonly color: string; readonly alpha: number }
export interface CurvePoint { readonly at: number; readonly value: number }

export const PARTICLE_DEFAULTS = {
  enabled: true,
  playOnStart: true,
  loop: true,
  /** Seconds of one round. */
  duration: 5,
  /** Start as if it had been going for a while. */
  prewarm: false,
  /** While there are this many, no more come. */
  max: 1000,
  /** Seconds. */
  lifetime: [1.5, 2] as Range,
  /** Metres in a second. Below 0 they fly the other way. */
  speed: [1.5, 2] as Range,
  size: [0.2, 0.3] as Range,
  /** Degrees. */
  rotation: [0, 0] as Range,
  /** Particles that are out go where the object goes. */
  followObject: false,

  /** Particles in a second. */
  rate: 20,
  /** Particles for each metre the object moves. */
  rateByDistance: 0,
  /** Particles at once, from the start of each round. */
  burst: 0,
  /** That many times in a round, with seconds between them. */
  burstTimes: 1,
  burstEvery: 0.5,

  /**
   * Where they start. Those of a cone, a box and a line (2 radius long) fly up as the object is turned,
   * those of a sphere and a circle away from its middle.
   */
  shape: 'Cone' as (typeof PARTICLE_SHAPES)[number],
  angle: 15,
  radius: 0.2,
  box: [1, 1, 1] as Triple,

  /** Metres in a second, each second. Below 0 they rise. */
  gravity: 0,
  /** The same in any direction of the world, for wind. */
  force: [0, 0, 0] as Triple,
  /** How much the air holds them back. */
  drag: 0,
  /** Degrees in a second around the up axis of the object. */
  swirl: 0,
  /** Metres they stray from their way. */
  turbulence: 0,
  turbulenceSpeed: 1,
  /** Degrees in a second. */
  spin: [0, 0] as Range,

  colors: [{ at: 0, color: '#ffffff', alpha: 0 }, { at: 0.1, color: '#ffffff', alpha: 1 }, { at: 1, color: '#ffffff', alpha: 0 }] as readonly ColorStop[],
  /** Part of the size. */
  sizes: [{ at: 0, value: 1 }, { at: 1, value: 1 }] as readonly CurvePoint[],
  /** 0: all have the color. 1: each has another. */
  colorVariety: 0,
  /** Above 1 it glows with the Bloom of Post Processing. */
  brightness: 1,
  look: 'Soft' as (typeof PARTICLE_LOOKS)[number],
  /** A picture instead of the look. */
  texture: '',
  blending: 'Normal' as (typeof PARTICLE_BLENDING)[number],
  /** Longer the faster they are, for rain and sparks. */
  stretch: 0,
};

export type ParticleValues = typeof PARTICLE_DEFAULTS;

const LIMIT = 20_000;
/** Seconds. */
const SHORTEST_ROUND = 1e-2;

const isStop = (stop: unknown): stop is Record<string, unknown> => typeof stop === 'object' && stop !== null && Number.isFinite((stop as ColorStop).at);
const RIGHT: Partial<Record<keyof ParticleValues, (value: unknown) => boolean>> = {
  colors: (value) => Array.isArray(value) && value.length > 0 && value.every((stop) => isStop(stop) && typeof stop.color === 'string' && Number.isFinite(stop.alpha)),
  sizes: (value) => Array.isArray(value) && value.length > 0 && value.every((stop) => isStop(stop) && Number.isFinite(stop.value)),
};

function readParticles(data: unknown): ParticleValues {
  const given = (data ?? {}) as Record<string, unknown>;
  const values = Object.fromEntries(Object.entries(PARTICLE_DEFAULTS).map(([key, fallback]) => {
    const value = given[key];
    const right = RIGHT[key as keyof ParticleValues]?.(value)
      ?? (Array.isArray(fallback) ? Array.isArray(value) && value.length === fallback.length && value.every(Number.isFinite)
        : typeof value === typeof fallback && (typeof value !== 'number' || Number.isFinite(value)));
    return [key, right ? value : fallback];
  })) as ParticleValues;
  if (!PARTICLE_SHAPES.includes(values.shape)) values.shape = PARTICLE_DEFAULTS.shape;
  if (!PARTICLE_LOOKS.includes(values.look)) values.look = PARTICLE_DEFAULTS.look;
  if (!PARTICLE_BLENDING.includes(values.blending)) values.blending = PARTICLE_DEFAULTS.blending;
  return values;
}

/** The two stops around a moment of the lifetime, and how far it is from the first to the second. */
function around<T extends { readonly at: number }>(stops: readonly T[], at: number): [T, T, number] {
  const next = stops.findIndex((stop) => stop.at > at);
  if (next < 0) return [stops.at(-1)!, stops.at(-1)!, 0];
  if (next === 0) return [stops[0]!, stops[0]!, 0];
  const [a, b] = [stops[next - 1]!, stops[next]!];
  return [a, b, (at - a.at) / (b.at - a.at)];
}

/** Moments of the lifetime the graphics card knows the color and the size of. */
const MOMENTS = 128;

/** Colors in the first row, sizes in the second. */
function writeLife(texture: DataTexture, { colors, sizes }: Pick<ParticleValues, 'colors' | 'sizes'>): void {
  const data = texture.image.data as Uint16Array;
  const byTime = <T extends { readonly at: number }>(stops: readonly T[]) => [...stops].sort((a, b) => a.at - b.at);
  // Blended as the editor and pictures do, not as light
  const tints = byTime(colors).map(({ at, color, alpha }) => ({ at, alpha, rgb: new Color(color).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace) }));
  const points = byTime(sizes);
  const mixed = new Color();
  for (let i = 0; i < MOMENTS; i++) {
    const at = i / (MOMENTS - 1);
    const [a, b, t] = around(tints, at);
    mixed.setRGB(MathUtils.lerp(a.rgb.r, b.rgb.r, t), MathUtils.lerp(a.rgb.g, b.rgb.g, t), MathUtils.lerp(a.rgb.b, b.rgb.b, t), SRGBColorSpace);
    const [c, d, u] = around(points, at);
    [mixed.r, mixed.g, mixed.b, MathUtils.lerp(a.alpha, b.alpha, t)].forEach((n, k) => { data[i * 4 + k] = DataUtils.toHalfFloat(n); });
    data[(MOMENTS + i) * 4] = DataUtils.toHalfFloat(Math.max(MathUtils.lerp(c.value, d.value, u), 0));
  }
  texture.needsUpdate = true;
}

const quad = new PlaneGeometry(1, 1);

/** A particle is written once, when it comes out: where it is later follows from its age. */
const vertexShader = `
  attribute vec4 birth;  // place, time
  attribute vec4 flight; // speed, lifetime
  attribute vec4 trait;  // size, a number of its own, scale of the object, rotation
  attribute vec4 origin; // middle of the object, spin
  uniform float time, stretch, turbulence, turbulenceSpeed, drag, swirl;
  uniform vec3 force, axis;
  uniform bool follows;
  uniform sampler2D life;
  varying vec2 vUv;
  varying float part, own;
  vec3 turned(vec3 p, vec3 around, float angle) {
    return p * cos(angle) + cross(around, p) * sin(angle) + around * dot(around, p) * (1.0 - cos(angle));
  }
  void main() {
    float age = time - birth.w;
    part = age / flight.w;
    own = trait.y;
    vUv = uv;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    if (age < 0.0 || part >= 1.0) return;
    // Drag eats up its own speed, and holds a force to a speed that lasts
    float kept = 1.0, way = age, push = 0.5 * age * age, pushed = age;
    if (drag > 0.001) {
      kept = exp(-drag * age);
      way = (1.0 - kept) / drag;
      push = (age - way) / drag;
      pushed = way;
    }
    vec3 offset = birth.xyz - origin.xyz + flight.xyz * way;
    vec3 speed = flight.xyz * kept;
    if (swirl != 0.0) {
      vec3 up = follows ? vec3(0.0, 1.0, 0.0) : axis;
      float angle = radians(swirl);
      offset = turned(offset, up, angle * age);
      speed = turned(speed, up, angle * age) + cross(up, offset) * angle;
    }
    vec3 place = origin.xyz + offset;
    if (follows) {
      place = (modelMatrix * vec4(place, 1.0)).xyz;
      speed = mat3(modelMatrix) * speed;
    }
    place += force * push;
    speed += force * pushed;
    vec3 phase = own * vec3(61.0, 83.0, 97.0) + age * turbulenceSpeed * vec3(1.9, 1.3, 1.7);
    place += turbulence * trait.z * min(age, 1.0) * (sin(phase) * 0.7 + sin(phase.zxy * 2.3) * 0.3);
    vec4 seen = viewMatrix * vec4(place, 1.0);
    float width = texture2D(life, vec2((part * ${MOMENTS - 1}.0 + 0.5) / ${MOMENTS}.0, 0.75)).r * trait.x * trait.z;
    vec2 along = (viewMatrix * vec4(speed, 0.0)).xy;
    float pace = length(along);
    if (stretch > 0.0 && pace > 1e-4) {
      along /= pace;
      seen.xy += position.x * width * vec2(along.y, -along.x) + position.y * (width + pace * stretch) * along;
    } else {
      float turn = radians(trait.w + origin.w * age);
      seen.xy += mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * width;
    }
    gl_Position = projectionMatrix * seen;
  }`;

const fragmentShader = `
  uniform sampler2D map, life;
  uniform int look;
  uniform float brightness, colorVariety;
  varying vec2 vUv;
  varying float part, own;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
  }
  void main() {
    vec4 pixel = vec4(1.0);
    float away = length(vUv - 0.5) * 2.0;
    if (look == ${PARTICLE_LOOKS.length}) pixel = texture2D(map, vUv);
    else if (look == 0) pixel.a = pow(max(1.0 - away, 0.0), 1.5);
    else if (look == 1) {
      vec2 p = vUv * 3.0 + own * 40.0 + part * 0.6;
      float puffs = noise(p) * 0.55 + noise(p * 2.1) * 0.3 + noise(p * 4.3) * 0.15;
      pixel.a = smoothstep(0.15, 0.75, puffs * 1.5 * (1.0 - away * away));
      pixel.rgb *= 0.8 + 0.4 * puffs;
    }
    else if (look == 2) pixel.a = 1.0 - smoothstep(1.0 - fwidth(away) * 1.5, 1.0, away);
    vec4 now = texture2D(life, vec2((part * ${MOMENTS - 1}.0 + 0.5) / ${MOMENTS}.0, 0.25));
    vec3 tint = now.rgb;
    if (colorVariety > 0.0) {
      // Around the axis of the greys
      float turn = (fract(own * 7.31) - 0.5) * 6.2832 * colorVariety;
      vec3 grey = vec3(0.57735);
      tint = max(tint * cos(turn) + cross(grey, tint) * sin(turn) + grey * dot(grey, tint) * (1.0 - cos(turn)), 0.0);
    }
    pixel.rgb *= tint * brightness;
    pixel.a *= now.a;
    if (pixel.a < 0.003) discard;
    gl_FragColor = pixel;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const matrix = new Matrix4();
const place = new Vector3();
const way = new Vector3();
const from = new Vector3();
const to = new Vector3();
const scale = new Vector3();
const middle = new Vector3();
const within = ([low, high]: Range) => low + (high - low) * Math.random();

const NUMBERS = ['stretch', 'turbulence', 'turbulenceSpeed', 'drag', 'swirl', 'brightness', 'colorVariety'] as const;

/** One Particle System. */
export class ParticleSystem {
  /** All settings. Change them at any time: `particles.values.rate = 100`. */
  values: ParticleValues = readParticles(null);
  /** @internal */
  data: unknown = null;
  /** Whether new particles come out. */
  playing = false;
  /** @internal */
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private time = 0;
  /** Seconds into this round. */
  private round = 0;
  /** Bursts that were in this round. */
  private bursts = 0;
  /** Parts of a particle that is still to come. */
  private due = 0;
  private dueByDistance = 0;
  /** Where the next one is written. */
  private next = 0;
  /** When the last of them is gone. */
  private end = 0;
  private readonly before = new Matrix4();
  private placed = false;
  private readonly life = new DataTexture(new Uint16Array(MOMENTS * 2 * 4), MOMENTS, 2, RGBAFormat, HalfFloatType);
  /** What `life` was made of. */
  private written = '';
  private map: Texture | null = null;
  private url = '';
  private followed = false;

  /** @internal */
  constructor(readonly object: Object3D, private readonly load: (url: string) => Promise<Texture | null>) {
    const uniforms = Object.fromEntries(['time', 'follows', 'map', 'look', ...NUMBERS].map((name) => [name, { value: null as unknown }]));
    this.life.minFilter = this.life.magFilter = LinearFilter;
    this.mesh = new Mesh(new InstancedBufferGeometry(), new ShaderMaterial({
      uniforms: { ...uniforms, life: { value: this.life }, force: { value: new Vector3() }, axis: { value: new Vector3() } },
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
    }));
    // It goes where the object is, without being in it: colliders and materials would take it for a part of the model
    Object.assign(this.mesh, { matrixAutoUpdate: false, matrixWorldAutoUpdate: false, frustumCulled: false, visible: false, raycast: () => {} });
  }

  /** Whether there is anything to see, or more to come. Remove an explosion when this is false. */
  get alive(): boolean {
    return this.playing || this.time < this.end;
  }

  /** Start from the beginning. Particles that are out stay. */
  play(): void {
    this.playing = true;
    this.round = this.bursts = this.due = 0;
    if (this.values.prewarm && this.values.loop) this.advance(Math.max(...this.values.lifetime));
  }

  /** No more come; those that are out live on. */
  stop(): void {
    this.playing = false;
  }

  /** Take away those that are out. */
  clear(): void {
    this.end = this.time = 0;
    this.next = 0;
    const { birth, flight } = this.mesh.geometry.attributes;
    if (!birth || !flight) return;
    // A lifetime of 0 is nothing to see
    (flight.array as Float32Array).fill(0);
    (birth.array as Float32Array).fill(0);
    for (const attribute of [birth, flight] as InstancedBufferAttribute[]) {
      attribute.clearUpdateRanges();
      attribute.needsUpdate = true;
    }
  }

  /** Let some out now, whether it plays or not. */
  emit(count: number): void {
    this.locate();
    for (let i = 0; i < count; i++) this.spawn(this.time, 1);
    this.show();
  }

  /** @internal */
  configure(data: unknown): void {
    this.data = data;
    this.values = readParticles(data);
  }

  /** @internal The picture after some time, for one that does not run. */
  still(): void {
    const { loop, rate } = this.values;
    const lifetime = Math.max(...this.values.lifetime);
    this.clear();
    this.placed = false;
    this.playing = true;
    this.round = this.bursts = this.due = 0;
    this.advance(Math.min(loop && rate > 0 ? lifetime : lifetime * 0.4, 60));
  }

  /** @internal Whether the object was moved since the last picture. */
  get isMoved(): boolean {
    this.object.updateWorldMatrix(true, false);
    return !this.placed || !this.before.equals(this.object.matrixWorld);
  }

  /** @internal */
  advance(dt: number, again = this.values.loop): void {
    this.locate();
    const start = this.time;
    this.time += dt;
    const { rate, rateByDistance, burst, burstTimes, burstEvery, enabled } = this.values;
    const duration = Math.max(this.values.duration, SHORTEST_ROUND);
    if (enabled && this.playing && rateByDistance > 0) {
      const moved = from.setFromMatrixPosition(this.before).distanceTo(to.setFromMatrixPosition(this.object.matrixWorld));
      const before = this.dueByDistance;
      this.dueByDistance += moved * rateByDistance;
      const count = Math.floor(this.dueByDistance);
      for (let i = Math.max(1, count - LIMIT); i <= count; i++) {
        const part = (i - before) / (moved * rateByDistance);
        this.spawn(start + dt * part, part);
      }
      this.dueByDistance -= count;
    }
    let at = start;
    while (enabled && this.playing && at < this.time) {
      const step = Math.min(this.time - at, duration - this.round);
      for (; this.bursts < burstTimes && this.bursts * burstEvery < this.round + step; this.bursts++) {
        const born = at + Math.max(this.bursts * burstEvery - this.round, 0);
        for (let i = 0; i < Math.min(burst, LIMIT); i++) this.spawn(born, (born - start) / dt);
      }
      this.due += Math.max(rate, 0) * step;
      const count = Math.floor(this.due);
      this.due -= count;
      // What a long pause would bring is more than can be there
      for (let i = Math.max(0, count - LIMIT); i < count; i++) {
        const born = at + step * ((i + 1) / (count + this.due));
        this.spawn(born, (born - start) / dt);
      }
      at += step;
      this.round += step;
      if (this.round < duration - 1e-9) break;
      this.round = this.bursts = 0;
      if (!again) this.playing = false;
    }
    this.before.copy(this.object.matrixWorld);
    this.show();
  }

  /** @internal */
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.life.dispose();
    this.map?.dispose();
    this.map = null;
    this.url = '';
  }

  private locate(): void {
    const { object, mesh, values } = this;
    this.reserve();
    if (this.followed !== values.followObject) {
      this.followed = values.followObject;
      this.clear();
    }
    object.updateWorldMatrix(true, false);
    if (!this.placed) this.before.copy(object.matrixWorld);
    this.placed = true;
    mesh.matrixWorld.copy(object.matrixWorld);
    mesh.userData.layer = object.userData.layer;
    if (values.texture !== this.url) void this.paint(values.texture);
  }

  /** Room for as many as there may be. */
  private reserve(): void {
    const count = MathUtils.clamp(Math.round(this.values.max), 1, LIMIT);
    if (this.mesh.geometry.instanceCount === count) return;
    const geometry = new InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.attributes.position = quad.attributes.position!;
    geometry.attributes.uv = quad.attributes.uv!;
    for (const name of ['birth', 'flight', 'trait', 'origin'] as const) {
      geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage));
    }
    geometry.instanceCount = count;
    // Particles are not part of the size of anything
    geometry.boundingBox = new Box3();
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
    this.next = this.end = 0;
  }

  /** `part` is how far into the frame it comes out: a fast object leaves an even trail. */
  private spawn(born: number, part: number): void {
    const { values, mesh: { geometry }, object: { matrixWorld } } = this;
    const { birth, flight, trait, origin } = geometry.attributes as Record<string, InstancedBufferAttribute>;
    const i = this.next;
    if (flight!.getW(i) > 0 && birth!.getW(i) + flight!.getW(i) > born) return;
    this.next = (i + 1) % geometry.instanceCount;
    const lifetime = Math.max(within(values.lifetime), 1e-3);
    const { shape, radius } = values;
    const turn = Math.random() * Math.PI * 2;
    if (shape === 'Box') {
      place.set(...values.box).multiply(way.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5));
      way.set(0, 1, 0);
    } else if (shape === 'Line') {
      place.set((Math.random() * 2 - 1) * radius, 0, 0);
      way.set(0, 1, 0);
    } else if (shape === 'Sphere') {
      way.randomDirection();
      place.copy(way).multiplyScalar(radius * Math.cbrt(Math.random()));
    } else if (shape === 'Circle') {
      way.set(Math.cos(turn), 0, Math.sin(turn));
      place.copy(way).multiplyScalar(radius * Math.sqrt(Math.random()));
    } else {
      const out = Math.sqrt(Math.random());
      const tilt = MathUtils.degToRad(values.angle) * out;
      place.set(Math.cos(turn), 0, Math.sin(turn)).multiplyScalar(radius * out);
      way.set(Math.cos(turn) * Math.sin(tilt), Math.cos(tilt), Math.sin(turn) * Math.sin(tilt));
    }
    way.multiplyScalar(within(values.speed));
    middle.set(0, 0, 0);
    scale.setFromMatrixScale(matrixWorld);
    if (!values.followObject) {
      from.setFromMatrixPosition(this.before);
      to.setFromMatrixPosition(matrixWorld);
      middle.copy(from.lerp(to, part));
      matrix.copy(matrixWorld).setPosition(middle);
      place.applyMatrix4(matrix);
      way.applyMatrix4(matrix.setPosition(0, 0, 0));
    }
    birth!.setXYZW(i, place.x, place.y, place.z, born);
    flight!.setXYZW(i, way.x, way.y, way.z, lifetime);
    trait!.setXYZW(i, within(values.size), Math.random(), Math.max(scale.x, scale.y, scale.z), within(values.rotation));
    origin!.setXYZW(i, middle.x, middle.y, middle.z, within(values.spin));
    for (const attribute of [birth!, flight!, trait!, origin!]) {
      const { updateRanges, itemSize } = attribute;
      const last = updateRanges.at(-1);
      if (last && last.start + last.count === i * itemSize) last.count += itemSize;
      else attribute.addUpdateRange(i * itemSize, itemSize);
      attribute.needsUpdate = true;
    }
    this.end = Math.max(this.end, born + lifetime);
  }

  private show(): void {
    const { mesh, values } = this;
    const { uniforms } = mesh.material;
    for (const name of NUMBERS) uniforms[name]!.value = values[name];
    (uniforms.force!.value as Vector3).fromArray(values.force).y -= values.gravity;
    (uniforms.axis!.value as Vector3).setFromMatrixColumn(mesh.matrixWorld, 1).normalize();
    const written = JSON.stringify([values.colors, values.sizes]);
    if (written !== this.written) writeLife(this.life, values);
    this.written = written;
    uniforms.time!.value = this.time;
    uniforms.follows!.value = values.followObject;
    uniforms.map!.value = this.map;
    uniforms.look!.value = this.map ? PARTICLE_LOOKS.length : PARTICLE_LOOKS.indexOf(values.look);
    mesh.material.blending = values.blending === 'Additive' ? AdditiveBlending : NormalBlending;
    mesh.visible = values.enabled && this.time < this.end;
  }

  private async paint(url: string): Promise<void> {
    this.url = url;
    const source = url ? await this.load(url) : null;
    if (this.url !== url) return; // changed again, or gone
    this.map?.dispose();
    this.map = null;
    if (source) {
      this.map = source.clone();
      this.map.colorSpace = SRGBColorSpace;
      this.map.needsUpdate = true;
    }
    this.show();
  }
}

export interface ParticlesOptions {
  readonly loadTexture: LoadTexture;
  /** A picture arrived. */
  onChange?(): void;
  onError(message: string, error: unknown): void;
}

/** The Particle Systems of a scene, for the editor and for the game. */
export class Particles {
  /** What is drawn. It has to be in the scene. */
  readonly root = new Group();
  private readonly systems = new Map<Object3D, ParticleSystem>();

  constructor(private readonly options: ParticlesOptions) {
    this.root.name = '(particles)';
  }

  of(object: Object3D): ParticleSystem | null {
    return this.systems.get(object) ?? null;
  }

  /** The Particle System components there are now. Returns the new ones. */
  sync(entries: readonly { object: Object3D; data: unknown }[]): ParticleSystem[] {
    const kept = new Set(entries.map(({ object }) => object));
    for (const [object, system] of [...this.systems]) {
      if (kept.has(object)) continue;
      this.systems.delete(object);
      system.dispose();
    }
    const added: ParticleSystem[] = [];
    for (const { object, data } of entries) {
      let system = this.systems.get(object);
      if (!system) {
        this.systems.set(object, system = new ParticleSystem(object, (url) => this.load(url)));
        this.root.add(system.mesh);
        added.push(system);
      } else if (system.data === data) continue;
      system.configure(data);
    }
    return added;
  }

  update(dt: number): void {
    for (const system of this.systems.values()) {
      if (isShown(system.object)) system.advance(dt);
      else system.mesh.visible = false;
    }
  }

  /** For the editor: those that are chosen run, over and over; the others are a picture. Returns whether any runs. */
  preview(dt: number, isChosen: (object: Object3D) => boolean): boolean {
    let runs = false;
    for (const system of this.systems.values()) {
      const { object, mesh } = system;
      const shown = isShown(object) && system.values.enabled;
      const chosen = shown && isChosen(object);
      if (!shown) mesh.visible = false;
      else if (chosen) {
        runs = true;
        system.playing = true;
        system.advance(dt, true);
      } else if (system.isMoved || mesh.userData.still !== system.data) system.still();
      mesh.userData.still = shown && !chosen ? system.data : null;
    }
    return runs;
  }

  private async load(url: string): Promise<Texture | null> {
    try {
      return await this.options.loadTexture(url);
    } catch (error) {
      this.options.onError(`Could not load the picture ${url}`, error);
      return null;
    } finally {
      this.options.onChange?.();
    }
  }
}

function isShown(object: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
  return true;
}
