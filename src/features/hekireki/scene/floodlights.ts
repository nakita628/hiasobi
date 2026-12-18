import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  Quaternion,
  ShaderMaterial,
  SpotLight,
  Vector3,
  Vector4,
} from "three";
import type { Floodlight } from "./emblem";
import { NOISE } from "./glsl";
import type { SharedUniforms } from "./materials";

/** The floodlights' light: a neutral white, barely warm (linear). */
export const FLOOD_COLOUR = new Color(1, 0.95, 0.88);

/** How bright the floodlights are (candela). */
const INTENSITY = 28;

const BEAM_VERTEX = /* glsl */ `
uniform float uReach;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vAlong;
void main() {
  vAlong = position.y / uReach;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/**
 * The beam, seen in the rain and the wet air: brightest along its middle, where the eye
 * looks through the most of it, and looking back along it towards the lamp, as drops
 * throw light mostly onwards. From the side it shows less, and from behind the lamp,
 * looking the way it shines, hardly at all. It spreads and fades as it goes, until it lands.
 */
const BEAM_FRAGMENT = /* glsl */ `
uniform vec3 uColour;
uniform float uStrength;
uniform float uTime;
uniform vec3 uAxis;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vAlong;
${NOISE}
void main() {
  vec3 v = normalize(vWorld - cameraPosition);
  float through = smoothstep(0.0, 0.7, abs(dot(normalize(vNormalW), v)));
  float spread = 1.0 / (1.0 + vAlong * vAlong * 5.0);
  float ends = smoothstep(0.0, 0.06, vAlong) * (1.0 - smoothstep(0.7, 1.0, vAlong));
  // the rain falling through it, in long streaks
  float rain = 0.7 + 0.6 * snoise(vec3(vWorld.x * 11.0, vWorld.y * 0.5 + uTime * 7.0, vWorld.z * 11.0));
  float back = dot(-v, uAxis);
  float scatter = 0.1 + 0.55 * (1.0 - abs(back)) + 2.5 * pow(max(back, 0.0), 3.0);
  float light = uStrength * through * spread * ends * rain * scatter;
  gl_FragColor = vec4(uColour * light, 1.0);
}
`;

/**
 * The floodlights in the ground in front of the emblem: a light for each, which also
 * casts the emblem's shadow, and its beam. `beams` are what the rain needs to know of
 * them: where each is and how far it reaches (xyz, w), and which way it points and the
 * cosine of its half-angle (xyz, w).
 */
export function createFloodlights(floods: Floodlight[], shared: SharedUniforms) {
  const group = new Group();
  const lights: SpotLight[] = [];
  const at: Vector4[] = [];
  const along: Vector4[] = [];
  for (const flood of floods) {
    const direction = flood.aim.clone().sub(flood.at).normalize();
    const light = new SpotLight(FLOOD_COLOUR, INTENSITY, 0, flood.angle, 0.55, 2);
    light.position.copy(flood.at);
    light.target.position.copy(flood.aim);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.camera.near = 0.2;
    light.shadow.camera.far = flood.reach + 6;
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.02;
    group.add(light, light.target);
    lights.push(light);

    const reach = flood.reach * 1.15;
    const geometry = new CylinderGeometry(
      reach * Math.tan(flood.angle) * 0.92,
      0.07,
      reach,
      40,
      12,
      true,
    ).translate(0, reach / 2, 0);
    const material = new ShaderMaterial({
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      uniforms: {
        uTime: shared.uTime,
        uReach: { value: reach },
        uColour: { value: FLOOD_COLOUR },
        uStrength: { value: 0.07 },
        uAxis: { value: direction },
      },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const beam = new Mesh(geometry, material);
    beam.position.copy(flood.at);
    beam.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction));
    beam.renderOrder = 3;
    group.add(beam);

    at.push(new Vector4(flood.at.x, flood.at.y, flood.at.z, reach));
    along.push(new Vector4(direction.x, direction.y, direction.z, Math.cos(flood.angle)));
  }
  return { group, lights, beams: { at, along } };
}
