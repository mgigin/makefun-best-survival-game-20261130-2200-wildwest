// Drawing only: the world's state and the current screen in, pixels out.
// A Three.js deep forest in dappled daylight: a mossy floor with low ferns,
// tall trunks with layered canopies, faint god rays through the leaves, and
// a hunter, deer and coyotes built from plain geometry dressed in
// photographic textures (bark, mossy forest floor, foliage, deer fur).
// The camera is third-person behind the hunter's
// shoulder and closes in over the shoulder when the bow is drawn. The HUD is
// DOM over the canvas, so it stays crisp in screenshots.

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
  renderer.toneMappingExposure = 1.12;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xc9d4bd, 200, 1500);
  // materials captured here so the photographic maps can swap in later
  let groundMat = null; let mossMat = null; let bushMat = null;
  let logMat = null; let trunkMat = null; let canopyMat = null;
  const camera = new THREE.PerspectiveCamera(55, VIEW.width / VIEW.height, 0.5, 3200);

  const timeUniform = { value: 0 };
  let elapsed = 0;
  const clock = new THREE.Clock();

  // ---- sky: gradient dome + sun disc + drifting clouds ----
  const skyUniforms = {
    uTop: { value: new THREE.Color(0x5a8fc0) },
    uHorizon: { value: new THREE.Color(0xd6e2cc) },
    uBottom: { value: new THREE.Color(0x6b7a4a) },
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
  // woven / worn canvas textures for the small materials (flannel, denim,
  // leather, felt, mossy stone) — photographic maps cover the big surfaces
  const leatherTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#7d5c36';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(881);
    for (let i = 0; i < 60; i += 1) {
      g.strokeStyle = `rgba(60, 38, 18, ${0.12 + rnd() * 0.2})`;
      g.lineWidth = 1 + rnd() * 1.5;
      g.beginPath();
      const x = rnd() * w;
      const y = rnd() * h;
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.5) * 30, y + (rnd() - 0.5) * 12);
      g.stroke();
    }
    for (let i = 0; i < 300; i += 1) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,220,170,0.06)';
      g.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
  });
  const feltTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#6b4a2a';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(882);
    for (let i = 0; i < 900; i += 1) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,210,160,0.08)';
      g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5);
    }
  });
  const denimTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#3a3f4a';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(883);
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.lineWidth = 1;
    for (let x = -h; x < w; x += 4) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + h, h);
      g.stroke();
    }
    for (let i = 0; i < 200; i += 1) {
      g.fillStyle = 'rgba(0,0,0,0.08)';
      g.fillRect(rnd() * w, rnd() * h, 2, 1);
    }
  });
  const mossyStoneTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#6f7468';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(884);
    for (let i = 0; i < 60; i += 1) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 6 + rnd() * 22;
      g.fillStyle = rnd() < 0.55 ? 'rgba(74, 94, 56, 0.5)' : 'rgba(138, 143, 122, 0.4)';
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 300; i += 1) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.07)';
      g.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
  });
  mossyStoneTex.wrapS = THREE.RepeatWrapping;
  mossyStoneTex.wrapT = THREE.RepeatWrapping;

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
  const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x5a6b3a, 0.85);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8fa8d8, 0);
  moon.position.set(-300, 500, -200);
  scene.add(moon);
  scene.add(moon.target);

  // ---- terrain: displaced plane with a painted forest-floor texture ----
  const groundTex = canvasTexture(1024, 640, (g, w, h) => {
    g.fillStyle = '#46522f';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(777);
    for (let i = 0; i < 2600; i += 1) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 3 + rnd() * 26;
      const c = rnd();
      g.fillStyle = c < 0.3 ? 'rgba(122, 92, 46, 0.22)' : c < 0.55 ? 'rgba(90, 70, 40, 0.24)' : c < 0.8 ? 'rgba(47, 61, 34, 0.22)' : 'rgba(77, 107, 47, 0.16)';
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
    groundMat = new THREE.MeshStandardMaterial({ map: groundTex, bumpMap: groundTex, bumpScale: 0.4, roughness: 1, metalness: 0 });
    const ground = new THREE.Mesh(geo, groundMat);
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // ---- forest floor: low ferns + moss patches (NO tall spiky grass tufts) ----
  // A fern is a rosette of arching fronds, calf-high at most: each frond is a
  // bent plane, six of them per fern, so the shape reads as a fern and never
  // as a spike. Nothing on the floor rises above the hunter's knee.
  const frondGeo = new THREE.PlaneGeometry(8, 11, 1, 4);
  {
    const fp = frondGeo.attributes.position;
    for (let i = 0; i < fp.count; i += 1) {
      const t = (fp.getY(i) + 5.5) / 11; // 0 at the base, 1 at the tip
      fp.setZ(i, -t * t * 6); // arch outward
      fp.setX(i, fp.getX(i) * (1 - t * 0.45)); // taper toward the tip
    }
    frondGeo.computeVertexNormals();
  }
  const fernMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, side: THREE.DoubleSide, map: grainTex });
  const fernLeafMat = new THREE.MeshStandardMaterial({ color: 0x4d6b2f, roughness: 1, side: THREE.DoubleSide, map: grainTex });
  const FERN_COUNT = 240;
  const FRONDS_PER_FERN = 6;
  const ferns = new THREE.InstancedMesh(frondGeo, fernMat, FERN_COUNT * FRONDS_PER_FERN);
  {
    const rnd = mulberry(4242);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let idx = 0;
    for (let i = 0; i < FERN_COUNT; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      const s = 0.6 + rnd() * 0.35;
      for (let k = 0; k < FRONDS_PER_FERN; k += 1) {
        const a = (k / FRONDS_PER_FERN) * Math.PI * 2 + rnd() * 0.5;
        dummy.position.set(p.x + Math.cos(a) * 3, p.y + 6 * s, p.z + Math.sin(a) * 3);
        dummy.rotation.set(-0.55, a, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        ferns.setMatrixAt(idx, dummy.matrix);
        col.setHSL(0.26 + rnd() * 0.04, 0.35 + rnd() * 0.15, 0.5 + rnd() * 0.12);
        ferns.setColorAt(idx, col);
        idx += 1;
      }
    }
    ferns.count = idx;
  }
  ferns.receiveShadow = true;
  scene.add(ferns);

  // moss: flat dark blotches hugging the ground
  const mossTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#3d5230';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(5150);
    for (let i = 0; i < 240; i += 1) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 4 + rnd() * 16;
      g.fillStyle = rnd() < 0.5 ? 'rgba(47, 61, 34, 0.35)' : 'rgba(77, 107, 47, 0.30)';
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  });
  const moss = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 12),
    (mossMat = new THREE.MeshStandardMaterial({ map: mossTex, roughness: 1 })),
    120,
  );
  {
    const rnd = mulberry(7777);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    for (let i = 0; i < 120; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      dummy.position.set(p.x, p.y + 0.4, p.z);
      dummy.rotation.set(-Math.PI / 2, 0, rnd() * Math.PI);
      const s = 12 + rnd() * 18;
      dummy.scale.set(s, s * 0.7, 1);
      dummy.updateMatrix();
      moss.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.26 + rnd() * 0.03, 0.3 + rnd() * 0.15, 0.5 + rnd() * 0.12);
      moss.setColorAt(i, col);
    }
  }
  moss.receiveShadow = true;
  scene.add(moss);

  // ---- leafy forest bushes: low dense leaf clusters, never balls on sticks ----
  // Each bush is 4 flattened leaf blobs hugging the ground (total height ~14,
  // below the hunter's knee). Kept clear of the player, deer, fires and
  // carcasses every frame so they never sit on a sightline.
  const BUSH_COUNT = 70;
  const bushMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(10, 8, 6),
    (bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, map: grainTex })),
    BUSH_COUNT * 4,
  );
  const bushBase = [];
  {
    const rnd = mulberry(99);
    const cols = [new THREE.Color(0x7a8a66), new THREE.Color(0x8a9a72)];
    for (let i = 0; i < BUSH_COUNT; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      const blobs = [];
      for (let b = 0; b < 4; b += 1) {
        blobs.push({
          dx: (rnd() - 0.5) * 14,
          dy: 5 + rnd() * 5,
          dz: (rnd() - 0.5) * 14,
          s: 0.8 + rnd() * 0.5,
          color: cols[Math.floor(rnd() * 2)],
        });
      }
      bushBase.push({ x: p.x, y: p.y, z: p.z, blobs });
    }
    // colours are set once; only the matrices move when a bush is cleared
    for (let i = 0; i < BUSH_COUNT; i += 1) {
      for (let b = 0; b < 4; b += 1) bushMesh.setColorAt(i * 4 + b, bushBase[i].blobs[b].color);
    }
  }
  bushMesh.castShadow = true;
  bushMesh.receiveShadow = true;
  scene.add(bushMesh);

  // ---- fallen logs: mossy trunks lying on the forest floor ----
  const logMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(4.5, 5.5, 70, 7),
    (logMat = new THREE.MeshStandardMaterial({ color: 0x3d2c1e, roughness: 1, map: grainTex })),
    36,
  );
  {
    const rnd = mulberry(313);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 36; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      dummy.position.set(p.x, p.y + 5, p.z);
      dummy.rotation.set(0, rnd() * Math.PI, Math.PI / 2);
      dummy.scale.set(0.8 + rnd() * 0.5, 1, 0.8 + rnd() * 0.5);
      dummy.updateMatrix();
      logMesh.setMatrixAt(i, dummy.matrix);
    }
  }
  logMesh.castShadow = true;
  logMesh.receiveShadow = true;
  scene.add(logMesh);

  const rockMesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(14, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, map: mossyStoneTex }),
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
    const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x4a5a3a, roughness: 1, flatShading: true });
    const rnd = mulberry(7);
    for (let i = 0; i < 9; i += 1) {
      const ridge = new THREE.Mesh(new THREE.ConeGeometry(320 + rnd() * 200, 25 + rnd() * 20, 7), ridgeMat);
      const a = (i / 9) * Math.PI * 2;
      ridge.position.set(Math.cos(a) * 1650, 5, Math.sin(a) * 1650);
      ridge.rotation.y = rnd() * Math.PI;
      scene.add(ridge);
    }
  }

  // ---- the forest itself: tall trunks + layered canopies, kept clear of the subject ----
  // 300 trees, deterministic. Every frame the trunks and canopies within
  // ~200 of the player, a deer, a fire or a carcass are scaled to zero, so
  // the frame always has an open clearing around the action while the forest
  // closes in behind it.
  const FOREST_COUNT = 300;
  const forestBase = [];
  const trunkMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(4.5, 7.5, 150, 7),
    (trunkMat = new THREE.MeshStandardMaterial({ color: 0x3d2c1e, roughness: 1, map: grainTex })),
    FOREST_COUNT,
  );
  const canopyMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 8, 6),
    (canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, map: grainTex })),
    FOREST_COUNT * 3,
  );
  {
    const rnd = mulberry(2024);
    const canopyCols = [new THREE.Color(0x8a9a72), new THREE.Color(0x9aaa80), new THREE.Color(0x7a8a66)];
    for (let i = 0; i < FOREST_COUNT; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      const trunkSy = 0.8 + rnd() * 0.5;
      const trunkS = 0.8 + rnd() * 0.4;
      const top = p.y + 150 * trunkSy;
      const blobs = [];
      for (let b = 0; b < 3; b += 1) {
        blobs.push({
          dx: (rnd() - 0.5) * 36,
          dy: top - 18 + b * 16 + rnd() * 8,
          dz: (rnd() - 0.5) * 36,
          sx: 26 + rnd() * 10,
          sy: 13 + rnd() * 6,
          sz: 24 + rnd() * 10,
          color: canopyCols[Math.floor(rnd() * 3)],
        });
      }
      forestBase.push({
        x: p.x, y: p.y, z: p.z, trunkSy, trunkS, blobs,
        branches: [{ a: rnd() * Math.PI * 2, h: 92 + rnd() * 12 }, { a: rnd() * Math.PI * 2, h: 118 + rnd() * 14 }],
      });
      for (let b = 0; b < 3; b += 1) canopyMesh.setColorAt(i * 3 + b, blobs[b].color);
    }
    canopyMesh.instanceColor.needsUpdate = true;
  }
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  canopyMesh.castShadow = true;
  scene.add(trunkMesh);
  scene.add(canopyMesh);

  // ---- god rays: faint warm shafts falling through the canopy gaps ----
  const shaftTex = canvasTexture(64, 256, (g, w, h) => {
    const v = g.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, 'rgba(255,244,200,0)');
    v.addColorStop(0.45, 'rgba(255,244,200,0.85)');
    v.addColorStop(1, 'rgba(255,244,200,0)');
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';
    const hz = g.createLinearGradient(0, 0, w, 0);
    hz.addColorStop(0, 'rgba(0,0,0,0)');
    hz.addColorStop(0.5, 'rgba(0,0,0,1)');
    hz.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hz;
    g.fillRect(0, 0, w, h);
  });
  const shaftGeo = new THREE.PlaneGeometry(52, 260);
  shaftGeo.rotateX(-0.42);
  const shaftMat = new THREE.MeshBasicMaterial({ map: shaftTex, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const shafts = [];
  {
    const rnd = mulberry(606);
    for (let i = 0; i < 12; i += 1) {
      const m = new THREE.Mesh(shaftGeo, shaftMat);
      const a = rnd() * Math.PI * 2;
      const r = 70 + rnd() * 110;
      m.userData.dx = Math.cos(a) * r;
      m.userData.dz = Math.sin(a) * r;
      scene.add(m);
      shafts.push(m);
    }
  }
  function syncShafts(state) {
    const vis = phaseOf(state.time).name !== 'night';
    const pp = toThree(state.player.x, state.player.y);
    const camA = Math.atan2(camera.position.x - pp.x, camera.position.z - pp.z);
    for (const s of shafts) {
      s.visible = vis;
      s.position.set(pp.x + s.userData.dx, pp.y + 120, pp.z + s.userData.dz);
      s.rotation.y = camA;
    }
  }

  const _dummy = new THREE.Object3D();
  // branches on the trunks: two angled limbs per tree, cleared with the trunk
  const branchMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1.6, 3.4, 46, 6),
    trunkMat,
    FOREST_COUNT * 2,
  );
  function setBranch(i, b, ok) {
    const t = forestBase[i];
    const br = t.branches[b];
    _dummy.position.set(t.x + Math.cos(br.a) * 8, t.y + br.h * t.trunkSy, t.z + Math.sin(br.a) * 8);
    _dummy.rotation.set(Math.cos(br.a) * 0.9, 0, Math.sin(br.a) * 0.9);
    _dummy.scale.set(ok ? t.trunkS : 0, ok ? t.trunkSy : 0, ok ? t.trunkS : 0);
    _dummy.updateMatrix();
    branchMesh.setMatrixAt(i * 2 + b, _dummy.matrix);
  }
  for (let i = 0; i < forestBase.length; i += 1) {
    for (let b = 0; b < 2; b += 1) setBranch(i, b, true);
  }
  branchMesh.castShadow = true;
  scene.add(branchMesh);
  function syncForest(state) {
    const spots = [];
    const pp = toThree(state.player.x, state.player.y);
    spots.push([pp.x, pp.z, 200]);
    for (const d of state.deer) { const q = toThree(d.x, d.y); spots.push([q.x, q.z, 200]); }
    for (const f of state.fires) { const q = toThree(f.x, f.y); spots.push([q.x, q.z, 220]); }
    for (const c of state.carcasses) { const q = toThree(c.x, c.y); spots.push([q.x, q.z, 150]); }
    const clear = (x, z) => {
      for (const s of spots) {
        const dx = x - s[0];
        const dz = z - s[1];
        if (dx * dx + dz * dz < s[2] * s[2]) return false;
      }
      return true;
    };
    for (let i = 0; i < forestBase.length; i += 1) {
      const t = forestBase[i];
      const ok = clear(t.x, t.z);
      _dummy.position.set(t.x, t.y + 75 * t.trunkSy, t.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(ok ? t.trunkS : 0, ok ? t.trunkSy : 0, ok ? t.trunkS : 0);
      _dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, _dummy.matrix);
      for (let b = 0; b < 3; b += 1) {
        const bl = t.blobs[b];
        _dummy.position.set(t.x + bl.dx, bl.dy, t.z + bl.dz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(ok ? bl.sx : 0, ok ? bl.sy : 0, ok ? bl.sz : 0);
        _dummy.updateMatrix();
        canopyMesh.setMatrixAt(i * 3 + b, _dummy.matrix);
      }
    }
    for (let i = 0; i < forestBase.length; i += 1) {
      const ok = clear(forestBase[i].x, forestBase[i].z);
      for (let b = 0; b < 2; b += 1) setBranch(i, b, ok);
    }
    branchMesh.instanceMatrix.needsUpdate = true;
    trunkMesh.instanceMatrix.needsUpdate = true;
    canopyMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < bushBase.length; i += 1) {
      const b = bushBase[i];
      const ok = clear(b.x, b.z);
      for (let k = 0; k < 4; k += 1) {
        const bl = b.blobs[k];
        _dummy.position.set(b.x + bl.dx, b.y + bl.dy, b.z + bl.dz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(ok ? bl.s * 1.2 : 0, ok ? bl.s * 0.55 : 0, ok ? bl.s * 1.2 : 0);
        _dummy.updateMatrix();
        bushMesh.setMatrixAt(i * 4 + k, _dummy.matrix);
      }
    }
    bushMesh.instanceMatrix.needsUpdate = true;
  }

  // ---- materials shared by creatures ----
  const M = {
    skin: new THREE.MeshStandardMaterial({ color: 0xd9a986, roughness: 0.85, map: grainTex }),
    shirt: null, // plaid canvas texture below
    pants: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, map: denimTex }),
    boot: new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 0.9, map: grainTex }),
    hat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, map: feltTex }),
    leather: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, map: leatherTex }),
    bowWood: new THREE.MeshStandardMaterial({ color: 0x5d4126, roughness: 0.85, map: grainTex }),
    deerCoat: new THREE.MeshStandardMaterial({ color: 0xa97e4e, roughness: 1, map: grainTex }),
    deerBelly: new THREE.MeshStandardMaterial({ color: 0xd9c39a, roughness: 1, map: grainTex }),
    deerDark: new THREE.MeshStandardMaterial({ color: 0x7d6242, roughness: 1, map: grainTex }),
    antler: new THREE.MeshStandardMaterial({ color: 0x8a6f4d, roughness: 1, map: grainTex }),
    coyote: new THREE.MeshStandardMaterial({ color: 0x8a7a63, roughness: 1, map: grainTex }),
    coyoteDark: new THREE.MeshStandardMaterial({ color: 0x5e5346, roughness: 1, map: grainTex }),
    eyeRed: new THREE.MeshStandardMaterial({ color: 0xff5a4e, emissive: 0xcc2211, emissiveIntensity: 1.4 }),
    bark: new THREE.MeshStandardMaterial({ color: 0x3d2c1e, roughness: 1, map: grainTex }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x3d5230, roughness: 1, flatShading: true, map: grainTex }),
    leaf2: new THREE.MeshStandardMaterial({ color: 0x4a5e38, roughness: 1, flatShading: true, map: grainTex }),
    fruit: new THREE.MeshStandardMaterial({ color: 0xc94f6d, roughness: 0.7 }),
    yucca: new THREE.MeshStandardMaterial({ color: 0x4d6b2f, roughness: 1 }),
    stone: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, map: mossyStoneTex }),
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
      // woven thread: fine horizontal + vertical fibres over the plaid
      for (let y = 0; y < h; y += 2) {
        g.fillStyle = 'rgba(0,0,0,0.05)';
        g.fillRect(0, y, w, 1);
      }
      for (let x = 0; x < w; x += 2) {
        g.fillStyle = 'rgba(255,255,255,0.04)';
        g.fillRect(x, 0, 1, h);
      }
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
    // leather belt at the waist
    add(new THREE.Mesh(new THREE.BoxGeometry(26, 4, 15), M.leather), 0, 32, 0);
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
    const head = add(new THREE.Mesh(new THREE.SphereGeometry(7.2, 20, 14), M.skin), 0, 66.5, 0);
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
    const body = add(new THREE.Mesh(new THREE.SphereGeometry(16, 20, 14), M.deerCoat), 0, 36, 0);
    body.scale.set(0.95, 0.88, 2.0);
    const belly = add(new THREE.Mesh(new THREE.SphereGeometry(13, 16, 12), M.deerBelly), 0, 30, 0);
    belly.scale.set(0.9, 0.8, 1.7);
    const neck = add(new THREE.Mesh(new THREE.CylinderGeometry(6.5, 8, 24, 10), M.deerCoat), 0, 52, 24);
    neck.rotation.x = 0.7;
    const head = add(new THREE.Mesh(new THREE.SphereGeometry(9, 12, 10), M.deerCoat), 0, 62, 34);
    head.scale.set(0.62, 0.62, 1.0);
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
    // pale rump patch (whitetail flash) on the rear
    const rump = add(new THREE.Mesh(new THREE.SphereGeometry(6, 10, 8), M.deerBelly), 0, 40, -28);
    rump.scale.set(0.9, 1.1, 0.5);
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
  // flame: a painted teardrop gradient (white-hot core to orange tongue)
  const flameTex = canvasTexture(128, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const grad = g.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0, 'rgba(255, 90, 0, 0.95)');
    grad.addColorStop(0.35, 'rgba(255, 150, 20, 0.95)');
    grad.addColorStop(0.65, 'rgba(255, 210, 90, 0.97)');
    grad.addColorStop(0.9, 'rgba(255, 245, 180, 0.98)');
    grad.addColorStop(1, 'rgba(255, 255, 230, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(w / 2, 4);
    g.bezierCurveTo(w * 0.92, h * 0.35, w * 0.86, h * 0.72, w / 2, h);
    g.bezierCurveTo(w * 0.14, h * 0.72, w * 0.08, h * 0.35, w / 2, 4);
    g.fill();
  });
  // ember glow pooling on the ground under the fire
  const emberTex = canvasTexture(128, 128, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255,140,40,0.85)');
    grad.addColorStop(0.5, 'rgba(255,90,20,0.35)');
    grad.addColorStop(1, 'rgba(255,60,10,0)');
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
    // flame: crossed planes with the painted teardrop gradient (no more cones)
    const flameMat = new THREE.MeshBasicMaterial({ map: flameTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const flameOuter = new THREE.Group();
    for (const ry of [0, Math.PI / 2]) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(22, 34), flameMat);
      plane.rotation.y = ry;
      flameOuter.add(plane);
    }
    flameOuter.position.y = 17;
    g.add(flameOuter);
    const flameInner = new THREE.Group();
    for (const ry of [Math.PI / 4, (3 * Math.PI) / 4]) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(12, 20), flameMat);
      plane.rotation.y = ry;
      flameInner.add(plane);
    }
    flameInner.position.y = 12;
    g.add(flameInner);
    // warm ember glow pooling on the ground under the fire
    const ember = new THREE.Mesh(new THREE.CircleGeometry(60, 24), new THREE.MeshBasicMaterial({ map: emberTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    ember.rotation.x = -Math.PI / 2;
    ember.position.y = 1.5;
    g.add(ember);
    const light = new THREE.PointLight(0xff8c2e, 2400, 600, 1.8);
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
      const r = new THREE.Mesh(new THREE.IcosahedronGeometry(12, 1), M.stone);
      r.position.y = 6;
      r.scale.set(1.3, 0.7, 1.1);
      r.castShadow = true;
      g.add(r);
    } else if (kind === KIND_PRICKLY) {
      // a forest berry bush: low leafy mound with red berries, not a cactus
      for (let i = 0; i < 5; i += 1) {
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(8, 8, 6), i % 2 === 0 ? M.leaf : M.leaf2);
        leaf.position.set((i - 2) * 7, 5 + (i % 2) * 4, ((i * 7) % 13) - 6);
        leaf.scale.set(1.2, 0.55, 1.1);
        leaf.castShadow = true;
        g.add(leaf);
        if (i % 2 === 0) {
          const fr = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 6), M.fruit);
          fr.position.set((i - 2) * 7, 11 + (i % 2) * 4, ((i * 7) % 13) - 6);
          g.add(fr);
        }
      }
    } else {
      // a small fern clump: the same arching fronds as the forest floor
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        const frond = new THREE.Mesh(frondGeo, fernLeafMat);
        frond.position.set(Math.cos(a) * 3, 6, Math.sin(a) * 3);
        frond.rotation.set(-0.55, a, 0);
        frond.castShadow = true;
        g.add(frond);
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
  const cDay = new THREE.Color(0xc9d4bd);
  const cDusk = new THREE.Color(0xe8b48a);
  const cNight = new THREE.Color(0x0e1626);
  const skyDay = { top: new THREE.Color(0x5a8fc0), hor: new THREE.Color(0xd6e2cc), bot: new THREE.Color(0x6b7a4a) };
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
    hemi.intensity = 0.85 - dark * 0.30;
    moon.intensity = phase.name === 'night' ? 1.0 : 0;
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
      u.light.intensity = 2400 * flick;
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

  /** Paint one frame: the forest through the camera, then the HUD. */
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
    syncForest(state);
    syncShafts(state);
    syncDeer(state, delta);
    syncCoyotes(state, delta);
    syncFires(state);
    syncArrows(state);
    syncTracks(state);
    syncShelters(state);
    updateHud(state, screen);
    if (screen === SCREEN_TITLE) {
      showPanel('WILD WEST HUNT', [
        'A survival hunt in the deep forest. Track deer through the pines,',
        'draw your bow and take the shot — then cook the venison at your fire.',
        'Gather wood, stone, fruit and fiber by day. Craft a bow, arrows,',
        'a torch and a lean-to. At night the forest turns cold and the',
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
        showPanel('The forest takes you', [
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

  // ---- photographic textures: generated photo maps over the procedural base ----
  // Each photo swaps in when it arrives; a failed photo keeps its fallback,
  // and `ready` settles once every load has finished or failed (5 s cap).
  const photoLoads = [];
  function loadPhoto(url, apply) {
    photoLoads.push(new Promise((resolve) => {
      new THREE.TextureLoader().load(url, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.MirroredRepeatWrapping;
        tex.wrapT = THREE.MirroredRepeatWrapping;
        tex.anisotropy = 4;
        try { apply(tex); } catch { /* keep the procedural fallback */ }
        resolve();
      }, undefined, () => resolve());
    }));
  }
  loadPhoto('textures/floor.jpg', (tex) => {
    tex.repeat.set(9, 5.4);
    groundMat.map = tex;
    groundMat.bumpMap = tex;
    groundMat.bumpScale = 0.5;
    groundMat.color.setHex(0xffffff);
    groundMat.needsUpdate = true;
    const mossPhoto = tex.clone();
    mossPhoto.repeat.set(1, 1);
    mossPhoto.needsUpdate = true;
    mossMat.map = mossPhoto;
    mossMat.color.setHex(0xffffff);
    mossMat.needsUpdate = true;
  });
  loadPhoto('textures/bark.jpg', (tex) => {
    tex.repeat.set(2, 5);
    for (const mat of [M.bark, trunkMat, logMat]) {
      mat.map = tex;
      mat.bumpMap = tex;
      mat.bumpScale = 0.4;
      mat.color.setHex(0xffffff);
      mat.needsUpdate = true;
    }
  });
  loadPhoto('textures/foliage.jpg', (tex) => {
    tex.repeat.set(2, 1);
    for (const mat of [canopyMat, bushMat, M.leaf, M.leaf2, fernMat, fernLeafMat]) {
      mat.map = tex;
      mat.bumpMap = tex;
      mat.bumpScale = 0.25;
      mat.color.setHex(0xffffff);
      mat.needsUpdate = true;
    }
  });
  loadPhoto('textures/fur.jpg', (tex) => {
    tex.repeat.set(1, 1);
    M.deerCoat.map = tex;
    M.deerCoat.bumpMap = tex;
    M.deerCoat.bumpScale = 0.25;
    M.deerCoat.color.setHex(0xffffff);
    M.deerCoat.needsUpdate = true;
    const bellyFur = tex.clone();
    bellyFur.repeat.set(1, 1);
    bellyFur.needsUpdate = true;
    M.deerBelly.map = bellyFur;
    M.deerBelly.bumpMap = bellyFur;
    M.deerBelly.bumpScale = 0.25;
    M.deerBelly.needsUpdate = true;
  });
  const ready = Promise.race([
    Promise.all(photoLoads),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);

  return { draw, aimAngle, ready };
}
