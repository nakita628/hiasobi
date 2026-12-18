import {
  Color,
  DirectionalLight,
  FogExp2,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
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
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import {
  createEmblemEnvironment,
  createEnvironment,
  createGround,
  createMountains,
  createRocks,
  createSky,
  FLASH_COLOUR,
  HORIZON,
  PLATEAU,
  terrainHeight,
} from "./environment";
import { createEmblem, FOOTING_NAME } from "./emblem";
import { createFloodlights, FLOOD_COLOUR } from "./floodlights";
import { Arcs, Corona, CORONA_COLOUR, createScreenUniforms, Storm } from "./lightning";
import {
  blackStone,
  concrete,
  createLampUniforms,
  createSharedUniforms,
  galvanised,
  lampHousing,
  lens,
  paintedSteel,
} from "./materials";
import { createMirror, mirrored, MIRRORED_LAYER } from "./mirror";
import { FinishShader } from "./post";
import { createMist, createRain, createSplashes, type WeatherUniforms } from "./rain";

export type HekirekiOptions = {
  /** Called once the first frame is on screen. */
  onReady?: () => void;
};

/** Mounts the scene into `container` and returns a function that tears it down. */
export function mountHekireki(container: HTMLElement, options: HekirekiOptions = {}): () => void {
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
  // nothing moves but the light: the floodlights' shadows are drawn once, and the
  // lightning's only while it lights the hill
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  Object.assign(renderer.domElement.style, { display: "block", width: "100%", height: "100%" });
  container.append(renderer.domElement);

  const scene = new Scene();
  scene.background = HORIZON.clone();
  const fog = new FogExp2(HORIZON.getHex(), 0.03);
  scene.fog = fog;
  const environment = createEnvironment(renderer);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.8;

  const camera = new PerspectiveCamera(36, 1, 0.05, 220);
  // standing some way off and a little to the left, at eye height
  camera.position.set(-2.8, 1.8, 9.0);

  const controls = new OrbitControls(camera, renderer.domElement);
  // a little above the middle of the monument: the wet ground in front of it in view, and
  // the sky above its top, where lightning goes up from it
  controls.target.set(0, 2.0, -0.3);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.rotateSpeed = 0.55;
  controls.minDistance = 3.8;
  controls.maxDistance = 14;
  controls.minPolarAngle = 0.18 * Math.PI;
  // a little below level, to look up at the monument against the storm
  controls.maxPolarAngle = 0.5 * Math.PI + 0.08;
  controls.update();

  const shared = createSharedUniforms();
  const screen = createScreenUniforms();

  // ---- the emblem, a monument standing on the hilltop ----
  // the wet ground and the footing mirror it, and the floodlights and the lightning; the
  // light of its own lightning, St Elmo's fire at its top and lightning going up from it,
  // lights what is near it
  const mirror = createMirror();
  const lamps = createLampUniforms(2);
  const emblem = createEmblem({
    pyramid: (planes) => paintedSteel(shared, planes, lamps),
    window: blackStone(shared),
    steel: galvanised(),
    concrete: concrete(shared, lamps, mirror.uniforms),
    lamp: lampHousing(),
    lens: lens(),
  });
  scene.add(emblem.group);
  emblem.group.updateMatrixWorld(true);
  const apex = emblem.group.localToWorld(emblem.apex.clone());
  // where things land: the hilltop, or the footing where it stands on it
  const groundAt = (x: number, z: number) => Math.max(terrainHeight(x, z), emblem.footing(x, z));
  // the monument reflects a sky of its own, with the breaks in the cloud brighter; the
  // water on its footing, lying flat like the puddles around it, the dark sky they do
  const emblemEnvironment = createEmblemEnvironment(renderer);
  const emblemMaterials = new Set<MeshPhysicalMaterial>();
  emblem.group.traverse((object: Object3D) => {
    if (
      object instanceof Mesh &&
      object.material instanceof MeshPhysicalMaterial &&
      object.name !== FOOTING_NAME
    ) {
      emblemMaterials.add(object.material);
    }
  });
  for (const material of emblemMaterials) material.envMap = emblemEnvironment.texture;

  // ---- the place ----
  const { sky, boltSky, sheet } = createSky(shared);
  scene.add(sky);
  const ground = createGround(
    shared,
    emblem.feet.map((p): [number, number] => [p.x, p.z]),
    emblem.occluders,
    lamps,
    mirror.uniforms,
  );
  scene.add(ground.ground);
  scene.add(createRocks(shared));
  scene.add(createMountains(shared));

  // ---- weather ----
  const floodlights = createFloodlights(emblem.floods, shared);
  scene.add(floodlights.group);
  const weather: WeatherUniforms = {
    uCentre: { value: new Vector3() },
    uLampAt: lamps.uLampAt,
    uLampColour: lamps.uLampColour,
    uFloodAt: { value: floodlights.beams.at },
    uFloodAlong: { value: floodlights.beams.along },
    uFloodColour: { value: FLOOD_COLOUR },
  };
  scene.add(createRain(shared, screen, weather, reducedMotion ? 1500 : 4200));
  scene.add(createSplashes(shared, weather, PLATEAU, reducedMotion ? 80 : 260));
  if (!reducedMotion) scene.add(createMist(shared, weather, 14));

  // ---- lightning ----
  const corona = new Corona(screen, apex, reducedMotion);
  scene.add(corona.group);
  const arcs = new Arcs(screen, emblem.anchors, groundAt);
  scene.add(arcs.mesh);
  const storm = new Storm({
    shared,
    screen,
    sky: { boltSky, sheet },
    ground: ground.uniforms,
    apex,
    groundAt,
    reducedMotion,
    onConnect: (time) => arcs.burst(time),
  });
  for (const bolt of storm.group) scene.add(bolt);

  // ---- light ----
  const ambient = new HemisphereLight(
    new Color(0.1, 0.12, 0.2),
    new Color(0.02, 0.018, 0.016),
    0.4,
  );
  scene.add(ambient);
  // (the glow of St Elmo's fire is worked out by what it falls on: see `hkLamps` in ./materials)
  // lightning: a cold light from the bolt, casting hard shadows
  const flashLight = new DirectionalLight(FLASH_COLOUR, 0);
  flashLight.castShadow = true;
  flashLight.shadow.mapSize.set(2048, 2048);
  Object.assign(flashLight.shadow.camera, {
    left: -9,
    right: 9,
    top: 9,
    bottom: -9,
    near: 1,
    far: 120,
  });
  flashLight.shadow.bias = -0.0005;
  flashLight.shadow.normalBias = 0.02;
  scene.add(flashLight, flashLight.target);
  // and, when lightning goes up from the pyramid, its light from just above the top
  const upwardLight = new PointLight(FLASH_COLOUR, 0, 0, 2);
  scene.add(upwardLight);

  // what the wet ground mirrors, and the lights it is seen by there (not the beams: the
  // little light the rain in them throws back is lost in the puddles); their shadows take
  // in everything, whichever view draws them first
  for (const object of [
    emblem.group,
    ...floodlights.lights,
    corona.group,
    arcs.mesh,
    ...storm.group,
    ambient,
    flashLight,
    upwardLight,
  ]) {
    mirrored(object);
  }
  // but not the footing, which stands above the ground: from under the ground its side would
  // hide the monument from its own wet top, which looks at it over the side
  emblem.group.getObjectByName(FOOTING_NAME)?.layers.disable(MIRRORED_LAYER);
  for (const light of [...floodlights.lights, flashLight]) light.shadow.camera.layers.enableAll();

  // ---- post ----
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(1, 1), 0.42, 0.45, 0.78);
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
    // keep the whole emblem in view on tall, narrow screens
    camera.fov = 36 * Math.min(1.9, Math.max(1, 0.8 / camera.aspect));
    camera.updateProjectionMatrix();
    renderer.getDrawingBufferSize(size);
    mirror.setSize(size.x, size.y);
    screen.uResolution.value.copy(size);
    screen.uPixelRatio.value = pixelRatio;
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

  const noise = new ImprovedNoise();
  const timer = new Timer();
  timer.connect(document);
  let ready = false;
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    const t = timer.getElapsed();
    const delta = Math.min(timer.getDelta(), 0.1);
    shared.uTime.value = t;

    storm.update(t, delta, camera);
    arcs.update(t, delta, emblem.group, shared.uCharge.value);
    // the pyramid's own lightning, and the light it throws: St Elmo's fire at its top,
    // and the channels going up from it
    corona.update(t, storm.upward.corona);
    lamps.uLampAt.value[0].copy(apex);
    lamps.uLampColour.value[0].copy(CORONA_COLOUR).multiplyScalar(0.6 * storm.upward.corona);
    lamps.uLampAt.value[1].copy(storm.upward.at);
    lamps.uLampColour.value[1].copy(FLASH_COLOUR).multiplyScalar(4 * storm.upward.light);
    const { flash, direction, position, nearness } = storm.light;
    flashLight.intensity = flash * 5.5;
    flashLight.position.copy(direction).multiplyScalar(40);
    if (flash > 0.01) renderer.shadowMap.needsUpdate = true;
    upwardLight.position.copy(position);
    upwardLight.intensity = nearness >= 1 ? flash * 10 : 0;
    // like a camera, stop down a little in the glare so the emblem keeps its colours
    renderer.toneMappingExposure = 1 - 0.32 * Math.min(1, flash);
    scene.environmentIntensity = 0.8 + flash * 2.2;
    for (const material of emblemMaterials) {
      material.envMapIntensity = (material.userData.envBase ?? 1) * (1 + flash * 2.2);
    }
    ambient.intensity = 0.4 + flash * 0.7;
    fog.color.copy(HORIZON).lerp(FLASH_COLOUR, Math.min(0.2, flash * 0.05));

    // the jolt of thunder close by
    const since = t - storm.thunder.time;
    const jolt = reducedMotion
      ? 0
      : storm.thunder.strength * Math.exp(-since / 0.22) * (since >= 0 ? 1 : 0);
    finish.uniforms.uShake.value.set(
      jolt * 0.0025 * noise.noise(t * 38, 0.5, 3.3),
      jolt * 0.0025 * noise.noise(t * 38, 4.5, 1.1),
    );
    finish.uniforms.uFlash.value = flash;
    finish.uniforms.uTime.value = t;

    if (t > idleSince) {
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.5 * Math.sin((t - idleSince) * 0.15);
    } else {
      controls.autoRotate = false;
    }
    controls.update(delta);
    // the rain falls around both the monument and whoever is looking at it
    weather.uCentre.value.set(
      (controls.target.x + camera.position.x) / 2,
      0,
      (controls.target.z + camera.position.z) / 2,
    );

    mirror.render(renderer, scene, camera);
    composer.render(delta);
    adapt(delta);
    if (!ready) {
      ready = true;
      options.onReady?.();
    }
  });

  // while developing, the scene can be inspected from the browser console, and
  // lightning sent up from the pyramid with `__hekireki.goUp()`
  if (import.meta.env.DEV) {
    Object.assign(window, {
      __hekireki: {
        scene,
        camera,
        controls,
        renderer,
        bloom,
        finish,
        composer,
        storm,
        emblem,
        mirror,
        goUp: () => storm.goUp(timer.getElapsed()),
      },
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
    emblemEnvironment.dispose();
    ground.scar.dispose();
    mirror.dispose();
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
    // hand the GPU memory back now, not whenever the old canvas is collected
    renderer.forceContextLoss();
    renderer.domElement.remove();
    if (import.meta.env.DEV) Reflect.deleteProperty(window, "__hekireki");
  };
}
