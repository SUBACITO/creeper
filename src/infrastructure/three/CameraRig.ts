import { Box3, MOUSE, MathUtils, PerspectiveCamera, Sphere, Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const FLY_KEYS: Record<string, readonly [number, number, number]> = {
  KeyW: [0, 0, -1], KeyS: [0, 0, 1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyQ: [0, -1, 0], KeyE: [0, 1, 0],
};
/** Relative to the horizontal direction of the view, so walking never dives into the ground. */
const WALK_KEYS: Record<string, readonly [number, number, number]> = {
  ArrowUp: [0, 0, -1], ArrowDown: [0, 0, 1], ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], PageUp: [0, 1, 0], PageDown: [0, -1, 0],
};
const UP = new Vector3(0, 1, 0);
const LOOK_SPEED = 0.0025;

/** Left drag orbits, middle drag pans, wheel zooms; hold right and use WASD/QE to fly; arrow keys walk. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(55, 1, 0.1, 4000);
  readonly orbit: OrbitControls;
  /** Off while a game runs, which then gets the keys. */
  private keyboard = true;
  private saved: { camera: PerspectiveCamera; target: Vector3 } | null = null;
  private readonly keys = new Set<string>();
  private flying = false;
  private fast = false;
  private speed = 18;

  constructor(element: HTMLElement, private readonly onChange: () => void) {
    this.camera.position.set(24, 18, 30);
    this.orbit = new OrbitControls(this.camera, element);
    this.orbit.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: null };
    this.orbit.addEventListener('change', onChange);
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    element.addEventListener('pointerdown', (e) => {
      if (e.button !== 2 || !this.orbit.enabled) return;
      element.setPointerCapture(e.pointerId);
      this.flying = true;
      this.orbit.enabled = false;
      onChange();
    });
    element.addEventListener('pointermove', (e) => this.look(e));
    for (const type of ['pointerup', 'pointercancel'] as const) {
      element.addEventListener(type, (e) => { if (e.button === 2 || type === 'pointercancel') this.stopFlying(); });
    }
    element.addEventListener('wheel', (e) => {
      if (!this.flying) return;
      e.preventDefault();
      this.speed = MathUtils.clamp(this.speed * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 400);
    }, { passive: false });
    // Capture phase: while flying, W/E/R must not switch tools
    window.addEventListener('keydown', (e) => {
      if (!this.keyboard) return;
      this.fast = e.shiftKey;
      const walks = e.code in WALK_KEYS && !e.ctrlKey && !e.metaKey && !e.altKey
        && (this.flying || e.target === element || e.target === document.body);
      if (!walks && !(this.flying && e.code in FLY_KEYS)) return;
      e.preventDefault();
      e.stopPropagation();
      this.keys.add(e.code);
      onChange();
    }, true);
    window.addEventListener('keyup', (e) => {
      this.fast = e.shiftKey;
      this.keys.delete(e.code);
    }, true);
    window.addEventListener('blur', () => {
      this.stopFlying();
      this.keys.clear(); // the key may be released in another window
    });
  }

  /** Hand the camera to a running game. */
  lend(): void {
    this.keyboard = false;
    this.keys.clear();
    this.saved = { camera: this.camera.clone(), target: this.orbit.target.clone() };
  }

  /** The mouse belongs to the game too, when it has a camera of its own or captures the mouse. */
  set mouse(enabled: boolean) {
    if (this.saved) this.orbit.enabled = enabled;
  }

  /** Take the camera back as it was, whatever the game did to it. */
  takeBack(): void {
    if (!this.saved) return;
    const { camera, target } = this.saved;
    this.saved = null;
    this.keyboard = true;
    this.orbit.enabled = true;
    const { aspect } = this.camera; // the panel may have been resized
    this.camera.removeFromParent();
    this.camera.copy(camera, false);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.orbit.target.copy(target);
  }

  private look(event: PointerEvent): void {
    if (!this.flying) return;
    const distance = this.camera.position.distanceTo(this.orbit.target);
    this.camera.rotation.reorder('YXZ');
    this.camera.rotation.y -= event.movementX * LOOK_SPEED;
    this.camera.rotation.x = MathUtils.clamp(this.camera.rotation.x - event.movementY * LOOK_SPEED, -1.55, 1.55);
    this.orbit.target.set(0, 0, -distance).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    this.onChange();
  }

  private stopFlying(): void {
    if (!this.flying) return;
    this.flying = false;
    this.keys.clear();
    this.orbit.enabled = true;
  }

  /** Returns true while the camera keeps moving on its own. */
  update(dt: number): boolean {
    if (this.keys.size) {
      const fly = new Vector3();
      const walk = new Vector3();
      for (const key of this.keys) {
        if (key in FLY_KEYS) fly.add(new Vector3(...FLY_KEYS[key]!));
        else walk.add(new Vector3(...WALK_KEYS[key]!));
      }
      const boost = this.fast ? 3 : 1;
      fly.normalize().multiplyScalar(this.speed * boost * dt).applyQuaternion(this.camera.quaternion);
      // Zoomed out, the same step looks smaller
      const walkSpeed = Math.max(this.speed, this.camera.position.distanceTo(this.orbit.target) * 0.7);
      const right = new Vector3().setFromMatrixColumn(this.camera.matrix, 0);
      walk.normalize().multiplyScalar(walkSpeed * boost * dt).applyAxisAngle(UP, Math.atan2(-right.z, right.x));
      const move = fly.add(walk);
      this.camera.position.add(move);
      this.orbit.target.add(move);
    }
    if (this.saved) return false; // the game decides about its camera
    // Large scenes need a far plane, close work needs a near one
    const distance = this.camera.position.distanceTo(this.orbit.target);
    const far = Math.max(4000, distance * 6);
    const near = MathUtils.clamp(distance / 200, 0.05, 2);
    if (Math.abs(far - this.camera.far) > far * 0.1 || Math.abs(near - this.camera.near) > near * 0.2) {
      this.camera.far = far;
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
    return this.keys.size > 0;
  }

  frame(bounds: Box3): void {
    if (bounds.isEmpty()) return;
    const { center, radius } = bounds.getBoundingSphere(new Sphere());
    const direction = this.camera.position.clone().sub(this.orbit.target);
    if (direction.lengthSq() < 1e-6) direction.set(1, 0.7, 1);
    const distance = (Math.max(radius, 0.5) / Math.sin(MathUtils.degToRad(this.camera.fov / 2))) * 1.1;
    this.orbit.target.copy(center);
    this.camera.position.copy(center).addScaledVector(direction.normalize(), distance);
    this.orbit.update();
    this.onChange();
  }
}
