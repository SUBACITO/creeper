import {
  BufferGeometry, Color, DepthTexture, Float32BufferAttribute, HalfFloatType, Matrix4, Mesh, NearestFilter, NoBlending, NormalBlending, OrthographicCamera, ShaderMaterial, Vector2, Vector4,
  WebGLRenderTarget, type Camera, type IUniform, type Object3D, type Texture, type WebGLRenderer,
} from 'three';

/** Component of a scene file that changes the finished picture of the camera on the same object. */
export const POST_PROCESSING = 'PostProcessing';

export const TONE_MAPPINGS = ['None', 'Neutral', 'ACES', 'AgX'] as const;

export const POST_DEFAULTS = {
  enabled: true,
  toneMapping: 'Neutral' as (typeof TONE_MAPPINGS)[number],
  /** In stops: 1 is twice as bright. */
  exposure: 0,
  /** These three go from -1 to 1, and 0 changes nothing. */
  contrast: 0,
  saturation: 0,
  temperature: 0,
  filter: '#ffffff',
  /** Darkens corners and the places where things touch. */
  ambientOcclusion: 0,
  /** How far from a corner that reaches, in units of the scene. */
  occlusionRadius: 0.5,
  bloom: 0.3,
  /** Only what is brighter glows. 1 is white. */
  bloomThreshold: 1,
  bloomSpread: 0.7,
  vignette: 0.25,
  vignetteSoftness: 0.6,
  vignetteColor: '#000000',
  chromaticAberration: 0,
  grain: 0,
};

/** What a Post Processing component says. Scripts may change it at any time. */
export type PostEffects = typeof POST_DEFAULTS;

/** A copy with a value of the right type for everything. */
export function readPost(data: unknown): PostEffects {
  const given = (data ?? {}) as Record<string, unknown>;
  const values = Object.fromEntries(Object.entries(POST_DEFAULTS).map(([key, fallback]) => {
    const value = given[key];
    return [key, typeof value === typeof fallback && !Number.isNaN(value) ? value : fallback];
  })) as PostEffects;
  if (!TONE_MAPPINGS.includes(values.toneMapping)) values.toneMapping = POST_DEFAULTS.toneMapping;
  return values;
}

const SAMPLES = 4;
/** Each is half the size of the one before; more make the glow reach further. */
const MAX_LEVELS = 6;
const SMALLEST = 4;

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const material = (uniforms: Record<string, IUniform>, fragmentShader: string, blend = false) => new ShaderMaterial({
  uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false,
  transparent: blend, blending: blend ? NormalBlending : NoBlending,
});

/** Reads the depth of the picture. Expects the ordinary depth buffer of three.js, not a logarithmic or reversed one. */
const DEPTH = `
  uniform sampler2D depth; uniform mat4 unproject;
  vec3 positionAt(vec2 uv) {
    vec4 p = unproject * vec4(vec3(uv, texture2D(depth, uv).r) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }`;
const depthUniforms = () => ({ depth: { value: null }, unproject: { value: new Matrix4() } });

/** How open each place is, 0 to 1, and how far away it is. */
const occlude = () => material({ ...depthUniforms(), texel: { value: new Vector2() }, radius: { value: 0 }, project: { value: new Matrix4() } }, `
  ${DEPTH}
  uniform vec2 texel; uniform float radius; uniform mat4 project;
  varying vec2 vUv;
  const int SAMPLES = 16;
  /** Middle of a pixel of the depth: in between, the position would not belong to the depth that is read. */
  vec2 pixel(vec2 uv) { return (floor(uv / texel) + 0.5) * texel; }
  void main() {
    vec2 uv = pixel(vUv + texel * 0.25);
    if (texture2D(depth, uv).r >= 1.0) { gl_FragColor = vec4(1.0, 60000.0, 0.0, 1.0); return; } // the sky
    vec3 here = positionAt(uv);
    float away = -here.z;
    // Across an edge the depth jumps, so look to the side where it changes least
    vec3 right = positionAt(uv + vec2(texel.x, 0.0)) - here;
    vec3 left = here - positionAt(uv - vec2(texel.x, 0.0));
    vec3 up = positionAt(uv + vec2(0.0, texel.y)) - here;
    vec3 down = here - positionAt(uv - vec2(0.0, texel.y));
    vec3 normal = normalize(cross(abs(right.z) < abs(left.z) ? right : left, abs(up.z) < abs(down.z) ? up : down));

    // The radius as a part of the picture; w is 1 for an orthographic camera
    float w = project[2][3] * here.z + project[3][3];
    vec2 reach = min(radius * 0.5 * vec2(project[0][0], project[1][1]) / w, vec2(0.3));
    float turn = 6.28318 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float ignore = 0.02 * radius + 0.001 * away; // depth is not exact
    float sum = 0.0;
    for (int i = 0; i < SAMPLES; i++) {
      float part = (float(i) + 0.5) / float(SAMPLES);
      float angle = turn + float(i) * 2.39996;
      vec2 at = pixel(uv + vec2(cos(angle), sin(angle)) * part * reach);
      if (at != clamp(at, 0.0, 1.0)) continue;
      vec3 there = positionAt(at) - here;
      float near = max(1.0 - dot(there, there) / (radius * radius), 0.0);
      sum += near * max(dot(there, normal) - ignore, 0.0) / (length(there) + 1e-4);
    }
    gl_FragColor = vec4(clamp(1.0 - 2.5 * sum / float(SAMPLES), 0.0, 1.0), min(away, 60000.0), 0.0, 1.0);
  }`);

/** Takes the noise out, but not across the edges of things. */
const smooth = () => material({ source: { value: null }, texel: { value: new Vector2() }, direction: { value: new Vector2() } }, `
  uniform sampler2D source; uniform vec2 texel; uniform vec2 direction;
  varying vec2 vUv;
  void main() {
    vec2 here = texture2D(source, vUv).rg;
    vec2 sum = vec2(here.r, 1.0);
    for (int i = -4; i <= 4; i++) {
      if (i == 0) continue;
      vec2 there = texture2D(source, vUv + direction * texel * float(i)).rg;
      float weight = exp(-float(i * i) / 10.0) * max(1.0 - abs(there.g - here.g) / (here.g * 0.03), 0.0);
      sum += vec2(there.r, 1.0) * weight;
    }
    gl_FragColor = vec4(sum.x / sum.y, here.g, 0.0, 1.0);
  }`);

/** Half the size, smooth enough that small bright things do not flicker. */
const shrink = () => material({ source: { value: null }, texel: { value: new Vector2() }, threshold: { value: -1 } }, `
  uniform sampler2D source; uniform vec2 texel; uniform float threshold;
  varying vec2 vUv;
  vec3 at(float x, float y) { return clamp(texture2D(source, vUv + vec2(x, y) * texel).rgb, 0.0, 100.0); }
  void main() {
    vec3 color = at(0.0, 0.0) * 0.125
      + (at(-1.0, -1.0) + at(1.0, -1.0) + at(-1.0, 1.0) + at(1.0, 1.0)) * 0.125
      + (at(-2.0, 0.0) + at(2.0, 0.0) + at(0.0, -2.0) + at(0.0, 2.0)) * 0.0625
      + (at(-2.0, -2.0) + at(2.0, -2.0) + at(-2.0, 2.0) + at(2.0, 2.0)) * 0.03125;
    if (threshold >= 0.0) {
      float brightness = max(color.r, max(color.g, color.b));
      float knee = threshold * 0.5 + 1e-4;
      float soft = clamp(brightness - threshold + knee, 0.0, 2.0 * knee);
      color *= max(soft * soft / (4.0 * knee), brightness - threshold) / max(brightness, 1e-4);
    }
    gl_FragColor = vec4(color, 1.0);
  }`);

/** Drawn over the level above it. */
const grow = () => material({ source: { value: null }, texel: { value: new Vector2() }, spread: { value: 0 } }, `
  uniform sampler2D source; uniform vec2 texel; uniform float spread;
  varying vec2 vUv;
  vec3 at(float x, float y) { return texture2D(source, vUv + vec2(x, y) * texel).rgb; }
  void main() {
    vec3 color = at(0.0, 0.0) * 4.0
      + (at(-1.0, 0.0) + at(1.0, 0.0) + at(0.0, -1.0) + at(0.0, 1.0)) * 2.0
      + at(-1.0, -1.0) + at(1.0, -1.0) + at(-1.0, 1.0) + at(1.0, 1.0);
    gl_FragColor = vec4(color / 16.0, spread);
  }`, true);

const finish = () => material({
  ...depthUniforms(), openness: { value: null }, opennessSize: { value: new Vector2() }, occlusion: { value: 0 },
  source: { value: null }, glow: { value: null }, bloom: { value: 0 }, exposure: { value: 1 }, filterColor: { value: new Color() },
  contrast: { value: 0 }, saturation: { value: 0 }, temperature: { value: 0 }, toneMapping: { value: 0 }, toneMappingExposure: { value: 1 },
  vignette: { value: 0 }, vignetteSoftness: { value: 0 }, vignetteColor: { value: new Color() },
  aberration: { value: 0 }, grain: { value: 0 }, seed: { value: 0 },
}, `
  #include <common>
  #include <tonemapping_pars_fragment>
  ${DEPTH}
  uniform sampler2D openness; uniform vec2 opennessSize; uniform float occlusion;
  uniform sampler2D source; uniform sampler2D glow; uniform float bloom; uniform float exposure; uniform vec3 filterColor;
  uniform float contrast; uniform float saturation; uniform float temperature; uniform int toneMapping;
  uniform float vignette; uniform float vignetteSoftness; uniform vec3 vignetteColor;
  uniform float aberration; uniform float grain; uniform float seed;
  varying vec2 vUv;
  float noise(vec2 at) {
    vec3 p = fract(vec3(at.xyx) * 0.1031 + seed);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  /** It has half the size of the picture: take what is as far away as this pixel. */
  float opennessAt(vec2 uv) {
    float away = min(-positionAt(uv).z, 60000.0);
    vec2 at = uv * opennessSize - 0.5;
    vec2 part = fract(at);
    vec2 sum = vec2(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 corner = vec2(float(i % 2), float(i / 2));
      vec2 value = texture2D(openness, (floor(at) + corner + 0.5) / opennessSize).rg;
      vec2 share = mix(1.0 - part, part, corner);
      sum += vec2(value.r, 1.0) * (share.x * share.y + 0.01) / (0.005 + abs(value.g - away) / away);
    }
    return sum.x / sum.y;
  }
  void main() {
    vec2 fromCentre = vUv - 0.5;
    vec3 color = texture2D(source, vUv).rgb;
    if (aberration > 0.0) {
      vec2 shift = fromCentre * dot(fromCentre, fromCentre) * aberration * 0.1;
      color.r = texture2D(source, vUv - shift).r;
      color.b = texture2D(source, vUv + shift).b;
    }
    if (occlusion > 0.0) color *= 1.0 - occlusion * (1.0 - opennessAt(vUv));
    if (bloom > 0.0) color += texture2D(glow, vUv).rgb * bloom;

    color = max(color, 0.0) * exposure * filterColor;
    vec3 balance = vec3(1.0 + 0.3 * temperature, 1.0, 1.0 - 0.3 * temperature);
    color *= balance / luminance(balance);
    if (contrast != 0.0) color = 0.18 * pow(color / 0.18, vec3(1.0 + contrast)); // around middle grey
    color = max(mix(vec3(luminance(color)), color, 1.0 + saturation), 0.0);

    if (toneMapping == 1) color = NeutralToneMapping(color);
    else if (toneMapping == 2) color = ACESFilmicToneMapping(color);
    else if (toneMapping == 3) color = AgXToneMapping(color);
    color = clamp(color, 0.0, 1.0);

    // 1 in the corners
    float edge = smoothstep(min(1.0 - vignetteSoftness, 0.99), 1.0, length(fromCentre) * 1.41421);
    gl_FragColor = vec4(mix(color, vignetteColor, edge * vignette), 1.0);
    #include <colorspace_fragment>
    // Without a trace of noise, soft gradients show steps
    float amount = grain * 0.25 * (1.0 - 0.6 * luminance(gl_FragColor.rgb)) + 1.0 / 255.0;
    gl_FragColor.rgb += (noise(gl_FragCoord.xy) - 0.5) * amount;
  }`);

/** Only ambient occlusion has to read the depth. */
const pictureOf = (withDepth: boolean) => new WebGLRenderTarget(1, 1, {
  type: HalfFloatType, samples: SAMPLES, ...(withDepth ? { depthTexture: new DepthTexture(1, 1) } : {}),
});

/** Draws what a camera sees and then its effects. Use it instead of `renderer.render`. */
export class PostProcessor {
  private picture = pictureOf(false);
  private readonly openness = [0, 1].map(() => new WebGLRenderTarget(1, 1, {
    type: HalfFloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter,
  })) as [WebGLRenderTarget, WebGLRenderTarget];
  private readonly occlude = occlude();
  private readonly smooth = smooth();
  private levels: WebGLRenderTarget[] = [];
  private readonly shrink = shrink();
  private readonly grow = grow();
  private readonly finish = finish();
  /** One triangle that covers everything. */
  private readonly screen = new Mesh(new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    .setAttribute('uv', new Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2)));
  private readonly flat = new OrthographicCamera();
  private readonly viewport = new Vector4();
  private used = false;

  constructor(private readonly renderer: WebGLRenderer) {
    this.screen.frustumCulled = false;
  }

  /** Memory the last picture took for its effects. */
  get bytes(): number {
    if (!this.used) return 0;
    const { width, height, depthTexture } = this.picture;
    const small = depthTexture ? [...this.levels, ...this.openness] : this.levels;
    return width * height * (8 + SAMPLES * 12 + (depthTexture ? 4 : 0)) + small.reduce((sum, level) => sum + level.width * level.height * 8, 0);
  }

  /** Fills the viewport of the renderer. Without effects this is an ordinary `renderer.render`. */
  render(scene: Object3D, camera: Camera, effects: PostEffects | null): void {
    const { renderer } = this;
    this.used = effects?.enabled === true;
    if (!effects?.enabled) return renderer.render(scene, camera);

    const target = renderer.getRenderTarget();
    const { autoClear } = renderer;
    renderer.getViewport(this.viewport).multiplyScalar(renderer.getPixelRatio());
    const occluded = effects.ambientOcclusion > 0 && effects.occlusionRadius > 0;
    this.keepDepth(occluded);
    const { picture } = this;
    this.resize(Math.max(1, Math.round(this.viewport.z)), Math.max(1, Math.round(this.viewport.w)));

    renderer.autoClear = true;
    renderer.setRenderTarget(picture);
    renderer.render(scene, camera);
    renderer.autoClear = false;
    if (occluded) this.findCorners(camera, effects.occlusionRadius);
    if (effects.bloom > 0) this.makeGlow(effects);

    const { uniforms } = this.finish;
    uniforms.source!.value = picture.texture;
    uniforms.occlusion!.value = occluded ? Math.min(effects.ambientOcclusion, 1) : 0;
    uniforms.depth!.value = picture.depthTexture;
    uniforms.unproject!.value.copy(camera.projectionMatrixInverse);
    uniforms.openness!.value = this.openness[0].texture;
    uniforms.opennessSize!.value.set(this.openness[0].width, this.openness[0].height);
    uniforms.glow!.value = this.levels[0]!.texture;
    uniforms.bloom!.value = effects.bloom;
    uniforms.exposure!.value = 2 ** effects.exposure;
    uniforms.filterColor!.value.set(effects.filter);
    uniforms.contrast!.value = Math.max(effects.contrast, -1);
    uniforms.saturation!.value = Math.max(effects.saturation, -1);
    uniforms.temperature!.value = Math.min(Math.max(effects.temperature, -1), 1);
    uniforms.toneMapping!.value = TONE_MAPPINGS.indexOf(effects.toneMapping);
    uniforms.vignette!.value = Math.min(Math.max(effects.vignette, 0), 1);
    uniforms.vignetteSoftness!.value = effects.vignetteSoftness;
    uniforms.vignetteColor!.value.set(effects.vignetteColor);
    uniforms.aberration!.value = effects.chromaticAberration;
    uniforms.grain!.value = effects.grain;
    uniforms.seed!.value = Math.random();
    this.pass(this.finish, target);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.picture.depthTexture?.dispose();
    this.picture.dispose();
    for (const target of this.openness) target.dispose();
    for (const level of this.levels) level.dispose();
    this.levels = [];
    for (const shader of [this.occlude, this.smooth, this.shrink, this.grow, this.finish]) shader.dispose();
    this.screen.geometry.dispose();
  }

  private keepDepth(wanted: boolean): void {
    if (wanted === (this.picture.depthTexture !== null)) return;
    this.picture.depthTexture?.dispose();
    this.picture.dispose();
    this.picture = pictureOf(wanted);
  }

  private findCorners(camera: Camera, radius: number): void {
    const [result, other] = this.openness;
    const { uniforms } = this.occlude;
    uniforms.depth!.value = this.picture.depthTexture;
    uniforms.unproject!.value.copy(camera.projectionMatrixInverse);
    uniforms.project!.value.copy(camera.projectionMatrix);
    uniforms.radius!.value = radius;
    uniforms.texel!.value.set(1 / this.picture.width, 1 / this.picture.height);
    this.pass(this.occlude, result);
    this.smooth.uniforms.direction!.value.set(1, 0);
    this.pass(this.smooth, other, result);
    this.smooth.uniforms.direction!.value.set(0, 1);
    this.pass(this.smooth, result, other);
  }

  private makeGlow({ bloomThreshold, bloomSpread }: PostEffects): void {
    const { levels, picture } = this;
    levels.forEach((level, i) => {
      const from = levels[i - 1] ?? picture;
      this.shrink.uniforms.threshold!.value = i ? -1 : Math.max(bloomThreshold, 0);
      this.pass(this.shrink, level, from);
    });
    this.grow.uniforms.spread!.value = Math.min(Math.max(bloomSpread, 0), 1);
    for (let i = levels.length - 1; i > 0; i--) this.pass(this.grow, levels[i - 1]!, levels[i]!);
  }

  private pass(shader: ShaderMaterial, to: WebGLRenderTarget | null, from?: WebGLRenderTarget): void {
    if (from) {
      shader.uniforms.source!.value = from.texture satisfies Texture;
      shader.uniforms.texel!.value.set(1 / from.width, 1 / from.height);
    }
    this.screen.material = shader;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.screen, this.flat);
  }

  private resize(width: number, height: number): void {
    const { picture } = this;
    if (this.levels.length && picture.width === width && picture.height === height) return;
    picture.setSize(width, height);
    for (const target of this.openness) target.setSize(Math.max(1, width >> 1), Math.max(1, height >> 1));
    for (const level of this.levels) level.dispose();
    this.levels = [];
    let [w, h] = [width, height];
    do {
      [w, h] = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
      this.levels.push(new WebGLRenderTarget(w, h, { type: HalfFloatType, depthBuffer: false }));
    } while (this.levels.length < MAX_LEVELS && Math.min(w, h) >= SMALLEST * 2);
  }
}
