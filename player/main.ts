// The page of a built game. In the editor, ThreeViewport does this work.
import { applyAmbient, createGame, enableShadows, PostProcessor, type Prefabs, type SceneData } from 'creeper';
import { AudioLoader, DirectionalLight, HemisphereLight, Object3D, PerspectiveCamera, Scene, Timer, WebGLRenderer } from 'three';
import { config, previews, scripts } from 'virtual:creeper-game';
import { colyseus } from '../net/client';
import type { Json } from '../src/domain/json';
import { ModelLoader } from '../src/infrastructure/three/ModelLoader';
import { Sky } from '../src/infrastructure/three/Sky';

const message = document.getElementById('message')!;

/** Relative to the page, so the game also works in a subfolder of a website. */
const hrefOf = (url: string) => (url.startsWith(`${config.assetsUrl}/`) ? `.${url.split('/').map(encodeURIComponent).join('/')}` : url);

async function readJson<T>(file: string): Promise<T> {
  const response = await fetch(`./_app/${file}.json`);
  if (!response.ok) throw new Error(`${file} was not found`);
  return await response.json() as T;
}
const loadScene = (name: string) => readJson<SceneData>(`scenes/${encodeURIComponent(name)}`);

async function build(type: string): Promise<Object3D> {
  const result = await previews[type]!();
  const object = result instanceof Object3D ? result : result.group;
  if (!object) throw new Error('the module did not return a three.js object');
  enableShadows(object);
  return object;
}

async function start(): Promise<void> {
  document.title = config.name;
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;

  const world = new Scene();
  const camera = new PerspectiveCamera(55, 1, 0.1, 4000);
  camera.position.set(8, 6, 12);
  camera.lookAt(0, 0, 0);
  const sky = new Sky();
  // For scenes without a light of their own
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(40, 80, 30);
  const ambient = new HemisphereLight();
  world.add(sky, sun, ambient);

  const [scene, prefabs] = await Promise.all([loadScene(config.start), readJson<Prefabs>('prefabs')]);
  const models = new ModelLoader(renderer, hrefOf);
  const game = await createGame(scene, {
    camera, scripts, prefabs, loadScene,
    net: colyseus,
    title: config.name,
    scene: config.start,
    loadModel: (url) => models.instantiate(url),
    loadTexture: models.loadTexture,
    hrefOf,
    loadSound: (url) => new AudioLoader().loadAsync(hrefOf(url)),
    build: (type) => (type in previews ? build(type) : null),
    onScene: (data) => surround(data),
  });
  const surround = (data: SceneData) => {
    sky.apply(config.sky ?? undefined, (data as { sky?: Json }).sky);
    sun.visible = ambient.visible = !game.lit;
    applyAmbient(ambient, data.lighting);
  };
  surround(scene);
  world.add(game.root);

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();
  document.body.append(canvas);
  game.input.listen(canvas);
  canvas.focus();
  message.textContent = '';
  const post = new PostProcessor(renderer);
  const timer = new Timer();
  /** Milliseconds, as `time`. */
  let next = 0;
  renderer.setAnimationLoop((time) => {
    if (game.maxFps > 0) {
      // Screens are not exactly on time
      if (time < next - 2) return;
      next = Math.max(next + 1000 / game.maxFps, time);
    }
    timer.update(time);
    game.update(Math.min(timer.getDelta(), 0.05));
    const ratio = Math.min(devicePixelRatio, 2) * game.renderScale;
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    game.reflections.update(renderer, world, camera);
    post.render(world, camera, game.postProcessing());
  });
}

start().catch((error: unknown) => {
  console.error(error);
  message.textContent = location.protocol === 'file:'
    ? 'Browsers do not run games from a file. Put this folder on a web server.'
    : `The game could not start: ${error instanceof Error ? error.message : error}`;
});
