import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry } from 'three';
import type { ObjectSchema } from '../../domain/schema';
import { readField } from '../../domain/schema';
import type { Json } from '../../domain/json';

const NEUTRAL = '#2b2b2b';

/** Backdrop drawn from the scene's `sky` setting when the project has one. */
export class Sky extends Mesh<SphereGeometry, ShaderMaterial> {
  constructor() {
    super(new SphereGeometry(1, 32, 16), new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: { zenith: { value: new Color() }, middle: { value: new Color() }, horizon: { value: new Color() } },
      vertexShader: `
        varying vec3 vDirection;
        void main() {
          vDirection = position;
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
          gl_Position.z = 0.0; // never cut off by the near plane
        }`,
      fragmentShader: `
        uniform vec3 zenith; uniform vec3 middle; uniform vec3 horizon;
        varying vec3 vDirection;
        void main() {
          float h = max(normalize(vDirection).y, 0.0);
          vec3 color = mix(horizon, middle, smoothstep(0.0, 0.3, h));
          gl_FragColor = vec4(mix(color, zenith, smoothstep(0.3, 1.0, h)), 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    this.frustumCulled = false;
    this.renderOrder = -1000;
    this.userData.helper = true;
    this.raycast = () => {};
    this.apply(undefined, undefined);
  }

  apply(schema: ObjectSchema | undefined, data: Json | undefined): void {
    const gradient = schema && ['zenith', 'midSky', 'horizon'].every((key) => key in schema.fields)
      && !('mode' in schema.fields && readField(schema, data, 'mode') === 'solid');
    const color = (key: string) => (gradient ? String(readField(schema, data, key)) : NEUTRAL);
    this.material.uniforms.zenith!.value.set(color('zenith'));
    this.material.uniforms.middle!.value.set(color('midSky'));
    this.material.uniforms.horizon!.value.set(color('horizon'));
  }
}
