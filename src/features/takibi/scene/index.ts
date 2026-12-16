import {
  Color,
  DirectionalLight,
  FogExp2,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PointLight,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type Material,
  type Object3D,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import {
  createGround,
  createEnvironment,
  createSky,
  createStones,
  createTreeLine,
  HORIZON,
} from "./environment";
import { createFlames, createFlicker, createSmoke, createSparks } from "./fire";
import { createCoals, createLogs } from "./logs";
import { ceramic, createSharedUniforms, fireGlass, lacquer } from "./materials";
import { FinishShader } from "./post";
import { buildRelief, buildSilhouette, type Placement } from "./relief";

export type TakibiOptions = {
  /** Called once the first frame is on screen. */
  onReady?: () => void;
};

/** Where the logo stands: the fire at the origin, 1 icon pixel = 4.5 mm. */
const PLACEMENT: Placement = { centerX: 515, groundY: 556, scale: 1 / 220, depth: 1.25 };

/** Layer of objects that only cast shadows. */
const SHADOW_ONLY = 1;

const FIRE_COLOUR = new Color(1, 0.46, 0.17);

/** Mounts the scene into `container` and returns a function that tears it down. */
export function mountTakibi(container: HTMLElement, options: TakibiOptions = {}): () => void {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const renderer = new WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  const maxPixelRatio = Math.min(window.devicePixelRatio, 2);
  let pixelRatio = Math.min(maxPixelRatio, 1.5);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  Object.assign(renderer.domElement.style, { display: "block", width: "100%", height: "100%" });
  container.append(renderer.domElement);

  const scene = new Scene();
  scene.background = HORIZON.clone();
  scene.fog = new FogExp2(HORIZON.getHex(), 0.045);
  const environment = createEnvironment(renderer);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.7;

  const camera = new PerspectiveCamera(34, 1, 0.05, 200);
  camera.position.set(0.75, 1.3, 5.3);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(-0.12, 1.08, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.rotateSpeed = 0.55;
  controls.minDistance = 1.8;
  controls.maxDistance = 9;
  controls.minPolarAngle = 0.15 * Math.PI;
  controls.maxPolarAngle = 0.5 * Math.PI - 0.04;
  controls.update();

  const shared = createSharedUniforms();
  const flicker = createFlicker();

  // ---- the logo, as glass and lacquer ----
  const relief = buildRelief(PLACEMENT);
  const logoMaterials = {
    backing: lacquer(),
    orange: fireGlass("orange", shared),
    red: fireGlass("red", shared),
    maroon: fireGlass("maroon", shared),
    white: ceramic(),
  };
  for (const layer of ["backing", "orange", "red", "maroon", "white"] as const) {
    scene.add(new Mesh(relief[layer], logoMaterials[layer]));
  }
  // the logo's shadow comes from a coarse copy that only the lights see
  const silhouette = new Mesh(buildSilhouette(PLACEMENT), new MeshBasicMaterial());
  silhouette.castShadow = true;
  silhouette.layers.set(SHADOW_ONLY);
  scene.add(silhouette);

  // ---- the campfire ----
  for (const log of createLogs(shared)) scene.add(log);
  scene.add(createCoals(shared));
  scene.add(createFlames(shared));
  const sparks = createSparks(shared, 240);
  scene.add(sparks.sparks);
  const smoke = createSmoke(shared, 26);
  if (!reducedMotion) scene.add(smoke.smoke);

  // ---- the place ----
  scene.add(createSky(shared));
  scene.add(createGround(shared));
  scene.add(createStones(shared));
  scene.add(createTreeLine());

  // ---- light ----
  const fireLight = new PointLight(FIRE_COLOUR, 5, 0, 2);
  fireLight.position.set(0, 0.42, 0.42);
  fireLight.castShadow = true;
  fireLight.shadow.mapSize.set(1024, 1024);
  fireLight.shadow.camera.near = 0.05;
  fireLight.shadow.camera.far = 30;
  fireLight.shadow.bias = -0.004;
  fireLight.shadow.normalBias = 0.02;
  fireLight.shadow.radius = 4;
  fireLight.shadow.camera.layers.enable(SHADOW_ONLY);
  scene.add(fireLight);

  // the glowing glass lights its own surroundings, from higher up
  const glowLight = new PointLight(new Color(1, 0.36, 0.1), 1.6, 0, 2);
  glowLight.position.set(-0.45, 1.05, 1.0);
  scene.add(glowLight);
  const backGlow = new PointLight(new Color(1, 0.4, 0.12), 2.5, 0, 2);
  backGlow.position.set(0, 0.7, -0.6);
  scene.add(backGlow);

  const moon = new DirectionalLight(new Color(0.55, 0.65, 1), 0.28);
  moon.position.set(-4, 7, 5);
  scene.add(moon);
  // cold light from behind picks out the rims of the glass and lacquer
  const rim = new DirectionalLight(new Color(0.5, 0.62, 1), 0.9);
  rim.position.set(2.5, 5, -6);
  scene.add(rim);
  scene.add(new HemisphereLight(new Color(0.12, 0.15, 0.26), new Color(0.05, 0.025, 0.012), 0.35));

  // ---- post ----
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(1, 1), 0.32, 0.45, 0.95);
  composer.addPass(bloom);
  const finish = new ShaderPass(FinishShader);
  composer.addPass(finish);
  composer.addPass(new OutputPass());

  const size = new Vector2();
  const resize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    camera.aspect = width / height;
    // keep the whole logo in view on tall, narrow screens
    camera.fov = 34 * Math.min(1.9, Math.max(1, 0.8 / camera.aspect));
    camera.updateProjectionMatrix();
    renderer.getDrawingBufferSize(size);
    sparks.setResolution(size.x, size.y, pixelRatio);
    finish.uniforms.uAspect.value = width / height;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  // ---- idle sway, until someone takes the camera ----
  let idleSince = reducedMotion ? Infinity : 0;
  const onStart = () => {
    idleSince = Infinity;
  };
  const onEnd = () => {
    idleSince = reducedMotion ? Infinity : timer.getElapsed() + 6;
  };
  controls.addEventListener("start", onStart);
  controls.addEventListener("end", onEnd);

  // ---- adapt the resolution to the device ----
  let slowFrames = 0;
  let frames = 0;
  const adapt = (delta: number) => {
    frames++;
    if (frames < 30) return;
    slowFrames = delta > 1 / 40 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames > 45 && pixelRatio > 0.75) {
      pixelRatio = Math.max(0.75, pixelRatio - 0.25);
      slowFrames = 0;
      resize();
    }
  };

  const fireBase = new Vector3(0, 0.15, 0);
  const fireTop = new Vector3(0, 1.15, 0);
  const projected = new Vector3();

  const timer = new Timer();
  timer.connect(document);
  let ready = false;
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    const t = timer.getElapsed();
    const delta = timer.getDelta();
    const f = flicker(t);
    shared.uTime.value = t;
    shared.uFlicker.value = f;
    fireLight.intensity = 5 * f;
    fireLight.position.set(
      0.035 * Math.sin(t * 2.7),
      0.42 + 0.03 * Math.sin(t * 3.9 + 1),
      0.42 + 0.02 * Math.cos(t * 2.3),
    );
    glowLight.intensity = 1.6 * (0.8 + 0.2 * f);
    backGlow.intensity = 2.5 * (0.75 + 0.25 * f);

    if (t > idleSince) {
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.55 * Math.sin((t - idleSince) * 0.16);
    } else {
      controls.autoRotate = false;
    }
    controls.update(delta);

    projected.copy(fireBase).project(camera);
    finish.uniforms.uFireBase.value.set(projected.x * 0.5 + 0.5, projected.y * 0.5 + 0.5);
    projected.copy(fireTop).project(camera);
    finish.uniforms.uFireTop.value.set(projected.x * 0.5 + 0.5, projected.y * 0.5 + 0.5);
    finish.uniforms.uTime.value = t;

    composer.render(delta);
    adapt(delta);
    if (!ready) {
      ready = true;
      options.onReady?.();
    }
  });

  // while developing, the scene can be inspected from the browser console
  if (import.meta.env.DEV) {
    Object.assign(window, {
      __takibi: { scene, camera, controls, renderer, bloom, finish, composer },
    });
  }

  return () => {
    renderer.setAnimationLoop(null);
    timer.dispose();
    observer.disconnect();
    controls.removeEventListener("start", onStart);
    controls.removeEventListener("end", onEnd);
    controls.dispose();
    composer.dispose();
    target.dispose();
    environment.dispose();
    const disposed = new Set<Material>();
    scene.traverse((object: Object3D) => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      const list: Material[] = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of list) {
        if (disposed.has(material)) continue;
        disposed.add(material);
        // textures made for shader materials live in their uniforms
        if (material instanceof ShaderMaterial) {
          for (const uniform of Object.values(material.uniforms)) {
            if (uniform.value instanceof Texture) uniform.value.dispose();
          }
        }
        material.dispose();
      }
    });
    renderer.dispose();
    renderer.domElement.remove();
    if (import.meta.env.DEV) Reflect.deleteProperty(window, "__takibi");
  };
}
