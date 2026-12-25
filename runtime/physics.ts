import type RapierModule from '@dimforge/rapier3d-compat';
import type { Collider as RapierCollider, ColliderDesc, EventQueue, KinematicCharacterController, RigidBody, World } from '@dimforge/rapier3d-compat';
import { Box3, Matrix4, Quaternion, Vector3, type BufferGeometry, type InstancedMesh, type Mesh, type Object3D } from 'three';

type Rapier = typeof RapierModule;
type Values = Readonly<Record<string, unknown>>;

/** Components of a scene file that need physics. */
const RIGIDBODY = 'Rigidbody';
const CHARACTER = 'CharacterController';
const MESH_COLLIDER = 'MeshCollider';
const COLLIDERS: readonly string[] = ['BoxCollider', 'SphereCollider', 'CapsuleCollider', MESH_COLLIDER];

/** Physics always advances by this many seconds at a time. */
export const FIXED_STEP = 1 / 60;
/** A character stays this far from what it touches, inside the size it was given. */
const SKIN = 0.02;
/** How heavy a character is for the objects it pushes, in kilograms. */
const CHARACTER_MASS = 70;
const UNIT = new Vector3(1, 1, 1);
const UP = new Vector3(0, 1, 0);

export interface RayHit {
  /** The object with the Rigidbody or Character Controller, else the one with the collider. */
  readonly object: Object3D;
  readonly point: Vector3;
  readonly normal: Vector3;
  readonly distance: number;
}

export type ContactKind = 'collision' | 'trigger';

export interface PhysicsEvents {
  /** Something started or stopped touching `object`. */
  contact(kind: ContactKind, entered: boolean, object: Object3D, other: Object3D): void;
  report(message: string, error: unknown): void;
}

const number = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const vector = (value: unknown): Vector3 => (Array.isArray(value) ? new Vector3(number(value[0], 0), number(value[1], 0), number(value[2], 0)) : new Vector3());
const isOn = (values: Values): boolean => values.enabled !== false;
const nameOf = (object: Object3D): string => object.name || object.type;

/** Position and rotation of an object in the world. Physics knows no scale, so sizes are multiplied by it. */
class Pose {
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  readonly scale = new Vector3();

  read(object: Object3D): this {
    object.updateWorldMatrix(true, false);
    object.matrixWorld.decompose(this.position, this.rotation, this.scale);
    return this;
  }

  copy({ position, rotation, scale }: Pose): this {
    this.position.copy(position);
    this.rotation.copy(rotation);
    this.scale.copy(scale);
    return this;
  }
}

const pose = new Pose();
const parentRotation = new Quaternion();

/** Put an object somewhere in the world, whatever its parent is. */
function place(object: Object3D, position: Vector3, rotation?: Quaternion): void {
  object.position.copy(position);
  if (rotation) object.quaternion.copy(rotation);
  if (!object.parent) return;
  object.parent.updateWorldMatrix(true, false);
  object.parent.worldToLocal(object.position);
  if (rotation) object.quaternion.premultiply(object.parent.getWorldQuaternion(parentRotation).invert());
}

/** An object moved by physics: from `this.game.physics.body(object)`. */
export class Body {
  private readonly from = new Pose();
  private readonly to = new Pose();
  /** Where physics last put the object. Anywhere else means that a script moved it. */
  private readonly drawnPosition = new Vector3();
  private readonly drawnRotation = new Quaternion();
  private pushed = false;

  constructor(readonly object: Object3D, private readonly raw: RigidBody) {
    this.to.read(object);
    this.from.copy(this.to);
    this.remember();
  }

  get mass(): number {
    return this.raw.mass();
  }

  /** Metres per second. Assign a vector to change it. */
  get velocity(): Vector3 {
    return new Vector3().copy(this.raw.linvel());
  }

  set velocity(value: Vector3) {
    this.raw.setLinvel(value, true);
  }

  /** Radians per second around each axis. */
  get angularVelocity(): Vector3 {
    return new Vector3().copy(this.raw.angvel());
  }

  set angularVelocity(value: Vector3) {
    this.raw.setAngvel(value, true);
  }

  /** @internal Another player moves it: it follows its object instead of falling. */
  set remote(value: boolean) {
    if (value && !this.raw.isKinematic()) this.wasDynamic = true;
    if (!this.wasDynamic) return;
    // RigidBodyType: 0 is dynamic, 2 kinematic by position
    this.raw.setBodyType(value ? 2 : 0, true);
    if (!value) this.wasDynamic = false;
  }

  private wasDynamic = false;

  /** Push during the next step, in newtons. For a steady push call it from every `fixedUpdate`. */
  addForce(force: Vector3): void {
    this.raw.addForce(force, true);
    this.pushed = true;
  }

  addTorque(torque: Vector3): void {
    this.raw.addTorque(torque, true);
    this.pushed = true;
  }

  /** One hit, such as a jump or an explosion: changes the speed by impulse / mass at once. */
  addImpulse(impulse: Vector3, point?: Vector3): void {
    if (point) this.raw.applyImpulseAtPoint(impulse, point, true);
    else this.raw.applyImpulse(impulse, true);
  }

  /** @internal */
  beforeStep(): void {
    if (this.raw.isKinematic()) {
      pose.read(this.object);
      this.raw.setNextKinematicTranslation(pose.position);
      this.raw.setNextKinematicRotation(pose.rotation);
      return;
    }
    const { object } = this;
    if (!object.position.equals(this.drawnPosition) || !object.quaternion.equals(this.drawnRotation)) {
      this.to.read(object);
      this.raw.setTranslation(this.to.position, true);
      this.raw.setRotation(this.to.rotation, true);
      this.remember();
    }
    this.from.copy(this.to);
  }

  /** @internal */
  afterStep(): void {
    if (this.pushed) {
      this.raw.resetForces(false);
      this.raw.resetTorques(false);
      this.pushed = false;
    }
    if (this.raw.isKinematic()) return;
    this.to.position.copy(this.raw.translation());
    this.to.rotation.copy(this.raw.rotation());
  }

  /** @internal Screens refresh more often than physics steps, so draw between the last two steps. */
  draw(part: number): void {
    if (this.raw.isKinematic()) return;
    const { object, from, to } = this;
    // A script moved it after the last step; the next step takes that over
    if (!object.position.equals(this.drawnPosition) || !object.quaternion.equals(this.drawnRotation)) return;
    if (from.position.equals(to.position) && from.rotation.equals(to.rotation) && this.raw.isSleeping()) return;
    place(object, pose.position.lerpVectors(from.position, to.position, part), pose.rotation.slerpQuaternions(from.rotation, to.rotation, part));
    this.remember();
  }

  private remember(): void {
    this.drawnPosition.copy(this.object.position);
    this.drawnRotation.copy(this.object.quaternion);
  }
}

/** Something that goes where its object goes: a collider without a Rigidbody, or a character. */
interface Follower {
  readonly object: Object3D;
  /** Where the object was last. */
  readonly matrix: Matrix4;
  put(at: Pose, matrix: Matrix4): void;
}

function follow(item: Follower): void {
  item.object.updateWorldMatrix(true, false);
  if (item.matrix.equals(item.object.matrixWorld)) return;
  item.matrix.copy(item.object.matrixWorld);
  item.put(pose.read(item.object), item.matrix);
}

interface CharacterParts {
  readonly raw: RapierCollider;
  readonly item: Follower;
  readonly controller: KinematicCharacterController;
  readonly blocks: (collider: RapierCollider) => boolean;
  readonly step: number;
  /** Seconds the current frame lasts. */
  readonly frame: () => number;
}

/** Walks into walls, up steps and over slopes: from `this.game.physics.character(object)`. */
export class Character {
  /** Stood on something after the last `move`. */
  grounded = false;

  constructor(readonly object: Object3D, private readonly parts: CharacterParts) {}

  /** Height in metres. Changing it keeps the feet where they are, for crouching. */
  get height(): number {
    const { raw } = this.parts;
    return 2 * (raw.halfHeight() + raw.radius() + SKIN);
  }

  set height(value: number) {
    const { raw } = this.parts;
    const before = raw.halfHeight();
    const next = Math.max(value / 2 - raw.radius() - SKIN, 1e-3);
    if (Math.abs(next - before) < 1e-6) return;
    const { x, y, z } = raw.translationWrtParent()!;
    raw.setHalfHeight(next);
    raw.setTranslationWrtParent({ x, y: y + next - before, z });
  }

  /** Move by a distance in metres, as far as the world allows. Returns how far it really went. */
  move(distance: Vector3): Vector3 {
    const { x, y, z } = distance;
    const stood = this.grounded;
    follow(this.parts.item);
    // Sideways and up or down apart: a character that is pressed on the floor while it walks is slowed down by it
    const moved = y > 0 ? this.slide(0, y, 0) : new Vector3();
    moved.add(this.slide(x, 0, z));
    if (y > 0) this.grounded = false;
    else {
      moved.add(this.slide(0, y, 0));
      this.grounded = this.parts.controller.computedGrounded();
      if (stood && !this.grounded && this.parts.step > 0) moved.add(this.stepDown());
    }
    return moved;
  }

  /** Stay on the ground when walking down a slope or a step instead of falling a little. */
  private stepDown(): Vector3 {
    const before = pose.read(this.object).position.clone();
    const moved = this.slide(0, -this.parts.step, 0);
    this.grounded = this.parts.controller.computedGrounded();
    if (this.grounded) return moved;
    place(this.object, before);
    follow(this.parts.item);
    return moved.set(0, 0, 0);
  }

  /** Bring bodies in the way up to walking speed, heavy ones less. */
  private push(x: number, z: number): void {
    const { controller, frame } = this.parts;
    const way = new Vector3();
    for (let i = 0; i < controller.numComputedCollisions(); i++) {
      const hit = controller.computedCollision(i);
      const body = hit?.collider?.parent();
      if (!hit || !body?.isDynamic()) continue;
      way.copy(hit.normal1).setY(0);
      if (way.lengthSq() < 0.1) continue; // stands on it
      way.normalize().negate();
      const wanted = (x * way.x + z * way.z) / frame() * CHARACTER_MASS / (CHARACTER_MASS + body.mass());
      const missing = wanted - way.dot(body.linvel() as Vector3);
      if (wanted > 0 && missing > 0) body.applyImpulse(way.multiplyScalar(missing * body.mass()), true);
    }
  }

  private slide(x: number, y: number, z: number): Vector3 {
    const { raw, item, controller, blocks } = this.parts;
    controller.computeColliderMovement(raw, { x, y, z }, undefined, undefined, blocks);
    const moved = new Vector3().copy(controller.computedMovement());
    if (y === 0) this.push(x, z);
    place(this.object, pose.read(this.object).position.add(moved));
    follow(item);
    return moved;
  }
}

interface Owned {
  /** The object with the collider. */
  readonly object: Object3D;
  /** What moves it: a Rigidbody or a character, else itself. */
  readonly owner: Object3D;
  readonly moves: boolean;
  readonly sensor: boolean;
}

interface Touch {
  readonly kind: ContactKind;
  readonly object: Object3D;
  readonly other: Object3D;
  count: number;
}

export const needsPhysics = (components: Values): boolean =>
  Object.keys(components).some((type) => type === RIGIDBODY || type === CHARACTER || COLLIDERS.includes(type));

export class Physics {
  /** Metres per second squared. */
  readonly gravity = new Vector3(0, -9.81, 0);
  /** @internal Seconds the current frame lasts. */
  frame = FIXED_STEP;
  private readonly events: EventQueue;
  private readonly bodies = new Map<Object3D, { body: Body; raw: RigidBody }>();
  private readonly characters = new Map<Object3D, { character: Character; raw: RigidBody; controller: KinematicCharacterController }>();
  private readonly followers: Follower[] = [];
  /** By collider handle. */
  private readonly owned = new Map<number, Owned>();
  private readonly touches = new Map<string, Touch>();

  private constructor(private readonly rapier: Rapier, private readonly world: World, private readonly listener: PhysicsEvents) {
    this.events = new rapier.EventQueue(true);
    world.timestep = FIXED_STEP;
  }

  /** The engine is a large download, so only games that use it load it. */
  static async load(listener: PhysicsEvents): Promise<Physics> {
    const { default: rapier } = await import('@dimforge/rapier3d-compat');
    await rapier.init();
    return new Physics(rapier, new rapier.World({ x: 0, y: -9.81, z: 0 }), listener);
  }

  body(object: Object3D): Body | null {
    return this.bodies.get(object)?.body ?? null;
  }

  character(object: Object3D): Character | null {
    return this.characters.get(object)?.character ?? null;
  }

  /** Give an object physics while the game runs, such as `add(ball, { Rigidbody: { mass: 2 }, SphereCollider: {} })`. */
  add(object: Object3D, components: Values): void {
    this.build([{ object, components }]);
  }

  /** @internal Bodies come first, so colliders find the one they belong to. */
  build(entries: readonly { object: Object3D; components: Values }[]): void {
    const each = (types: readonly string[], create: (object: Object3D, values: Values, type: string) => void) => {
      for (const { object, components } of entries) {
        for (const type of types) {
          const values = (components[type] ?? {}) as Values;
          if (!(type in components) || !isOn(values)) continue;
          try {
            create(object, values, type);
          } catch (error) {
            this.listener.report(`${type} on ${nameOf(object)}: ${error instanceof Error ? error.message : error}`, error);
          }
        }
      }
    };
    each([CHARACTER], (object, values) => this.addCharacter(object, values));
    each([RIGIDBODY], (object, values) => this.addBody(object, values));
    const solid = new Set(entries.filter(({ components }) => needsPhysics(components)).map(({ object }) => object));
    each(COLLIDERS, (object, values, type) => this.addCollider(object, values, type, solid));
    for (const { object, components } of entries) {
      const values = (components[RIGIDBODY] ?? {}) as Values;
      const raw = this.bodies.get(object)?.raw;
      if (raw && RIGIDBODY in components) this.setMass(raw, Math.max(number(values.mass, 1), 1e-3));
    }
  }

  /** The first collider on a line. Triggers are skipped, and so is `ignore` with everything below it. */
  raycast(origin: Vector3, direction: Vector3, maxDistance = 1000, options: { ignore?: Object3D; triggers?: boolean } = {}): RayHit | null {
    const along = direction.clone().normalize();
    if (along.lengthSq() === 0) return null;
    const accept = (collider: RapierCollider) => {
      const found = this.owned.get(collider.handle);
      return found !== undefined && (options.triggers === true || !found.sensor) && !(options.ignore && isBelow(found.object, options.ignore));
    };
    const hit = this.world.castRayAndGetNormal(new this.rapier.Ray(origin, along), maxDistance, true, undefined, undefined, undefined, undefined, accept);
    if (!hit) return null;
    const distance = hit.timeOfImpact;
    return {
      object: this.owned.get(hit.collider.handle)!.owner,
      point: along.clone().multiplyScalar(distance).add(origin),
      normal: new Vector3().copy(hit.normal),
      distance,
    };
  }

  /** @internal Lets rays and characters find what was just built. */
  settle(): void {
    this.world.timestep = 1e-6;
    this.world.step(this.events);
    this.world.timestep = FIXED_STEP;
    this.report();
  }

  /** @internal */
  step(): void {
    this.world.gravity = this.gravity;
    for (const { body } of this.bodies.values()) body.beforeStep();
    for (const item of this.followers) follow(item);
    this.world.step(this.events);
    for (const { body } of this.bodies.values()) body.afterStep();
    this.report();
  }

  /** @internal */
  draw(part: number): void {
    for (const { body } of this.bodies.values()) body.draw(part);
  }

  /** @internal */
  remove(objects: ReadonlySet<Object3D>): void {
    for (const [handle, { object }] of [...this.owned]) {
      if (!objects.has(object)) continue;
      this.owned.delete(handle);
      const raw = this.world.getCollider(handle);
      if (raw) this.world.removeCollider(raw, true);
    }
    for (let i = this.followers.length - 1; i >= 0; i--) if (objects.has(this.followers[i]!.object)) this.followers.splice(i, 1);
    for (const object of objects) {
      const body = this.bodies.get(object);
      if (body) this.world.removeRigidBody(body.raw);
      this.bodies.delete(object);
      const character = this.characters.get(object);
      if (character) {
        this.world.removeCharacterController(character.controller);
        this.world.removeRigidBody(character.raw);
      }
      this.characters.delete(object);
    }
    // The engine no longer knows whom to tell
    for (const [key, touch] of [...this.touches]) {
      if (!objects.has(touch.object) && !objects.has(touch.other)) continue;
      this.touches.delete(key);
      if (!objects.has(touch.object)) this.listener.contact(touch.kind, false, touch.object, touch.other);
    }
  }

  /** @internal */
  destroy(): void {
    this.owned.clear();
    this.touches.clear();
    this.bodies.clear();
    this.characters.clear();
    this.followers.length = 0;
    this.events.free();
    this.world.free();
  }

  // --- Building ----------------------------------------------------------------------

  private addBody(object: Object3D, values: Values): void {
    if (this.characters.has(object)) throw new Error('an object with a Character Controller is moved by its script; remove one of the two');
    const { RigidBodyDesc } = this.rapier;
    pose.read(object);
    const { x, y, z } = pose.position;
    const desc = (values.isKinematic === true ? RigidBodyDesc.kinematicPositionBased() : RigidBodyDesc.dynamic())
      .setTranslation(x, y, z)
      .setRotation(pose.rotation)
      .setGravityScale(values.useGravity === false ? 0 : 1)
      .setLinearDamping(number(values.drag, 0))
      .setAngularDamping(number(values.angularDrag, 0.05))
      .setCcdEnabled(values.continuous === true);
    if (values.freezeRotation === true) desc.lockRotations();
    const raw = this.world.createRigidBody(desc);
    this.bodies.set(object, { body: new Body(object, raw), raw });
    // Parents first: what is inside them is placed relative to them
    const sorted = [...this.bodies].sort(([a], [b]) => depthOf(a) - depthOf(b));
    this.bodies.clear();
    for (const [key, value] of sorted) this.bodies.set(key, value);
  }

  private addCharacter(object: Object3D, values: Values): void {
    pose.read(object);
    const across = Math.max(Math.abs(pose.scale.x), Math.abs(pose.scale.z));
    const radius = Math.max(number(values.radius, 0.5) * across - SKIN, 0.01);
    const height = Math.max(number(values.height, 2) * Math.abs(pose.scale.y) - 2 * SKIN, radius * 2);
    const body = this.world.createRigidBody(this.rapier.RigidBodyDesc.kinematicPositionBased());
    const center = vector(values.center).multiply(pose.scale);
    const raw = this.world.createCollider(this.rapier.ColliderDesc.capsule(Math.max(height / 2 - radius, 1e-3), radius)
      .setTranslation(center.x, center.y, center.z)
      .setActiveEvents(this.rapier.ActiveEvents.COLLISION_EVENTS), body);
    const item: Follower = {
      object,
      matrix: new Matrix4().multiplyScalar(0),
      put: ({ position, rotation }) => {
        body.setTranslation(position, true);
        body.setRotation(rotation, true);
        raw.setRotationWrtParent(rotation.clone().invert()); // always upright
        this.world.propagateModifiedBodyPositionsToColliders();
      },
    };
    follow(item);
    this.followers.push(item);
    this.owned.set(raw.handle, { object, owner: object, moves: true, sensor: false });

    const controller = this.world.createCharacterController(SKIN);
    const slope = number(values.slopeLimit, 45) * Math.PI / 180;
    const step = number(values.stepOffset, 0.3);
    controller.setUp(UP);
    controller.setMaxSlopeClimbAngle(slope);
    controller.setMinSlopeSlideAngle(slope);
    if (step > 0) controller.enableAutostep(step, radius * 0.5, false);
    const blocks = (collider: RapierCollider) => {
      const found = this.owned.get(collider.handle);
      return found !== undefined && !found.sensor && !isBelow(found.object, object);
    };
    this.characters.set(object, { character: new Character(object, { raw, item, controller, blocks, step, frame: () => this.frame }), raw: body, controller });
  }

  private addCollider(object: Object3D, values: Values, type: string, solid: ReadonlySet<Object3D>): void {
    let owner = object;
    for (let node: Object3D | null = object; node; node = node.parent) {
      if (!this.bodies.has(node) && !this.characters.has(node)) continue;
      owner = node;
      break;
    }
    const parent = (this.bodies.get(owner) ?? this.characters.get(owner))?.raw;
    const own = new Pose().read(object);
    const sensor = values.isTrigger === true;
    const desc = type === MESH_COLLIDER
      ? this.meshShape(object, own, solid, parent?.isDynamic() === true || values.convex === true || sensor)
      : this.simpleShape(type, values, own.scale);
    desc
      .setSensor(sensor)
      .setDensity(sensor ? 0 : 1)
      .setFriction(number(values.friction, 0.6))
      .setRestitution(number(values.bounciness, 0))
      .setRestitutionCombineRule(this.rapier.CoefficientCombineRule.Max)
      .setActiveEvents(this.rapier.ActiveEvents.COLLISION_EVENTS);
    // A zone also notices characters and moving platforms
    if (sensor) desc.setActiveCollisionTypes(this.rapier.ActiveCollisionTypes.ALL);

    const center = type === MESH_COLLIDER ? new Vector3() : vector(values.center);
    const at = center.clone().applyMatrix4(object.matrixWorld);
    let { rotation } = own;
    if (parent) {
      pose.read(owner);
      const back = pose.rotation.clone().invert();
      at.sub(pose.position).applyQuaternion(back);
      rotation = back.multiply(rotation);
    }
    desc.setTranslation(at.x, at.y, at.z).setRotation(rotation);
    const raw = this.world.createCollider(desc, parent);
    this.owned.set(raw.handle, { object, owner, moves: parent !== undefined, sensor });
    if (parent) return;
    this.followers.push({
      object,
      matrix: object.matrixWorld.clone(),
      put: (now, matrix) => {
        raw.setTranslation(center.clone().applyMatrix4(matrix));
        raw.setRotation(now.rotation);
      },
    });
  }

  private simpleShape(type: string, values: Values, scale: Vector3): ColliderDesc {
    const { ColliderDesc } = this.rapier;
    const [x, y, z] = scale.toArray().map(Math.abs) as [number, number, number];
    if (type === 'BoxCollider') {
      const size = Array.isArray(values.size) ? vector(values.size) : UNIT;
      const half = (length: number) => Math.max(Math.abs(length) / 2, 1e-3);
      return ColliderDesc.cuboid(half(size.x * x), half(size.y * y), half(size.z * z));
    }
    if (type === 'SphereCollider') return ColliderDesc.ball(Math.max(number(values.radius, 0.5) * Math.max(x, y, z), 1e-3));
    const radius = Math.max(number(values.radius, 0.5) * Math.max(x, z), 1e-3);
    return ColliderDesc.capsule(Math.max(number(values.height, 2) * y / 2 - radius, 1e-3), radius);
  }

  /** The surface of everything drawn in an object, or a shell around it. */
  private meshShape(object: Object3D, own: Pose, solid: ReadonlySet<Object3D>, convex: boolean): ColliderDesc {
    const { ColliderDesc } = this.rapier;
    const { vertices, indices } = surfaceOf(object, new Matrix4().compose(own.position, own.rotation, UNIT).invert(), solid);
    if (!indices.length) throw new Error('the object has no model or shape to collide with');
    if (!convex) return ColliderDesc.trimesh(vertices, indices);
    const bounds = new Box3().setFromArray(vertices);
    const size = bounds.getSize(new Vector3());
    // A shell needs a volume
    const hull = Math.min(size.x, size.y, size.z) > 1e-3 ? ColliderDesc.convexHull(vertices) : null;
    if (hull) return hull;
    throw new Error('a flat object cannot be convex, a trigger or part of a Rigidbody; use a Box Collider');
  }

  private setMass(raw: RigidBody, mass: number): void {
    const colliders = Array.from({ length: raw.numColliders() }, (_, i) => raw.collider(i)).filter((c) => !c.isSensor());
    const volume = colliders.reduce((sum, collider) => sum + collider.volume(), 0);
    if (volume > 0) for (const collider of colliders) collider.setDensity(mass / volume);
    else raw.setAdditionalMass(mass, true);
    raw.recomputeMassPropertiesFromColliders();
  }

  // --- Touching ------------------------------------------------------------------------

  private report(): void {
    const changes: [Owned, Owned, boolean][] = [];
    this.events.drainCollisionEvents((first, second, started) => {
      const a = this.owned.get(first);
      const b = this.owned.get(second);
      if (a && b && a.owner !== b.owner && (a.moves || b.moves)) changes.push([a, b, started]);
    });
    // Outside the loop: scripts may add and remove objects
    for (const [a, b, started] of changes) {
      const kind = a.sensor || b.sensor ? 'trigger' : 'collision';
      for (const [mine, theirs] of [[a, b], [b, a]] as const) {
        for (const object of new Set([mine.object, mine.owner])) this.touch(kind, started, object, theirs.owner);
      }
    }
  }

  /** Objects may touch with several colliders: only the first and the last one count. */
  private touch(kind: ContactKind, started: boolean, object: Object3D, other: Object3D): void {
    const key = `${kind} ${object.uuid} ${other.uuid}`;
    let touch = this.touches.get(key);
    if (started) {
      if (!touch) this.touches.set(key, touch = { kind, object, other, count: 0 });
      if (++touch.count === 1) this.listener.contact(kind, true, object, other);
    } else if (touch && --touch.count === 0) {
      this.touches.delete(key);
      this.listener.contact(kind, false, object, other);
    }
  }
}

function depthOf(object: Object3D): number {
  let depth = 0;
  for (let node = object.parent; node; node = node.parent) depth++;
  return depth;
}

function isBelow(object: Object3D, ancestor: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) if (node === ancestor) return true;
  return false;
}

/** Triangles of what is drawn in an object, except parts that collide by themselves. */
function surfaceOf(object: Object3D, toLocal: Matrix4, solid: ReadonlySet<Object3D>): { vertices: Float32Array; indices: Uint32Array } {
  const vertices: number[] = [];
  const indices: number[] = [];
  const matrix = new Matrix4();
  const point = new Vector3();
  const add = (geometry: BufferGeometry, world: Matrix4) => {
    const { position } = geometry.attributes;
    if (!position) return;
    const first = vertices.length / 3;
    const place = matrix.multiplyMatrices(toLocal, world);
    for (let i = 0; i < position.count; i++) vertices.push(...point.fromBufferAttribute(position, i).applyMatrix4(place).toArray());
    const count = geometry.index?.count ?? position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      for (let corner = i; corner < i + 3; corner++) indices.push(first + (geometry.index ? geometry.index.getX(corner) : corner));
    }
  };
  const visit = (node: Object3D) => {
    if (node !== object && (!node.visible || solid.has(node))) return;
    const mesh = node as Mesh & Partial<InstancedMesh>;
    if (mesh.isMesh) {
      if (mesh.isInstancedMesh) {
        const instance = new Matrix4();
        for (let i = 0; i < mesh.count!; i++) {
          mesh.getMatrixAt!(i, instance);
          add(mesh.geometry, instance.premultiply(mesh.matrixWorld));
        }
      } else add(mesh.geometry, mesh.matrixWorld);
    }
    node.children.forEach(visit);
  };
  object.updateWorldMatrix(true, true);
  visit(object);
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
