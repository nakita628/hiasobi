import {
  Color,
  MeshPhysicalMaterial,
  type IUniform,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { BUMP, NOISE } from "./glsl";

/** Uniforms every animated material shares, so one update per frame drives them all. */
export type SharedUniforms = {
  uTime: IUniform<number>;
  /** Overall brightness of the fire, around 1, flickering. */
  uFlicker: IUniform<number>;
};

export const createSharedUniforms = (): SharedUniforms => ({
  uTime: { value: 0 },
  uFlicker: { value: 1 },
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
        `#include <common>\nvarying vec3 vTkObj;\nvarying vec3 vTkWorld;\n${patch.common ?? ""}\n${patch.vertexHead ?? ""}`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vTkObj = transformed;
        #ifdef USE_INSTANCING
          vTkWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vTkWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif
        ${patch.vertex ?? ""}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\nvarying vec3 vTkObj;\nvarying vec3 vTkWorld;\n${NOISE}\n${BUMP}\n${patch.common ?? ""}\n${patch.fragmentHead ?? ""}`,
      )
      .replace("#include <color_fragment>", `#include <color_fragment>\n${patch.color ?? ""}`)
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
      );
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/** Black lacquer for the outline of the logo: deep, glossy, a little uneven. */
export function lacquer() {
  const material = new MeshPhysicalMaterial({
    color: new Color(0.006, 0.0055, 0.005),
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    specularIntensity: 1,
  });
  return patchMaterial(material, "tk-lacquer", {
    roughness: /* glsl */ `
      float tkSmudge = fbm3(vTkObj * 3.0);
      roughnessFactor = clamp(roughnessFactor + 0.12 * tkSmudge, 0.08, 0.5);
    `,
    normal: /* glsl */ `
      // the orange-peel ripple of a brushed lacquer
      normal = tk_bump(-vViewPosition, normal, 0.00002 * snoise(vTkObj * 90.0) + 0.00025 * snoise(vTkObj * 7.0));
    `,
  });
}

export type GlassTone = {
  /** Body colour, linear, seen where the glass is lit from outside. */
  body: Color;
  /** Glow from cold to hot, linear, before `strength`. */
  cold: Color;
  warm: Color;
  hot: Color;
  strength: number;
};

/** The colours of the logo, as glass with fire moving inside it. */
export const GLASS_TONES = {
  orange: {
    body: new Color(0.2, 0.022, 0.002),
    cold: new Color(0.5, 0.03, 0.002),
    warm: new Color(1.0, 0.1, 0.006),
    hot: new Color(1.0, 0.36, 0.06),
    strength: 1.05,
  },
  red: {
    body: new Color(0.12, 0.001, 0.001),
    cold: new Color(0.22, 0.002, 0.001),
    warm: new Color(0.62, 0.008, 0.004),
    hot: new Color(1.0, 0.07, 0.02),
    strength: 0.95,
  },
  maroon: {
    body: new Color(0.03, 0.005, 0.007),
    cold: new Color(0.035, 0.005, 0.007),
    warm: new Color(0.11, 0.017, 0.022),
    hot: new Color(0.32, 0.05, 0.035),
    strength: 1.0,
  },
} satisfies Record<string, GlassTone>;

/** Glass in a colour of the logo, with slow flames drifting up inside it. */
export function fireGlass(name: keyof typeof GLASS_TONES, shared: SharedUniforms) {
  const tone = GLASS_TONES[name];
  const material = new MeshPhysicalMaterial({
    color: tone.body,
    roughness: 0.18,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.07,
    specularIntensity: 1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  return patchMaterial(material, `tk-glass-${name}`, {
    uniforms: {
      ...shared,
      uCold: { value: tone.cold },
      uWarm: { value: tone.warm },
      uHot: { value: tone.hot },
      uStrength: { value: tone.strength },
    },
    common: "varying float vTkThick;",
    vertexHead: "attribute float thickness;",
    vertex: "vTkThick = thickness;",
    fragmentHead:
      "uniform float uTime; uniform float uFlicker; uniform vec3 uCold; uniform vec3 uWarm; uniform vec3 uHot; uniform float uStrength;",
    normal: /* glsl */ `
      normal = tk_bump(-vViewPosition, normal, 0.00003 * snoise(vTkObj * 70.0));
    `,
    emissive: /* glsl */ `
      // flames drifting up through the glass: warped fractal noise streaming in +y
      vec3 tkP = vTkObj * vec3(3.4, 2.1, 3.4);
      vec3 tkWarp = vec3(fbm3(tkP * 0.7 + vec3(0.0, -uTime * 0.22, 0.0)), fbm3(tkP * 0.7 + vec3(5.2, -uTime * 0.22, 1.3)), 0.0);
      float tkN1 = fbm3(tkP + tkWarp * 0.9 + vec3(0.0, -uTime * 0.75, uTime * 0.05));
      float tkN2 = snoise(vTkObj * vec3(10.0, 5.0, 10.0) + vec3(0.0, -uTime * 1.6, 0.0));
      float tkHeat = 0.47 + 0.52 * tkN1 + 0.13 * tkN2;
      // thick glass glows deeper; the thin rim stays darker
      tkHeat *= mix(0.5, 1.1, pow(clamp(vTkThick, 0.0, 1.0), 0.55));
      tkHeat = clamp(tkHeat, 0.0, 1.0);
      vec3 tkGlow = tkHeat < 0.55 ? mix(uCold, uWarm, tkHeat / 0.55) : mix(uWarm, uHot, (tkHeat - 0.55) / 0.45);
      totalEmissiveRadiance = tkGlow * uStrength * (0.25 + 0.75 * tkHeat) * uFlicker;
    `,
  });
}

/** Glazed white ceramic for the lettering. */
export function ceramic() {
  const material = new MeshPhysicalMaterial({
    color: new Color(0.86, 0.84, 0.8),
    roughness: 0.32,
    metalness: 0,
    clearcoat: 0.7,
    clearcoatRoughness: 0.1,
    emissive: new Color(1, 0.96, 0.92),
    emissiveIntensity: 0.035,
  });
  return patchMaterial(material, "tk-ceramic", {
    normal: /* glsl */ `
      normal = tk_bump(-vViewPosition, normal, 0.00002 * snoise(vTkObj * 120.0));
    `,
  });
}
