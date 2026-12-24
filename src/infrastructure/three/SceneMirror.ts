import { LIGHT, Lighting, MATERIAL, Painter, SHAPE, createShape, updateShape, type LoadTexture, type Painting } from 'creeper';
import { Box3, Group, InstancedMesh, MathUtils, Matrix4, Mesh, type Object3D } from 'three';
import type { Json } from '../../domain/json';
import type { Project } from '../../domain/project';
import { childrenOf, type Entity, type EntityId, type SceneDocument } from '../../domain/scene';
import type { Transform } from '../../domain/transform';
import { hasSize } from '../../domain/schema';
import { createGizmo, isHelper } from './gizmos';

export function writeTransform(object: Object3D, { position, rotation, scale }: Transform): void {
  object.position.fromArray(position as [number, number, number]);
  object.rotation.set(...(rotation.map(MathUtils.degToRad) as [number, number, number]), 'XYZ');
  object.scale.fromArray(scale as [number, number, number]);
}

export function readTransform(object: Object3D): Transform {
  const { x, y, z } = object.rotation;
  return {
    position: object.position.toArray(),
    rotation: [MathUtils.radToDeg(x), MathUtils.radToDeg(y), MathUtils.radToDeg(z)],
    scale: object.scale.toArray(),
  };
}

/** Same naming rule the game uses for paths. */
const nodeName = (object: Object3D) => object.name || object.type;

export function findNode(from: Object3D, path: readonly string[]): Object3D | null {
  let node: Object3D | undefined = from;
  for (const name of path) node = node?.children.find((child) => !isHelper(child) && nodeName(child) === name);
  return node ?? null;
}

/** What shows a component. */
interface Decoration {
  data: Json;
  object: Object3D | null;
}

interface MirrorNode {
  entity: Entity;
  object: Object3D;
  /** For overrides: how the node looked before the scene changed it. */
  rest: { transform: Transform; visible: boolean } | null;
  decorations: Map<string, Decoration>;
}

export interface MirrorSources {
  loadModel(assetUrl: string): Promise<Object3D>;
  loadPreview(project: Project, componentType: string): Promise<Object3D>;
  loadTexture: LoadTexture;
  onChange(): void;
  onError(message: string): void;
}

/** Keeps three.js objects in step with the scene document. The document is never read back from them. */
export class SceneMirror {
  readonly root = new Group();
  loading = 0;
  private scene: SceneDocument | null = null;
  private project: Project | null = null;
  private readonly nodes = new Map<EntityId, MirrorNode>();
  readonly lighting = new Lighting();
  private readonly painter: Painter;
  private selected: ReadonlySet<EntityId> = new Set();
  private readonly reported = new Set<string>();

  constructor(private readonly sources: MirrorSources) {
    this.painter = new Painter({
      loadTexture: sources.loadTexture,
      onChange: () => sources.onChange(),
      onError: (message, error) => this.reportOnce(`${message}: ${error instanceof Error ? error.message : 'the file cannot be read'}`),
    });
  }

  sync(project: Project | null, scene: SceneDocument | null): void {
    if (scene === this.scene && project === this.project) return;
    this.project = project;
    this.scene = scene;
    this.painter.restore(); // the shapes change their own materials
    for (const id of [...this.nodes.keys()]) if (!scene?.entities.has(id)) this.release(id);
    if (scene) for (const entity of childrenOf(scene, null)) this.visit(entity, this.root, false);
    this.dress();
    this.root.updateMatrixWorld(true);
    this.sources.onChange();
  }

  /** Lights and materials reach over several objects, so they come after all of them. */
  private dress(): void {
    const lights: { object: Object3D; data: Json }[] = [];
    const paintings: Painting[] = [];
    const visit = ({ id, kind, components }: Entity) => {
      const object = this.nodes.get(id)?.object;
      if (!object) return;
      if (LIGHT in components) lights.push({ object, data: components[LIGHT]! });
      if (MATERIAL in components) paintings.push({ object, data: components[MATERIAL]!, fromFile: kind !== 'group' });
      for (const child of childrenOf(this.scene!, id)) visit(child);
    };
    if (this.scene) for (const entity of childrenOf(this.scene, null)) visit(entity);
    this.lighting.sync(lights);
    void this.painter.sync(paintings, (node) => {
      const owner = this.nodes.get(node.userData.entityId as EntityId);
      return owner?.object === node && owner.entity.kind !== 'override';
    });
  }

  /** Put objects back to what the document says, e.g. after a cancelled drag. */
  refresh(ids: Iterable<EntityId>): void {
    for (const id of ids) {
      const node = this.nodes.get(id);
      if (node) writeTransform(node.object, node.entity.transform);
    }
    this.root.updateMatrixWorld(true);
    this.sources.onChange();
  }

  /** Outlines of colliders around something visible show only while it is selected; the others are all there is to see. */
  select(ids: readonly EntityId[]): void {
    const before = this.selected;
    this.selected = new Set(ids);
    for (const id of new Set([...before, ...ids])) {
      const node = this.nodes.get(id);
      if (node) this.showOutlines(node);
    }
  }

  private showOutlines({ entity, decorations }: MirrorNode): void {
    const shown = this.selected.has(entity.id) || (entity.kind === 'group' && !(SHAPE in entity.components));
    for (const [type, { object }] of decorations) {
      const schema = this.project?.components[type];
      if (!object || !schema) continue;
      if (hasSize(schema)) object.visible = shown;
      if (schema.gizmo === 'light') object.traverse((part) => { if (part.userData.selectedOnly) part.visible = this.selected.has(entity.id); });
    }
  }

  objectOf(id: EntityId): Object3D | null {
    return this.nodes.get(id)?.object ?? null;
  }

  /** Closest entity that owns a three.js object. */
  entityOf(object: Object3D): Entity | null {
    for (let node: Object3D | null = object; node; node = node.parent) {
      const id = node.userData.entityId as EntityId | undefined;
      const owner = id !== undefined ? this.nodes.get(id) : undefined;
      if (owner?.object === node) return owner.entity;
    }
    return null;
  }

  /** Bounds of what is visible, in world space or relative to another space. */
  boundsOf(id: EntityId, toSpace?: Matrix4): Box3 {
    const bounds = new Box3();
    const part = new Box3();
    this.objectOf(id)?.traverseVisible((node) => {
      if (!(node instanceof Mesh) || isHelper(node)) return;
      const source = node instanceof InstancedMesh ? node : node.geometry;
      if (!source.boundingBox) source.computeBoundingBox();
      if (!source.boundingBox || source.boundingBox.isEmpty()) return;
      part.copy(source.boundingBox).applyMatrix4(node.matrixWorld);
      if (toSpace) part.applyMatrix4(toSpace);
      bounds.union(part);
    });
    return bounds;
  }

  private visit(entity: Entity, parent: Object3D, force: boolean): void {
    let node = this.nodes.get(entity.id);
    const changed = force || node?.entity !== entity;
    if (!node) {
      node = { entity, object: new Group(), rest: null, decorations: new Map() };
      this.nodes.set(entity.id, node);
      if (entity.kind === 'model') void this.loadModel(entity, node);
    }
    node.entity = entity;

    if (entity.kind === 'override') this.bindOverride(node, parent);
    else {
      const container = findNode(parent, entity.attachPath) ?? parent;
      if (node.object.parent !== container) container.add(node.object);
      node.object.name = entity.name;
    }
    node.object.userData.entityId = entity.id;
    if (changed) {
      writeTransform(node.object, entity.transform);
      node.object.visible = entity.visible;
      this.decorate(node);
    }
    for (const child of childrenOf(this.scene!, entity.id)) this.visit(child, node.object, force);
  }

  /** Overrides use the node inside the loaded model; until it exists an empty stand-in takes the changes. */
  private bindOverride(node: MirrorNode, parent: Object3D): void {
    const target = findNode(parent, [...node.entity.attachPath, node.entity.name]);
    if (!target || target === node.object) {
      if (!node.object.parent) parent.add(node.object);
      return;
    }
    node.object.removeFromParent();
    node.object = target;
    node.rest = { transform: readTransform(target), visible: target.visible };
    node.decorations.clear();
    writeTransform(target, node.entity.transform);
    target.visible = node.entity.visible;
    this.decorate(node);
  }

  private async loadModel(entity: Entity, node: MirrorNode): Promise<void> {
    this.loading++;
    try {
      const model = await this.sources.loadModel(entity.assetUrl!);
      if (this.nodes.get(entity.id) !== node) return;
      node.object.add(...model.children);
      const parent = node.object.parent;
      if (parent) for (const child of childrenOf(this.scene!, entity.id)) this.visit(child, node.object, true);
      this.dress();
      this.root.updateMatrixWorld(true);
    } catch (error) {
      this.reportOnce(`Could not show ${entity.assetUrl}: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.loading--;
      this.sources.onChange();
    }
  }

  private decorate(node: MirrorNode): void {
    const { components } = node.entity;
    for (const [type, decoration] of node.decorations) {
      if (components[type] === decoration.data) continue;
      // A preview does not depend on the data, so it stays until the component goes away
      if (this.project?.previews[type] && type in components) continue;
      if (type === SHAPE && type in components) {
        decoration.data = components[type]!;
        updateShape(decoration.object as ReturnType<typeof createShape>, decoration.data);
        continue;
      }
      decoration.object?.removeFromParent();
      node.decorations.delete(type);
    }
    for (const [type, data] of Object.entries(components)) {
      if (node.decorations.has(type)) continue;
      const schema = this.project?.components[type];
      const object = type === SHAPE ? createShape(data) : schema ? createGizmo(schema, data) : null;
      const decoration: Decoration = { data, object };
      node.decorations.set(type, decoration);
      if (object) node.object.add(object);
      if (this.project?.previews[type]) void this.loadPreview(this.project, type, node, decoration);
    }
    this.showOutlines(node);
  }

  private async loadPreview(
    project: Project, type: string, node: MirrorNode, decoration: { object: Object3D | null },
  ): Promise<void> {
    this.loading++;
    try {
      const preview = await this.sources.loadPreview(project, type);
      if (node.decorations.get(type) !== decoration) return;
      decoration.object = preview;
      node.object.add(preview);
      this.dress();
      this.root.updateMatrixWorld(true);
    } catch (error) {
      this.reportOnce(`Could not preview ${type}: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.loading--;
      this.sources.onChange();
    }
  }

  private release(id: EntityId): void {
    const node = this.nodes.get(id);
    if (!node) return;
    this.nodes.delete(id);
    for (const { object } of node.decorations.values()) object?.removeFromParent();
    if (node.rest) {
      writeTransform(node.object, node.rest.transform);
      node.object.visible = node.rest.visible;
      delete node.object.userData.entityId;
    } else {
      node.object.removeFromParent();
    }
  }

  private reportOnce(message: string): void {
    if (this.reported.has(message)) return;
    this.reported.add(message);
    this.sources.onError(message);
  }
}
