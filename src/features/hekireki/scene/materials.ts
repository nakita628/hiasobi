import {
  Color,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector3,
  type IUniform,
  type Vector4,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { BUMP, NOISE } from "./glsl";
import { MIRROR_HEAD, type MirrorUniforms } from "./mirror";

/** Uniforms every animated material shares, so one update per frame drives them all. */
export type SharedUniforms = {
  uTime: IUniform<number>;
  /**
   * How charged the pyramid is: 1 the moment lightning going up from it reaches the
   * cloud, draining away to nothing.
   */
  uCharge: IUniform<number>;
  /** Brightness of the lightning lighting the scene right now; 0 between flashes. */
  uFlash: IUniform<number>;
};

export const createSharedUniforms = (): SharedUniforms => ({
  uTime: { value: 0 },
  uCharge: { value: 0 },
  uFlash: { value: 0 },
});

type Patch = {
  uniforms?: Record<string, IUniform>;
  /** Declarations for both stages (after #include <common>). */
  common?: string;
  vertexHead?: string;
  /** After #include <begin_vertex>: `transformed` is the object-space position. */
  vertex?: string;
  fragmentHead?: string;
  /** After #include <color_fragment>: may change `diffuseColor`. */
  color?: string;
  /** After #include <roughnessmap_fragment>: may change `roughnessFactor`. */
  roughness?: string;
  /** After #include <normal_fragment_maps>: may change `normal`. */
  normal?: string;
  /** After #include <emissivemap_fragment>: may change `totalEmissiveRadiance`. */
  emissive?: string;
  /** After #include <clearcoat_normal_fragment_maps>: may change `clearcoatNormal`. */
  clearcoatNormal?: string;
};

/**
 * Wrapped around the direct lights (the floodlights and the lightning's flash):
 *
 * - A light here is no point. A floodlight's lens is a hand across, so on glossy paint,
 *   glass and wet stone its glint spreads over a patch rather than a pinprick of a
 *   thousand times the brightness. While the direct lights are summed, no surface is
 *   glossier than that allows. The sky's reflections, summed after, stay sharp.
 * - Past a point, a glint is only a glint: one held below `HK_GLINT` keeps its colour
 *   and blooms a little, where one far over would bloom into a light of its own.
 */
const SIZED_LIGHTS = {
  head: /* glsl */ `
    #define HK_LIGHT_ROUGHNESS 0.19
    #define HK_GLINT 4.5
    float hkGlintCap(vec3 glint) {
      float peak = max(max(glint.r, glint.g), glint.b);
      return peak > HK_GLINT ? HK_GLINT / peak : 1.0;
    }
  `,
  before: /* glsl */ `
    float hkRoughness = material.roughness;
    material.roughness = max(material.roughness, HK_LIGHT_ROUGHNESS);
    #ifdef USE_CLEARCOAT
      float hkClearcoatRoughness = material.clearcoatRoughness;
      material.clearcoatRoughness = max(material.clearcoatRoughness, HK_LIGHT_ROUGHNESS);
    #endif
  `,
  after: /* glsl */ `
    material.roughness = hkRoughness;
    reflectedLight.directSpecular *= hkGlintCap(reflectedLight.directSpecular);
    #ifdef USE_CLEARCOAT
      material.clearcoatRoughness = hkClearcoatRoughness;
      clearcoatSpecularDirect *= hkGlintCap(clearcoatSpecularDirect);
    #endif
  `,
};

/** Splices GLSL into a built-in material at the points named in `Patch`. */
export function patchMaterial<T extends MeshPhysicalMaterial>(
  material: T,
  key: string,
  patch: Patch,
): T {
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, patch.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>\nvarying vec3 vHkObj;\nvarying vec3 vHkWorld;\n${patch.common ?? ""}\n${patch.vertexHead ?? ""}`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vHkObj = transformed;
        #ifdef USE_INSTANCING
          vHkWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vHkWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif
        ${patch.vertex ?? ""}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\nvarying vec3 vHkObj;\nvarying vec3 vHkWorld;\n${NOISE}\n${BUMP}\n${SIZED_LIGHTS.head}\n${patch.common ?? ""}\n${patch.fragmentHead ?? ""}`,
      )
      .replace("#include <color_fragment>", `#include <color_fragment>\n${patch.color ?? ""}`)
      .replace(
        "#include <lights_fragment_begin>",
        `${SIZED_LIGHTS.before}\n#include <lights_fragment_begin>\n${SIZED_LIGHTS.after}`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n${patch.roughness ?? ""}`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>\n${patch.normal ?? ""}`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>\n${patch.emissive ?? ""}`,
      )
      .replace(
        "#include <clearcoat_normal_fragment_maps>",
        `#include <clearcoat_normal_fragment_maps>\n${patch.clearcoatNormal ?? ""}`,
      );
  };
  material.customProgramCacheKey = () => key;
  return material;
}

const SHARED_HEAD = "uniform float uTime; uniform float uCharge; uniform float uFlash;";

/**
 * The light of the pyramid's own lightning: St Elmo's fire at its top, and lightning
 * going up from it. Where each glows from, and its colour times how bright it is now.
 */
export type LampUniforms = {
  uLampAt: IUniform<Vector3[]>;
  uLampColour: IUniform<Color[]>;
};

export const createLampUniforms = (count: number): LampUniforms => ({
  uLampAt: { value: Array.from({ length: count }, () => new Vector3()) },
  uLampColour: { value: Array.from({ length: count }, () => new Color()) },
});

/**
 * `hkLamps(n)`: the light those throw on a surface here with world normal `n`, to
 * multiply by its colour. Both glow over a stretch of air rather than from a point:
 * their light falls off gently close up, and leaves no sparkle in wet surfaces.
 */
const LAMPS_HEAD = (count: number) => /* glsl */ `
  uniform vec3 uLampAt[${count}];
  uniform vec3 uLampColour[${count}];
  vec3 hkLamps(vec3 n) {
    vec3 light = vec3(0.0);
    for (int i = 0; i < ${count}; i++) {
      vec3 to = uLampAt[i] - vHkWorld;
      float d2 = dot(to, to);
      light += uLampColour[i] * max(dot(n, to * inversesqrt(d2)), 0.0) / (d2 + 0.6);
    }
    return light;
  }
`;

/** The world normal, from the view-space `normal`, in fragment patches. */
const WORLD_NORMAL = "normalize((vec4(normal, 0.0) * viewMatrix).xyz)";

/** Rain on a glossy surface, for `clearcoatNormal` patches: runs of water down it, and beads where it gathers. */
const RAIN_FILM = /* glsl */ `
  float hkRun = snoise(vec3(vHkObj.x * 22.0, vHkObj.y * 2.5 + uTime * 0.8, vHkObj.z * 22.0));
  vec3 hkBead = cellular(vHkObj * 60.0);
  float hkDrop = smoothstep(0.25, 0.0, hkBead.x) * step(0.55, fract(hkBead.z * 3.7));
  clearcoatNormal = hk_bump(-vViewPosition, clearcoatNormal, 0.00015 * hkRun + 0.00025 * hkDrop);
`;

/**
 * The pyramid: steel plate painted the icon's yellow and left out in the weather. The
 * plates are not quite flat; the paint has dulled in thin runs where rain comes off it,
 * gathered a little grime low down and chipped here and there along the edges, where
 * knocks land, down to the dark primer; and over it all lies a film of rain. `planes`
 * are its faces (outward normal, offset: n · p = w on a face), in its own space.
 */
export function paintedSteel(shared: SharedUniforms, planes: Vector4[], lamps: LampUniforms) {
  const material = new MeshPhysicalMaterial({
    // the icon's sulphur yellow, a shade darker for being wet
    color: new Color(0.78, 0.66, 0.008),
    roughness: 0.42,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    specularIntensity: 0.5,
  });
  return patchMaterial(material, "hk-paint", {
    uniforms: { ...shared, ...lamps, uPlanes: { value: planes } },
    fragmentHead: `${SHARED_HEAD} ${LAMPS_HEAD(lamps.uLampAt.value.length)}
      uniform vec4 uPlanes[${planes.length}];
      float hkChipped;
      // how far in from an edge a point is: its distance from the second nearest face
      float hkFromEdge(vec3 p) {
        float a = 1e3;
        float b = 1e3;
        for (int i = 0; i < ${planes.length}; i++) {
          float d = uPlanes[i].w - dot(uPlanes[i].xyz, p);
          if (d < a) { b = a; a = d; } else if (d < b) { b = d; }
        }
        return b;
      }`,
    color: /* glsl */ `
      // chips along the edges, down to the dark primer, a few gone to rust; the corners,
      // ground round, hold their paint
      float hkLow = smoothstep(1.1, 0.5, vHkObj.y);
      float hkNear = 1.0 - smoothstep(0.006, 0.022, hkFromEdge(vHkObj));
      float hkN = snoise(vHkObj * 40.0) * 0.65 + snoise(vHkObj * 130.0) * 0.35;
      // some stretches of edge have taken more knocks than others, the low ones most
      float hkKnocks = 0.12 * snoise(vHkObj * 2.5) + 0.05 * hkLow;
      hkChipped = smoothstep(0.7, 0.74, hkN * 0.5 + 0.5 + hkKnocks) * hkNear;
      float hkRunOff = smoothstep(0.25, 0.75, snoise(vec3(vHkObj.x * 26.0, vHkObj.y * 1.1, vHkObj.z * 26.0)));
      diffuseColor.rgb *= (0.93 + 0.07 * snoise(vHkObj * 1.7)) * (1.0 - 0.07 * hkRunOff) * (1.0 - 0.1 * hkLow);
      vec3 hkPrimer = mix(vec3(0.035, 0.034, 0.033), vec3(0.11, 0.045, 0.015),
        smoothstep(0.3, 0.7, snoise(vHkObj * 9.0)));
      diffuseColor.rgb = mix(diffuseColor.rgb, hkPrimer, hkChipped);
    `,
    roughness: /* glsl */ `
      roughnessFactor = mix(roughnessFactor + 0.08 * fbm3(vHkObj * 5.0) + 0.06 * hkRunOff, 0.8, hkChipped);
    `,
    normal: /* glsl */ `
      // the plates bow a little, and the paint has an orange-peel ripple
      normal = hk_bump(-vViewPosition, normal,
        0.0012 * snoise(vHkObj * 1.6) + 0.00002 * snoise(vHkObj * 160.0) - 0.0003 * hkChipped);
    `,
    clearcoatNormal: RAIN_FILM,
    emissive: /* glsl */ `
      // the blue of St Elmo's fire at its top, and of the lightning going up from it
      totalEmissiveRadiance += diffuseColor.rgb * hkLamps(${WORLD_NORMAL});
    `,
  });
}

/** The panel in the pyramid's dark triangle: black granite, honed, with rain beaded on it. */
export function blackStone(shared: SharedUniforms) {
  const material = new MeshPhysicalMaterial({
    color: new Color(0.007, 0.007, 0.008),
    roughness: 0.32,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
  });
  // it mirrors the sky less than the paint does: seen at a slant, a face of it still
  // looks black, not grey with the sky
  material.userData.envBase = 0.35;
  return patchMaterial(material, "hk-black-stone", {
    uniforms: { ...shared },
    fragmentHead: SHARED_HEAD,
    color: /* glsl */ `
      // the crystals in the stone: a fine speckle, a few of them pale
      vec3 hkGrain = cellular(vHkObj * 240.0);
      diffuseColor.rgb *= 0.6 + 2.4 * step(0.88, fract(hkGrain.z * 3.1));
    `,
    clearcoatNormal: RAIN_FILM,
  });
}

/** Galvanised steel, for the floodlights' spikes. */
export function galvanised() {
  const material = new MeshPhysicalMaterial({
    color: new Color(0.42, 0.43, 0.45),
    roughness: 0.5,
    metalness: 1,
  });
  return patchMaterial(material, "hk-galvanised", {
    color: /* glsl */ `
      // the zinc's spangle
      diffuseColor.rgb *= 0.75 + 0.25 * cellular(vHkObj * 45.0).x;
    `,
    roughness: /* glsl */ `
      roughnessFactor = clamp(roughnessFactor + 0.2 * snoise(vHkObj * 30.0), 0.25, 0.75);
    `,
  });
}

/**
 * The footing: cast concrete, dark with rain. The stones in the mix show as a speckle and
 * the pour left darker clouds in it; on top, a film of rain water lies over it all, a
 * little deeper in places, and mirrors the monument like the ground around it.
 */
export function concrete(shared: SharedUniforms, lamps: LampUniforms, mirror: MirrorUniforms) {
  const material = new MeshPhysicalMaterial({
    color: new Color(0.16, 0.155, 0.15),
    roughness: 0.62,
    metalness: 0,
  });
  return patchMaterial(material, "hk-concrete", {
    uniforms: { ...shared, ...lamps, ...mirror },
    fragmentHead: `${SHARED_HEAD} float hkWet; ${LAMPS_HEAD(lamps.uLampAt.value.length)} ${MIRROR_HEAD}`,
    color: /* glsl */ `
      float hkGrain = snoise(vHkWorld * 70.0) * 0.5 + 0.5;
      float hkPour = fbm3(vHkWorld * 1.4);
      vec3 hkUp = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz);
      float hkTop = smoothstep(0.8, 0.97, hkUp.y);
      // the sides get the rain running down them, darker in streaks
      float hkRun = fbm3(vec3(vHkWorld.x * 9.0, vHkWorld.y * 0.8, vHkWorld.z * 9.0));
      hkWet = hkTop * (0.7 + 0.3 * smoothstep(-0.25, 0.45, fbm3(vec3(vHkWorld.xz * 0.8, 2.0)) + 0.08 * hkPour));
      vec3 hkStone = diffuseColor.rgb * (0.78 + 0.3 * hkGrain) * (0.8 + 0.4 * hkPour);
      hkStone *= 1.0 - 0.3 * smoothstep(0.0, 0.5, hkRun) * (1.0 - hkTop);
      diffuseColor.rgb = hkStone * mix(0.55, 0.35, hkWet);
    `,
    roughness: /* glsl */ `
      // glossy wherever the film lies, glassier where it is deeper
      roughnessFactor = mix(roughnessFactor + 0.12 * (hkGrain - 0.5), 0.07, hkWet);
    `,
    normal: /* glsl */ `
      // the open texture of the surface, and the pits where air was caught in the pour
      vec3 hkPit = cellular(vHkWorld * 30.0);
      float hkHole = smoothstep(0.12, 0.0, hkPit.x) * step(0.85, fract(hkPit.z * 5.3));
      normal = hk_bump(-vViewPosition, normal,
        (0.00025 * snoise(vHkWorld * 40.0) - 0.0012 * hkHole) * (1.0 - hkWet));
    `,
    emissive: /* glsl */ `
      totalEmissiveRadiance += diffuseColor.rgb * hkLamps(${WORLD_NORMAL}) * 1.6;
      totalEmissiveRadiance += hkMirror(vHkWorld, normal, roughnessFactor);
    `,
  });
}

/** The floodlights' housings: cast aluminium, powder-coated black, wet. */
export function lampHousing() {
  return new MeshPhysicalMaterial({
    color: new Color(0.018, 0.019, 0.02),
    roughness: 0.4,
    metalness: 0.2,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  });
}

/** The glass a floodlight shines through. */
export function lens() {
  return new MeshStandardMaterial({
    color: 0x000000,
    emissive: new Color(1, 0.95, 0.88),
    emissiveIntensity: 14,
  });
}
