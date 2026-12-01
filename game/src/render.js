// Drawing only: the world's state and the current screen in, pixels out.
// A Three.js prairie in warm daylight: rolling dirt and dry grass, a big sky
// with drifting clouds, a low warm sun with soft shadows, instanced grass
// that sways in the wind, and a hunter, deer and coyotes built from plain
// geometry with natural, unsaturated colours. The camera is third-person
// behind the hunter's shoulder and closes in over the shoulder when the bow
// is drawn. The HUD is DOM over the canvas, so it stays crisp in screenshots.

import * as THREE from 'three';
import { DAY, FIRE, PALETTE, PLAYER, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, SCREEN_WIN, VIEW, WORLD } from './config.js';
import { KIND_MESQUITE, KIND_PRICKLY, KIND_ROCK, KIND_YUCCA, phaseOf } from './world.js';

export { SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, SCREEN_WIN };

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Deterministic terrain height: gentle rolling hills, a broad rise to the north. */
function terrainHeight(wx, wy) {
  const nx = wx / WORLD.width;
  const nz = wy / WORLD.height;
  let h = 0;
  h += Math.sin(nx * 9.1 + 1.7) * Math.cos(nz * 7.3 + 0.6) * 14;
  h += Math.sin(nx * 23.7 + 4.2) * Math.cos(nz * 19.1 + 2.3) * 4.5;
  h += Math.sin(nx * 47.3) * Math.cos(nz * 41.7) * 1.2;
  h += Math.max(0, nz - 0.55) * 46 * (0.6 + 0.4 * Math.sin(nx * 3.1 + 0.8));
  return h;
}

/** World (x, y) -> three.js (x, terrain, z), centred on the world middle. */
function toThree(wx, wy) {
  return { x: wx - WORLD.width / 2, z: wy - WORLD.height / 2, y: terrainHeight(wx, wy) };
}

function mulberry(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRenderer(canvas, hud) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xdfe8f0, 260, 2000);
  const camera = new THREE.PerspectiveCamera(55, VIEW.width / VIEW.height, 0.5, 3200);

  const timeUniform = { value: 0 };
  let elapsed = 0;
  const clock = new THREE.Clock();

  // ---- sky: gradient dome + sun disc + drifting clouds ----
  const skyUniforms = {
    uTop: { value: new THREE.Color(0x4a90d9) },
    uHorizon: { value: new THREE.Color(0xd8e4ea) },
    uBottom: { value: new THREE.Color(0xb08a5e) },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1500, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: skyUniforms,
      vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vP; uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom;
        void main() {
          float h = normalize(vP).y;
          vec3 c = h > 0.0 ? mix(uHorizon, uTop, pow(h, 0.62)) : mix(uHorizon, uBottom, pow(-h, 0.5));
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  scene.add(sky);

  const sunDisc = new THREE.Mesh(
    new THREE.CircleGeometry(46, 32),
    new THREE.MeshBasicMaterial({ color: 0xfff2c8, fog: false }),
  );
  scene.add(sunDisc);

  const cloudTex = canvasTexture(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 26; i += 1) {
      const x = 20 + Math.random() * (w - 40);
      const y = 40 + Math.random() * (h - 70);
      const r = 14 + Math.random() * 30;
      const grad = g.createRadialGradient(x, y, 1, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.85)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  });
  // fine grain: a near-white noise map that breaks up flat plastic colours
  const grainTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(31337);
    for (let i = 0; i < 500; i += 1) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 2 + rnd() * 9;
      g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.08)';
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  });
  grainTex.wrapS = THREE.RepeatWrapping;
  grainTex.wrapT = THREE.RepeatWrapping;

  const clouds = [];
  {
    const rnd = mulberry(1234);
    for (let i = 0; i < 14; i += 1) {
      const mat = new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.5 + rnd() * 0.35, depthWrite: false, fog: false });
      const s = new THREE.Sprite(mat);
      const a = rnd() * Math.PI * 2;
      const r = 500 + rnd() * 700;
      s.position.set(Math.cos(a) * r, 260 + rnd() * 180, Math.sin(a) * r);
      s.scale.set(320 + rnd() * 260, 90 + rnd() * 70, 1);
      s.userData.drift = 2 + rnd() * 4;
      scene.add(s);
      clouds.push(s);
    }
  }

  // ---- lights ----
  const sun = new THREE.DirectionalLight(0xffe6bf, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -260;
  sun.shadow.camera.right = 260;
  sun.shadow.camera.top = 260;
  sun.shadow.camera.bottom = -260;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 1200;
  sun.shadow.bias = -0.0006;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x8a6f4d, 0.85);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8fa8d8, 0);
  moon.position.set(-300, 500, -200);
  scene.add(moon);
  scene.add(moon.target);

  // ---- terrain: displaced plane with a painted dirt/grass texture ----
  const groundTex = canvasTexture(1024, 640, (g, w, h) => {
    g.fillStyle = '#a97e56';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(777);
    for (let i = 0; i < 2600; i += 1) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 3 + rnd() * 26;
      const c = rnd();
      g.fillStyle = c < 0.45 ? 'rgba(185, 167, 94, 0.20)' : c < 0.75 ? 'rgba(125, 92, 62, 0.22)' : 'rgba(125, 143, 74, 0.16)';
      g.beginPath();
      g.ellipse(x, y, r, r * 0.6, rnd() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 900; i += 1) {
      g.fillStyle = 'rgba(60, 45, 30, 0.25)';
      g.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
  });
  groundTex.wrapS = THREE.RepeatWrapping;
  groundTex.wrapT = THREE.RepeatWrapping;
  groundTex.anisotropy = 4;
  {
    const geo = new THREE.PlaneGeometry(WORLD.width, WORLD.height, 110, 66);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i) + WORLD.width / 2;
      const z = pos.getZ(i) + WORLD.height / 2;
      pos.setY(i, terrainHeight(x, z));
    }
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1, metalness: 0 }));
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // ---- grass: instanced tufts with wind sway ----
  const grassTex = canvasTexture(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 9; i += 1) {
      const x = 8 + i * 6 + (Math.random() - 0.5) * 4;
      g.strokeStyle = i % 2 === 0 ? '#d8c46e' : '#b8b068';
      g.lineWidth = 2.2;
      g.beginPath();
      g.moveTo(x, h);
      g.quadraticCurveTo(x + (Math.random() - 0.5) * 10, h * 0.5, x + (Math.random() - 0.5) * 16, 4 + Math.random() * 10);
      g.stroke();
    }
  });
  const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1, metalness: 0 });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
         vec4 ip = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float sw = sin(uTime * 1.6 + ip.x * 0.08 + ip.z * 0.11) * 0.9 * uv.y * uv.y;
         transformed.x += sw;
         transformed.z += sw * 0.6;
       #endif`,
    );
  };
  const GRASS_COUNT = 1600;
  const grass = new THREE.InstancedMesh(new THREE.PlaneGeometry(14, 12), grassMat, GRASS_COUNT * 3);
  grass.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  {
    const rnd = mulberry(4242);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let idx = 0;
    for (let i = 0; i < GRASS_COUNT; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      const s = 0.7 + rnd() * 0.5;
      for (let k = 0; k < 3; k += 1) {
        dummy.position.set(p.x + (rnd() - 0.5) * 8, p.y + 6 * s, p.z + (rnd() - 0.5) * 8);
        dummy.rotation.set(0, (k * Math.PI) / 3 + rnd() * 0.5, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        grass.setMatrixAt(idx, dummy.matrix);
        col.setHSL(0.12 + rnd() * 0.05, 0.35 + rnd() * 0.18, 0.55 + rnd() * 0.16);
        grass.setColorAt(idx, col);
        idx += 1;
      }
    }
    grass.count = idx;
  }
  grass.receiveShadow = true;
  scene.add(grass);

  // ---- sagebrush + rocks: instanced ----
  const sage = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(16, 0),
    new THREE.MeshStandardMaterial({ color: 0x6f7d5e, roughness: 1, flatShading: true, map: grainTex }),
    260,
  );
  {
    const rnd = mulberry(99);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 260; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      dummy.position.set(p.x, p.y + 6, p.z);
      dummy.rotation.set(0, rnd() * Math.PI, 0);
      dummy.scale.set(0.5 + rnd() * 0.5, 0.4 + rnd() * 0.3, 0.5 + rnd() * 0.5);
      dummy.updateMatrix();
      sage.setMatrixAt(i, dummy.matrix);
    }
  }
  sage.castShadow = true;
  sage.receiveShadow = true;
  scene.add(sage);

  const rockMesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(14, 0),
    new THREE.MeshStandardMaterial({ color: 0xa89a86, roughness: 1, flatShading: true, map: grainTex }),
    55,
  );
  {
    const rnd = mulberry(55);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 55; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      dummy.position.set(p.x, p.y + 3, p.z);
      dummy.rotation.set(rnd() * 0.6, rnd() * Math.PI, rnd() * 0.6);
      dummy.scale.set(0.4 + rnd() * 0.6, 0.35 + rnd() * 0.5, 0.4 + rnd() * 0.6);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
    }
  }
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  scene.add(rockMesh);

  // ---- far ridge: low hills on the horizon ----
  {
    const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x8a94a8, roughness: 1, flatShading: true });
    const rnd = mulberry(7);
    for (let i = 0; i < 9; i += 1) {
      const ridge = new THREE.Mesh(new THREE.ConeGeometry(320 + rnd() * 200, 35 + rnd() * 30, 7), ridgeMat);
      const a = (i / 9) * Math.PI * 2;
      ridge.position.set(Math.cos(a) * 1650, 5, Math.sin(a) * 1650);
      ridge.rotation.y = rnd() * Math.PI;
      scene.add(ridge);
    }
  }

  // ---- materials shared by creatures ----
  const M = {
    skin: new THREE.MeshStandardMaterial({ color: 0xd9a986, roughness: 0.85, map: grainTex }),
    shirt: null, // plaid canvas texture below
    pants: new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 1, map: grainTex }),
    boot: new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 0.9, map: grainTex }),
    hat: new THREE.MeshStandardMaterial({ color: 0x6b4a2a, roughness: 0.95, map: grainTex }),
    leather: new THREE.MeshStandardMaterial({ color: 0x7d5c36, roughness: 0.9, map: grainTex }),
    bowWood: new THREE.MeshStandardMaterial({ color: 0x5d4126, roughness: 0.85, map: grainTex }),
    deerCoat: new THREE.MeshStandardMaterial({ color: 0xa97e4e, roughness: 1, map: grainTex }),
    deerBelly: new THREE.MeshStandardMaterial({ color: 0xd9c39a, roughness: 1, map: grainTex }),
    deerDark: new THREE.MeshStandardMaterial({ color: 0x7d6242, roughness: 1, map: grainTex }),
    antler: new THREE.MeshStandardMaterial({ color: 0x8a6f4d, roughness: 1, map: grainTex }),
    coyote: new THREE.MeshStandardMaterial({ color: 0x8a7a63, roughness: 1, map: grainTex }),
    coyoteDark: new THREE.MeshStandardMaterial({ color: 0x5e5346, roughness: 1, map: grainTex }),
    eyeRed: new THREE.MeshStandardMaterial({ color: 0xff5a4e, emissive: 0xcc2211, emissiveIntensity: 1.4 }),
    bark: new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1, map: grainTex }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x66703f, roughness: 1, flatShading: true, map: grainTex }),
    leaf2: new THREE.MeshStandardMaterial({ color: 0x7d8148, roughness: 1, flatShading: true, map: grainTex }),
    fruit: new THREE.MeshStandardMaterial({ color: 0xc94f6d, roughness: 0.7 }),
    yucca: new THREE.MeshStandardMaterial({ color: 0x9aa860, roughness: 1 }),
    stone: new THREE.MeshStandardMaterial({ color: 0x998f7e, roughness: 1, flatShading: true, map: grainTex }),
  };
  M.shirt = new THREE.MeshStandardMaterial({
    map: canvasTexture(128, 128, (g, w, h) => {
      g.fillStyle = '#5d7058';
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(40, 52, 40, 0.55)';
      for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 6, h);
      for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 6);
      g.fillStyle = 'rgba(210, 200, 170, 0.35)';
      for (let x = 8; x < w; x += 32) g.fillRect(x, 0, 2, h);
      for (let y = 8; y < h; y += 32) g.fillRect(0, y, w, 2);
    }),
    roughness: 1,
  });

  // ---- the hunter: procedural, proportional, plaid shirt + cowboy hat ----
  function buildHunter() {
    const g = new THREE.Group();
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh; };
    // boots + legs (legs pivot at the hip, boots ride the leg)
    const legL = add(new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 26, 8), M.pants), -7, 32, 0);
    const legR = add(new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 26, 8), M.pants), 7, 32, 0);
    legL.geometry.translate(0, -13, 0);
    legR.geometry.translate(0, -13, 0);
    const bootL = new THREE.Mesh(new THREE.BoxGeometry(9, 6, 15), M.boot);
    bootL.position.set(0, -29, 2);
    bootL.castShadow = true;
    legL.add(bootL);
    const bootR = new THREE.Mesh(new THREE.BoxGeometry(9, 6, 15), M.boot);
    bootR.position.set(0, -29, 2);
    bootR.castShadow = true;
    legR.add(bootR);
    // torso: plaid shirt
    const torso = add(new THREE.Mesh(new THREE.BoxGeometry(25, 30, 14), M.shirt), 0, 46, 0);
    // rounded shoulders so the torso is not a bare box
    add(new THREE.Mesh(new THREE.SphereGeometry(5.5, 10, 8), M.shirt), -13, 58, 0);
    add(new THREE.Mesh(new THREE.SphereGeometry(5.5, 10, 8), M.shirt), 13, 58, 0);
    // leather strap across the chest + bandana
    const strap = add(new THREE.Mesh(new THREE.BoxGeometry(4, 34, 15.5), M.leather), -4, 46, 0);
    strap.rotation.z = 0.5;
    add(new THREE.Mesh(new THREE.BoxGeometry(11, 4, 14.5), new THREE.MeshStandardMaterial({ color: 0x8a2f2a, roughness: 1, map: grainTex })), 0, 58.5, 0);
    // arms pivot at the shoulder
    const armL = add(new THREE.Mesh(new THREE.CylinderGeometry(4, 3.6, 27, 8), M.shirt), -17, 61, 0);
    const armR = add(new THREE.Mesh(new THREE.CylinderGeometry(4, 3.6, 27, 8), M.shirt), 17, 61, 0);
    armL.geometry.translate(0, -13.5, 0);
    armR.geometry.translate(0, -13.5, 0);
    const handL = add(new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 8), M.skin), -17, 34, 0);
    const handR = add(new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 8), M.skin), 17, 34, 0);
    // head + hat: adult proportions (head ~1/7 of body height, not a big ball)
    const head = add(new THREE.Mesh(new THREE.SphereGeometry(7.2, 14, 12), M.skin), 0, 66.5, 0);
    // hair cap over the back of the head — the camera sees him from behind
    const hair = add(new THREE.Mesh(new THREE.SphereGeometry(7.5, 12, 10), new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 1, map: grainTex })), 0, 67, -1.5);
    hair.scale.set(1, 0.92, 1);
    const hatBrim = add(new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 2, 16), M.hat), 0, 72, 0);
    const hatTop = add(new THREE.Mesh(new THREE.SphereGeometry(7.5, 12, 10), M.hat), 0, 75.5, 0);
    hatTop.scale.set(1, 0.7, 1);
    // beard
    add(new THREE.Mesh(new THREE.BoxGeometry(10, 4, 5), new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 1, map: grainTex })), 0, 60.5, 6);
    // bow (held in the left hand): a gentle forward curve, limbs top/bottom
    const bow = new THREE.Group();
    const bowCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 26, -4),
      new THREE.Vector3(0, 14, 6),
      new THREE.Vector3(0, 0, 9),
      new THREE.Vector3(0, -14, 6),
      new THREE.Vector3(0, -26, -4),
    ]);
    const bowTube = new THREE.Mesh(new THREE.TubeGeometry(bowCurve, 20, 1.7, 8), M.bowWood);
    bowTube.castShadow = true;
    bow.add(bowTube);
    const stringGeo = new THREE.BufferGeometry();
    stringGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const string = new THREE.Line(stringGeo, new THREE.LineBasicMaterial({ color: 0xe8dcc0 }));
    bow.add(string);
    // nocked arrow: visible only while the bow is drawn, rides back with the string
    const arrow = new THREE.Group();
    const arrowShaft = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 46, 6), new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.9 }));
    arrowShaft.rotation.x = Math.PI / 2;
    arrow.add(arrowShaft);
    const arrowTip = new THREE.Mesh(new THREE.ConeGeometry(2.2, 6, 6), new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.4, metalness: 0.7 }));
    arrowTip.rotation.x = Math.PI / 2;
    arrowTip.position.z = 25;
    arrow.add(arrowTip);
    arrow.position.set(0, 2, 10);
    arrow.visible = false;
    bow.add(arrow);
    bow.position.set(-17, 46, 12);
    g.add(bow);
    // quiver on the back with arrows
    const quiver = add(new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4, 22, 8), M.leather), 10, 50, -10);
    quiver.rotation.z = 0.35;
    for (let i = 0; i < 3; i += 1) {
      const shaft = add(new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 18, 6), M.bowWood), 8 + i * 3, 62, -11);
      shaft.rotation.z = 0.35;
    }
    g.userData = { bootL, bootR, legL, legR, armL, armR, handL, handR, head, torso, bow, string, arrow, walkPhase: 0 };
    return g;
  }
  const hunter = buildHunter();
  scene.add(hunter);

  // ---- deer: buck with branched antlers; pose by state ----
  function buildDeer() {
    const g = new THREE.Group();
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh; };
    const body = add(new THREE.Mesh(new THREE.SphereGeometry(16, 14, 12), M.deerCoat), 0, 36, 0);
    body.scale.set(0.95, 0.88, 2.0);
    const belly = add(new THREE.Mesh(new THREE.SphereGeometry(13, 12, 10), M.deerBelly), 0, 30, 0);
    belly.scale.set(0.9, 0.8, 1.7);
    const neck = add(new THREE.Mesh(new THREE.CylinderGeometry(6.5, 8, 24, 8), M.deerCoat), 0, 52, 24);
    neck.rotation.x = 0.7;
    const head = add(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 17), M.deerCoat), 0, 62, 34);
    const snout = add(new THREE.Mesh(new THREE.BoxGeometry(7, 6, 9), M.deerDark), 0, 59, 44);
    add(new THREE.Mesh(new THREE.SphereGeometry(1.4, 6, 6), M.deerDark), -5.2, 64, 37);
    add(new THREE.Mesh(new THREE.SphereGeometry(1.4, 6, 6), M.deerDark), 5.2, 64, 37);
    const earL = add(new THREE.Mesh(new THREE.ConeGeometry(3.5, 9, 6), M.deerCoat), -7, 68, 30);
    const earR = add(new THREE.Mesh(new THREE.ConeGeometry(3.5, 9, 6), M.deerCoat), 7, 68, 30);
    earL.rotation.z = 0.5;
    earR.rotation.z = -0.5;
    // antlers: main beam + brow tine + three tines per side, thicker at the base
    for (const side of [-1, 1]) {
      const beam = add(new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.2, 18, 6), M.antler), side * 5, 74, 30);
      beam.rotation.z = side * -0.45;
      beam.rotation.x = -0.35;
      const brow = add(new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 8, 6), M.antler), side * 6, 70, 34);
      brow.rotation.z = side * -0.4;
      brow.rotation.x = 0.9;
      const tine1 = add(new THREE.Mesh(new THREE.CylinderGeometry(1, 1.3, 10, 6), M.antler), side * 8, 78, 28);
      tine1.rotation.z = side * -0.9;
      const tine2 = add(new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 9, 6), M.antler), side * 7, 82, 26);
      tine2.rotation.z = side * -0.5;
      tine2.rotation.x = -0.5;
      const tine3 = add(new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, 8, 6), M.antler), side * 9, 84, 27);
      tine3.rotation.z = side * -1.1;
      tine3.rotation.x = -0.7;
    }
    const legs = [];
    for (const [x, z] of [[-8, 20], [8, 20], [-8, -20], [8, -20]]) {
      const leg = add(new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.2, 30, 6), M.deerCoat), x, 15, z);
      legs.push(leg);
      add(new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 4, 6), M.deerDark), x, 2, z);
    }
    const tail = add(new THREE.Mesh(new THREE.ConeGeometry(3, 10, 6), M.deerBelly), 0, 40, -30);
    tail.rotation.x = -2.2;
    g.userData = { neck, head, legs, body };
    return g;
  }

  // ---- coyote: grey-brown quadruped, glowing eyes at night ----
  function buildCoyote() {
    const g = new THREE.Group();
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh; };
    const body = add(new THREE.Mesh(new THREE.SphereGeometry(13, 12, 10), M.coyote), 0, 28, 0);
    body.scale.set(1, 0.9, 1.7);
    const head = add(new THREE.Mesh(new THREE.BoxGeometry(9, 8, 13), M.coyote), 0, 40, 20);
    const snout = add(new THREE.Mesh(new THREE.BoxGeometry(5, 4, 8), M.coyoteDark), 0, 38, 28);
    const earL = add(new THREE.Mesh(new THREE.ConeGeometry(3, 8, 4), M.coyoteDark), -5, 47, 18);
    const earR = add(new THREE.Mesh(new THREE.ConeGeometry(3, 8, 4), M.coyoteDark), 5, 47, 18);
    const eyeL = add(new THREE.Mesh(new THREE.SphereGeometry(1.6, 6, 6), M.eyeRed), -3.4, 42, 26);
    const eyeR = add(new THREE.Mesh(new THREE.SphereGeometry(1.6, 6, 6), M.eyeRed), 3.4, 42, 26);
    const legs = [];
    for (const [x, z] of [[-6, 15], [6, 15], [-6, -15], [6, -15]]) {
      legs.push(add(new THREE.Mesh(new THREE.CylinderGeometry(2.2, 1.8, 26, 6), M.coyote), x, 13, z));
    }
    const tail = add(new THREE.Mesh(new THREE.ConeGeometry(4, 18, 6), M.coyoteDark), 0, 30, -24);
    tail.rotation.x = -2.0;
    g.userData = { legs, eyeL, eyeR };
    return g;
  }

  // pools for creatures (reused, hidden when unused)
  const deerPool = [];
  for (let i = 0; i < 8; i += 1) {
    const d = buildDeer();
    d.visible = false;
    scene.add(d);
    deerPool.push(d);
  }
  const coyotePool = [];
  for (let i = 0; i < 7; i += 1) {
    const c = buildCoyote();
    c.visible = false;
    scene.add(c);
    coyotePool.push(c);
  }
  const carcassPool = [];
  for (let i = 0; i < 6; i += 1) {
    const d = buildDeer();
    d.visible = false;
    d.rotation.z = Math.PI / 2;
    scene.add(d);
    carcassPool.push(d);
  }

  // ---- campfire: stones, logs, flame cones, flickering light, smoke ----
  const smokeTex = canvasTexture(64, 64, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(200,200,200,0.55)');
    grad.addColorStop(1, 'rgba(200,200,200,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
  function buildFire() {
    const g = new THREE.Group();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const s = new THREE.Mesh(new THREE.SphereGeometry(5, 8, 6), M.stone);
      s.position.set(Math.cos(a) * 15, 2, Math.sin(a) * 15);
      s.castShadow = true;
      g.add(s);
    }
    for (let i = 0; i < 3; i += 1) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 30, 6), M.bark);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = (i / 3) * Math.PI;
      log.position.y = 4;
      g.add(log);
    }
    const flameOuter = new THREE.Mesh(new THREE.ConeGeometry(10, 30, 8), new THREE.MeshStandardMaterial({ color: 0xff7a1e, emissive: 0xff6a10, emissiveIntensity: 2.8, transparent: true, opacity: 0.92 }));
    flameOuter.position.y = 16;
    g.add(flameOuter);
    const flameInner = new THREE.Mesh(new THREE.ConeGeometry(6, 20, 8), new THREE.MeshStandardMaterial({ color: 0xffd76a, emissive: 0xffc83c, emissiveIntensity: 3.2, transparent: true, opacity: 0.95 }));
    flameInner.position.y = 13;
    g.add(flameInner);
    const light = new THREE.PointLight(0xff8c2e, 1500, 480, 1.8);
    light.position.y = 26;
    g.add(light);
    const puffs = [];
    for (let i = 0; i < 4; i += 1) {
      const sm = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, opacity: 0.3, depthWrite: false }));
      sm.scale.set(22, 22, 1);
      sm.userData.t = i / 4;
      g.add(sm);
      puffs.push(sm);
    }
    g.userData = { flameOuter, flameInner, light, puffs, seed: Math.random() * 10 };
    return g;
  }
  const firePool = [];
  for (let i = 0; i < 6; i += 1) {
    const f = buildFire();
    f.visible = false;
    scene.add(f);
    firePool.push(f);
  }

  // ---- arrows in flight ----
  const arrowPool = [];
  for (let i = 0; i < 12; i += 1) {
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 34, 6), M.bowWood);
    shaft.rotation.x = Math.PI / 2;
    g.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(2, 6, 6), M.stone);
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 19;
    g.add(tip);
    g.visible = false;
    scene.add(g);
    arrowPool.push(g);
  }

  // ---- deer tracks: dark print decals ----
  const trackPool = [];
  {
    const geo = new THREE.CircleGeometry(5, 10);
    const mat = new THREE.MeshBasicMaterial({ color: 0x4a3626, transparent: true, opacity: 0.5, depthWrite: false });
    for (let i = 0; i < 60; i += 1) {
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      scene.add(m);
      trackPool.push(m);
    }
  }

  // ---- resources: mesquite trees, rocks, prickly pear, yucca (synced to state) ----
  const resourceMeshes = new Map();
  function buildResourceMesh(kind) {
    const g = new THREE.Group();
    if (kind === KIND_MESQUITE) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 62, 7), M.bark);
      trunk.position.y = 31;
      trunk.rotation.z = 0.08;
      trunk.castShadow = true;
      g.add(trunk);
      // layered canopy: overlapping blobs at different heights, not one flat disc
      const canopySpots = [
        [-15, 62, 4, 14], [0, 70, -2, 17], [15, 64, 3, 14],
        [-7, 76, 6, 12], [8, 73, -6, 12],
      ];
      for (let i = 0; i < canopySpots.length; i += 1) {
        const [cx, cy, cz, cr] = canopySpots[i];
        const c = new THREE.Mesh(new THREE.SphereGeometry(cr, 8, 6), i % 2 === 0 ? M.leaf : M.leaf2);
        c.position.set(cx, cy, cz);
        c.scale.set(1.35, 0.6, 1.15);
        c.castShadow = true;
        g.add(c);
      }
      // a second leaning branch so the trunk is not a bare pole
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(3, 4.5, 34, 6), M.bark);
      branch.position.set(10, 44, 4);
      branch.rotation.z = -0.5;
      branch.castShadow = true;
      g.add(branch);
    } else if (kind === KIND_ROCK) {
      const r = new THREE.Mesh(new THREE.DodecahedronGeometry(12, 0), M.stone);
      r.position.y = 6;
      r.scale.set(1.3, 0.7, 1.1);
      r.castShadow = true;
      g.add(r);
    } else if (kind === KIND_PRICKLY) {
      for (let i = 0; i < 5; i += 1) {
        const pad = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 2.5, 10), new THREE.MeshStandardMaterial({ color: 0x4d7a3a, roughness: 1 }));
        pad.position.set((i - 2) * 7, 4 + (i % 2) * 5, ((i * 7) % 13) - 6);
        pad.rotation.x = 0.4;
        pad.castShadow = true;
        g.add(pad);
        if (i % 2 === 0) {
          const fr = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 6), M.fruit);
          fr.position.set((i - 2) * 7, 10 + (i % 2) * 5, ((i * 7) % 13) - 6);
          g.add(fr);
        }
      }
    } else {
      for (let i = 0; i < 7; i += 1) {
        const blade = new THREE.Mesh(new THREE.ConeGeometry(2.6, 26, 5), M.yucca);
        const a = (i / 7) * Math.PI * 2;
        blade.position.set(Math.cos(a) * 6, 12, Math.sin(a) * 6);
        blade.rotation.z = Math.cos(a) * 0.5;
        blade.rotation.x = -Math.sin(a) * 0.5;
        blade.castShadow = true;
        g.add(blade);
      }
    }
    return g;
  }
  function syncResources(state) {
    const seen = new Set();
    for (const r of state.resources) {
      let mesh = resourceMeshes.get(r);
      if (!mesh) {
        mesh = buildResourceMesh(r.kind);
        resourceMeshes.set(r, mesh);
        scene.add(mesh);
      }
      seen.add(r);
      const p = toThree(r.x, r.y);
      mesh.position.set(p.x, p.y, p.z);
      // a harvested resource reads as cut back until it regrows
      mesh.visible = true;
      if (r.amount > 0) mesh.scale.set(1, 1, 1);
      else if (r.kind === KIND_MESQUITE) mesh.scale.set(1, 0.35, 1);
      else mesh.scale.setScalar(0.55);
    }
    for (const [r, mesh] of resourceMeshes) {
      if (!seen.has(r)) {
        scene.remove(mesh);
        resourceMeshes.delete(r);
      }
    }
  }

  // ---- camera: third-person follow, over-the-shoulder when aiming ----
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  const camGoal = new THREE.Vector3();
  const lookGoal = new THREE.Vector3();
  const tmpV = new THREE.Vector3();
  let cameraSnapped = false;

  function updateCamera(state, screen) {
    const p = state.player;
    const pp = toThree(p.x, p.y);
    const dirX = Math.cos(p.angle);
    const dirZ = Math.sin(p.angle);
    const aiming = p.drawing && screen === SCREEN_PLAY;
    if (screen === SCREEN_TITLE) {
      const t = elapsed * 0.05;
      camGoal.set(pp.x + Math.cos(t) * 260, pp.y + 120, pp.z + Math.sin(t) * 260);
      lookGoal.set(pp.x, pp.y + 30, pp.z);
      camera.fov = 55;
    } else if (aiming) {
      // over the right shoulder, close in, narrowed field of view
      const rx = -dirZ;
      const rz = dirX;
      camGoal.set(pp.x - dirX * 130 + rx * 70, pp.y + 58, pp.z - dirZ * 130 + rz * 70);
      lookGoal.set(pp.x + dirX * 300, pp.y + 30, pp.z + dirZ * 300);
      camera.fov = 45;
    } else {
      camGoal.set(pp.x - dirX * 150, pp.y + 70, pp.z - dirZ * 150);
      lookGoal.set(pp.x + dirX * 70, pp.y + 30, pp.z + dirZ * 70);
      camera.fov = 55;
    }
    camera.updateProjectionMatrix();
    // The first frame snaps: a staged screenshot only paints a few frames,
    // so a slow lerp would leave the camera halfway up in the sky.
    if (!cameraSnapped) {
      camPos.copy(camGoal);
      camLook.copy(lookGoal);
      cameraSnapped = true;
    } else {
      // smooth follow so the frame never snaps
      const k = screen === SCREEN_TITLE ? 0.01 : 0.12;
      camPos.lerp(camGoal, k);
      camLook.lerp(lookGoal, k);
    }
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }

  // ---- day/night light + sky ----
  const cDay = new THREE.Color(0xdfe8f0);
  const cDusk = new THREE.Color(0xe8b48a);
  const cNight = new THREE.Color(0x0e1626);
  const skyDay = { top: new THREE.Color(0x4a90d9), hor: new THREE.Color(0xcfe0ea), bot: new THREE.Color(0xb08a5e) };
  const skyDusk = { top: new THREE.Color(0x4a5a8a), hor: new THREE.Color(0xf2a05e), bot: new THREE.Color(0x7a5a44) };
  const skyNight = { top: new THREE.Color(0x0a1226), hor: new THREE.Color(0x1c2a44), bot: new THREE.Color(0x0a0e18) };
  function updateLight(state) {
    const phase = phaseOf(state.time);
    const dark = phase.darkness;
    const duskT = phase.name === 'dusk' ? phase.t : 0;
    // sun angle: high at noon, low at dusk, gone at night
    const sunElev = phase.name === 'night' ? -0.25 : 1.15 - (phase.name === 'dusk' ? duskT * 0.9 : phase.t * 0.55);
    const sunDir = new THREE.Vector3(-0.55, Math.max(0.12, sunElev), 0.35).normalize();
    const p = state.player;
    const pp = toThree(p.x, p.y);
    sun.position.set(pp.x + sunDir.x * 500, pp.y + sunDir.y * 500, pp.z + sunDir.z * 500);
    sun.target.position.set(pp.x, pp.y, pp.z);
    sun.intensity = phase.name === 'night' ? 0 : 2.6 - dark * 1.4;
    sun.color.setHex(phase.name === 'dusk' ? 0xffb36a : 0xffe6bf);
    hemi.intensity = 0.85 - dark * 0.42;
    moon.intensity = phase.name === 'night' ? 0.75 : 0;
    moon.position.set(pp.x - 200, pp.y + 400, pp.z - 150);
    moon.target.position.set(pp.x, pp.y, pp.z);
    // fog + sky blend
    const fogC = cDay.clone().lerp(cDusk, duskT).lerp(cNight, phase.name === 'night' ? 1 : 0);
    scene.fog.color.copy(fogC);
    const top = skyDay.top.clone().lerp(skyDusk.top, duskT).lerp(skyNight.top, phase.name === 'night' ? 1 : 0);
    const hor = skyDay.hor.clone().lerp(skyDusk.hor, duskT).lerp(skyNight.hor, phase.name === 'night' ? 1 : 0);
    const bot = skyDay.bot.clone().lerp(skyDusk.bot, duskT).lerp(skyNight.bot, phase.name === 'night' ? 1 : 0);
    skyUniforms.uTop.value.copy(top);
    skyUniforms.uHorizon.value.copy(hor);
    skyUniforms.uBottom.value.copy(bot);
    // sun disc follows the light
    sunDisc.position.set(pp.x + sunDir.x * 1300, pp.y + Math.max(40, sunDir.y * 1300), pp.z + sunDir.z * 1300);
    sunDisc.lookAt(camera.position);
    sunDisc.visible = phase.name !== 'night';
    for (const c of clouds) {
      c.position.x += c.userData.drift * 0.016;
      if (c.position.x > 1400) c.position.x = -1400;
      c.material.opacity = phase.name === 'night' ? 0.12 : 0.5 + 0.2 * Math.sin(elapsed * 0.1 + c.position.z);
    }
  }

  // ---- creature syncing ----
  function poseHunter(state, dt) {
    const p = state.player;
    const pp = toThree(p.x, p.y);
    hunter.position.set(pp.x, pp.y, pp.z);
    hunter.rotation.y = Math.atan2(Math.cos(p.angle), Math.sin(p.angle));
    const u = hunter.userData;
    // walk cycle: legs and arms swing with speed, body bobs
    const speed = p.moving ? (p.sneak ? 0.45 : 1) : 0;
    u.walkPhase += dt * (p.sneak ? 5 : 11) * speed;
    const sw = Math.sin(u.walkPhase) * 0.55 * speed;
    u.legL.rotation.x = sw;
    u.legR.rotation.x = -sw;
    hunter.position.y = pp.y + Math.abs(Math.sin(u.walkPhase)) * 1.6 * speed;
    // sneak: crouch low
    const crouch = p.sneak ? 0.82 : 1;
    hunter.scale.y = crouch;
    if (p.drawing) {
      // aim pose: bow raised forward, right hand pulls the string to the cheek
      const power = p.drawTimer / PLAYER.drawTime;
      u.armL.rotation.x = -1.35;
      u.armL.rotation.z = 0;
      u.armR.rotation.x = -1.1;
      u.armR.rotation.z = -0.5 - power * 0.35;
      u.handL.position.set(-17, 55, 24); // bow grip
      u.handR.position.set(2, 64, 6); // string hand at the cheek
      u.bow.position.set(-17, 52, 18);
      u.bow.rotation.x = -0.12;
      const pos = u.string.geometry.attributes.position;
      const pull = 4 + power * 16;
      pos.setXYZ(0, 0, 26, -4);
      pos.setXYZ(1, 0, 2, -4 - pull);
      pos.setXYZ(2, 0, -26, -4);
      pos.needsUpdate = true;
      u.arrow.visible = true;
      u.arrow.position.z = 10 - power * 8;
    } else {
      u.armL.rotation.x = -sw * 0.7;
      u.armL.rotation.z = 0.12;
      u.armR.rotation.x = sw * 0.7;
      u.armR.rotation.z = -0.12;
      u.handL.position.set(-17, 34, 0);
      u.handR.position.set(17, 34, 0);
      u.bow.position.set(-17, 46, 12);
      u.bow.rotation.x = 0;
      const pos = u.string.geometry.attributes.position;
      pos.setXYZ(0, 0, 26, -4);
      pos.setXYZ(1, 0, 2, -4);
      pos.setXYZ(2, 0, -26, -4);
      pos.needsUpdate = true;
      u.arrow.visible = false;
    }
    // invulnerability blink
    hunter.visible = !(p.invulnerable > 0 && Math.floor(p.invulnerable * 10) % 2 === 0);
  }

  function syncDeer(state, dt) {
    for (let i = 0; i < deerPool.length; i += 1) {
      const mesh = deerPool[i];
      const d = state.deer[i];
      if (!d) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const p = toThree(d.x, d.y);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = Math.atan2(Math.cos(d.angle), Math.sin(d.angle));
      const u = mesh.userData;
      // neck: down while grazing, up while alert/fleeing
      const targetNeck = d.mode === 'graze' ? 1.25 : d.mode === 'alert' ? 0.35 : 0.55;
      u.neck.rotation.x += (targetNeck - u.neck.rotation.x) * 0.15;
      const running = d.mode === 'flee';
      const ph = d.stepTimer * (running ? 14 : 2);
      const amp = running ? 0.7 : 0.08;
      for (let l = 0; l < 4; l += 1) {
        u.legs[l].rotation.x = Math.sin(ph + (l % 2 === 0 ? 0 : Math.PI) + (l < 2 ? 0.6 : 0)) * amp;
      }
      if (running) mesh.position.y = p.y + Math.abs(Math.sin(ph)) * 3;
    }
    for (let i = 0; i < carcassPool.length; i += 1) {
      const mesh = carcassPool[i];
      const c = state.carcasses[i];
      if (!c || (c.meat <= 0 && c.hide <= 0)) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      // The lying deer's body sits ~36 from the group's origin (its feet);
      // shift the mesh so the body, not the feet, lands on the carcass point.
      const p = toThree(c.x, c.y);
      mesh.position.set(p.x + 36 * Math.cos(c.angle), p.y + 4, p.z - 36 * Math.sin(c.angle));
      mesh.rotation.y = c.angle;
      mesh.rotation.z = Math.PI / 2;
      const u = mesh.userData;
      u.neck.rotation.x = 1.4;
      for (const leg of u.legs) leg.rotation.x = 0.15;
    }
  }

  function syncCoyotes(state, dt) {
    for (let i = 0; i < coyotePool.length; i += 1) {
      const mesh = coyotePool[i];
      const w = state.coyotes[i];
      if (!w) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const p = toThree(w.x, w.y);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = Math.atan2(Math.cos(w.angle), Math.sin(w.angle));
      const u = mesh.userData;
      const ph = elapsed * 12;
      for (let l = 0; l < 4; l += 1) {
        u.legs[l].rotation.x = Math.sin(ph + (l % 2 === 0 ? 0 : Math.PI)) * 0.5;
      }
      const glow = phaseOf(state.time).name === 'night';
      u.eyeL.visible = glow;
      u.eyeR.visible = glow;
      // hurt flash
      mesh.traverse((o) => {
        if (o.isMesh && o.material === M.coyote) o.material = w.hurt > 0 ? M.deerBelly : M.coyote;
      });
    }
  }

  function syncFires(state) {
    for (let i = 0; i < firePool.length; i += 1) {
      const mesh = firePool[i];
      const f = state.fires[i];
      if (!f) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const p = toThree(f.x, f.y);
      mesh.position.set(p.x, p.y, p.z);
      const u = mesh.userData;
      const flick = 1 + Math.sin(elapsed * 9 + f.flicker) * 0.14 + Math.sin(elapsed * 23 + f.flicker * 2) * 0.07;
      u.flameOuter.scale.set(flick, flick * (1 + Math.sin(elapsed * 13 + f.flicker) * 0.12), flick);
      u.flameInner.scale.set(flick, flick, flick);
      u.light.intensity = 1500 * flick;
      for (const sm of u.puffs) {
        sm.userData.t += 0.0035;
        if (sm.userData.t > 1) sm.userData.t = 0;
        const t = sm.userData.t;
        sm.position.set(Math.sin(elapsed * 0.7 + f.flicker + t * 9) * 8, 26 + t * 90, Math.cos(elapsed * 0.5 + t * 7) * 6);
        sm.material.opacity = 0.32 * (1 - t);
        const s = 20 + t * 42;
        sm.scale.set(s, s, 1);
      }
    }
  }

  function syncArrows(state) {
    for (let i = 0; i < arrowPool.length; i += 1) {
      const mesh = arrowPool[i];
      const a = state.arrows[i];
      if (!a) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const p = toThree(a.x, a.y);
      mesh.position.set(p.x, p.y + 30, p.z);
      mesh.rotation.y = Math.atan2(a.vx, a.vy);
      mesh.rotation.x = Math.PI / 2 - 0.12;
    }
  }

  function syncTracks(state) {
    for (let i = 0; i < trackPool.length; i += 1) {
      const mesh = trackPool[i];
      const t = state.tracks[i];
      if (!t) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const p = toThree(t.x, t.y);
      mesh.position.set(p.x, p.y + 0.4, p.z);
      mesh.rotation.z = t.angle;
      mesh.material.opacity = 0.5 * (1 - t.age / 30);
    }
  }

  function syncShelters(state) {
    // lean-tos are drawn as simple hide-and-pole shelters; kept in one group
    if (!syncShelters.group) {
      const g = new THREE.Group();
      scene.add(g);
      syncShelters.group = g;
      syncShelters.items = [];
    }
    const group = syncShelters.group;
    while (syncShelters.items.length < state.shelters.length) {
      const s = new THREE.Group();
      const hide = new THREE.Mesh(new THREE.PlaneGeometry(90, 60), new THREE.MeshStandardMaterial({ color: 0x8a6f4d, roughness: 1, side: THREE.DoubleSide }));
      hide.rotation.x = -0.9;
      hide.position.y = 26;
      hide.castShadow = true;
      s.add(hide);
      for (let i = 0; i < 2; i += 1) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 60, 6), M.bark);
        pole.rotation.z = 0.5;
        pole.position.set(i === 0 ? -40 : 40, 26, 10);
        s.add(pole);
      }
      group.add(s);
      syncShelters.items.push(s);
    }
    syncShelters.items.forEach((mesh, i) => {
      const s = state.shelters[i];
      mesh.visible = !!s;
      if (!s) return;
      const p = toThree(s.x, s.y);
      mesh.position.set(p.x, p.y, p.z);
    });
  }

  // ---- HUD (DOM) ----
  const $ = (id) => hud.querySelector(`#${id}`);
  const hudEls = {
    vitals: $('vitals'),
    clock: $('clock'),
    pack: $('pack'),
    craft: $('craft'),
    draw: $('drawbar'),
    reticle: $('reticle'),
    banner: $('banner'),
    panel: $('panel'),
    score: $('score'),
  };
  const CRAFT_SLOTS = [
    { key: 1, name: 'Campfire', cost: { wood: 4, stone: 2 }, need: 'wood+stone' },
    { key: 2, name: 'Bow', cost: { wood: 3, fiber: 2 }, need: 'wood+fiber' },
    { key: 3, name: 'Arrows ×3', cost: { wood: 1, stone: 1 }, need: 'wood+stone · needs bow' },
    { key: 4, name: 'Torch', cost: { wood: 2, fiber: 1 }, need: 'wood+fiber' },
    { key: 5, name: 'Lean-to', cost: { wood: 6, fiber: 3 }, need: 'wood+fiber' },
    { key: 6, name: 'Cook venison', cost: { meat: 1 }, need: '1 venison, at fire' },
  ];
  function canAffordSlot(state, slot) {
    const inv = state.inv;
    const c = slot.cost;
    if ((c.wood ?? 0) > inv.wood || (c.stone ?? 0) > inv.stone || (c.fiber ?? 0) > inv.fiber || (c.meat ?? 0) > inv.meat) return false;
    if (slot.key === 3 && !state.player.hasBow) return false;
    if (slot.key === 6) {
      for (const f of state.fires) {
        if (Math.hypot(f.x - state.player.x, f.y - state.player.y) < FIRE.cookRange) return true;
      }
      return false;
    }
    return true;
  }
  function updateHud(state, screen) {
    const p = state.player;
    const phase = phaseOf(state.time);
    const bar = (label, frac, val, cls) => `<div class="bar"><span class="bar-label">${label}</span><div class="bar-track"><div class="bar-fill ${cls}" style="width:${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%"></div></div><span class="bar-val">${val}</span></div>`;
    hudEls.vitals.innerHTML = bar('HEALTH', p.hp / PLAYER.maxHealth, Math.ceil(p.hp), p.hp < 30 ? 'danger' : 'health')
      + bar('HUNGER', p.hunger / PLAYER.maxHunger, Math.ceil(p.hunger), 'hunger')
      + bar('WARMTH', p.warmth / PLAYER.maxWarmth, Math.ceil(p.warmth), 'warmth');
    const dayLabel = state.won ? `DAY ${state.day} — ENDLESS` : `DAY ${state.day} OF ${DAY.winNights + 1}`;
    const phaseText = phase.name === 'day' ? 'Daylight — track deer & gather' : phase.name === 'dusk' ? 'DUSK — light your fire!' : `Night ${state.day} — coyotes hunt`;
    const dayFrac = state.time / (DAY.dayLength + DAY.duskLength + DAY.nightLength);
    hudEls.clock.innerHTML = `<div class="clock-day">${dayLabel}</div><div class="clock-phase">${phaseText}</div><div class="clock-bar"><div style="width:${Math.round(dayFrac * 100)}%"></div></div>`;
    const inv = state.inv;
    const items = [
      ['WOOD', inv.wood], ['STONE', inv.stone], ['FRUIT', inv.fruit], ['FIBER', inv.fiber],
      ['VENISON', inv.meat], ['HIDE', inv.hide], ['ARROWS', p.arrows], ['MEALS', p.meals],
    ];
    hudEls.pack.innerHTML = '<div class="pack-title">PACK</div>' + items.map(([n, v]) => `<div class="pack-row"><span>${n}</span><b>${v}</b></div>`).join('');
    hudEls.score.textContent = `SCORE ${state.score}`;
    hudEls.craft.innerHTML = CRAFT_SLOTS.map((slot) => {
      const afford = canAffordSlot(state, slot);
      const owned = (slot.key === 2 && p.hasBow) || (slot.key === 4 && p.hasTorch);
      return `<div class="craft-slot ${owned ? 'owned' : afford ? 'afford' : ''}"><b>[${slot.key}] ${slot.name}</b><span>${slot.need}</span>${owned ? '<i>OWNED</i>' : ''}</div>`;
    }).join('');
    if (p.drawing) {
      const power = p.drawTimer / PLAYER.drawTime;
      hudEls.draw.style.display = 'block';
      hudEls.draw.innerHTML = `<div class="draw-track"><div class="draw-fill" style="width:${Math.round(power * 100)}%"></div></div><span>DRAW ${Math.round(power * 100)}%</span>`;
      hudEls.reticle.style.display = 'block';
    } else {
      hudEls.draw.style.display = 'none';
      hudEls.reticle.style.display = 'none';
    }
  }
  function showPanel(title, lines, prompt, accent) {
    hudEls.panel.style.display = 'flex';
    hudEls.panel.innerHTML = `<div class="panel-box" style="border-color:${accent}"><h1>${title}</h1>${lines.map((l) => `<p>${l}</p>`).join('')}<div class="panel-prompt">${prompt}</div></div>`;
  }
  function hidePanel() {
    hudEls.panel.style.display = 'none';
  }

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * ratio);
    const height = Math.round(window.innerHeight * ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);
  camPos.set(0, 200, 400);
  camLook.set(0, 0, 0);

  /** Paint one frame: the prairie through the camera, then the HUD. */
  function draw(state, screen, best, dt) {
    const delta = dt || 0;
    elapsed += delta;
    timeUniform.value = elapsed;
    const p = state.player;
    if (screen === SCREEN_TITLE) {
      // the title camera drifts; the world idles behind the panel
    }
    updateLight(state);
    updateCamera(state, screen);
    poseHunter(state, delta);
    syncResources(state);
    syncDeer(state, delta);
    syncCoyotes(state, delta);
    syncFires(state);
    syncArrows(state);
    syncTracks(state);
    syncShelters(state);
    updateHud(state, screen);
    if (screen === SCREEN_TITLE) {
      showPanel('WILD WEST HUNT', [
        'A survival hunt on the open prairie. Track deer through tall grass,',
        'draw your bow and take the shot — then cook the venison at your fire.',
        'Gather wood, stone, fruit and fiber by day. Craft a bow, arrows,',
        'a torch and a lean-to. At night the desert turns cold and the',
        'coyotes come for you — and only firelight holds them back.',
        'Survive 5 nights. Then keep going, if you can.',
        '',
        `Best: ${best.nights} nights · ${best.score} score`,
      ], 'Press Space or click to start', PALETTE.gold);
    } else {
      hidePanel();
      if (screen === SCREEN_PAUSED) {
        showPanel('Paused', ['The coyotes will wait. The cold will not.'], 'Press P to resume', PALETTE.muted);
      } else if (screen === SCREEN_OVER) {
        showPanel('The prairie takes you', [
          `You survived ${state.stats.nights} night${state.stats.nights === 1 ? '' : 's'} · gathered ${state.stats.gathered} · crafted ${state.stats.crafted} · deer taken ${state.stats.deerDown} · coyotes driven off ${state.stats.coyotesDown}`,
          `Score ${state.score} · Best ${best.score}`,
        ], 'Press Space to try again', PALETTE.danger);
      } else if (screen === SCREEN_WIN) {
        showPanel('RESCUED — You survived!', [
          `You survived all ${DAY.winNights} nights — the rescue rider comes at dawn.`,
          `Gathered ${state.stats.gathered} · crafted ${state.stats.crafted} · deer taken ${state.stats.deerDown} · coyotes driven off ${state.stats.coyotesDown} · Score ${state.score}`,
          'Endless mode: the nights keep coming, and the coyotes keep getting faster.',
        ], 'Press Space to keep surviving', PALETTE.good);
      }
    }
    renderer.render(scene, camera);
  }

  /** Aim angle from a screen point: unproject onto the hunter's ground plane. */
  function aimAngle(state, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
    const v = new THREE.Vector3(nx, ny, 0.5).unproject(camera);
    const dir = v.sub(camera.position).normalize();
    const p = state.player;
    const pp = toThree(p.x, p.y);
    if (dir.y >= -0.001) return null;
    const t = (pp.y + 30 - camera.position.y) / dir.y;
    if (t <= 0) return null;
    const hx = camera.position.x + dir.x * t;
    const hz = camera.position.z + dir.z * t;
    const wx = hx + WORLD.width / 2;
    const wy = hz + WORLD.height / 2;
    return Math.atan2(wy - p.y, wx - p.x);
  }

  return { draw, aimAngle };
}
