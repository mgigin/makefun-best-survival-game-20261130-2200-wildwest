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

/** Normal map from a photo: Sobel on luminance, downscaled for speed. The
 * relief this adds is what makes bark, floor and fur catch the light
 * instead of reading as a flat print. Runs once per photo, at load; the
 * green channel follows the OpenGL convention (up in texture space). */
function normalMapFromImage(img, strength, rx, ry) {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const w = Math.min(srcW, 512);
  const h = Math.max(1, Math.round((w * srcH) / srcW));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, w, h);
  const src = g.getImageData(0, 0, w, h).data;
  const out = g.createImageData(w, h);
  const dst = out.data;
  const lum = (x, y) => {
    const xx = (x + w) % w;
    const yy = (y + h) % h;
    const i = (yy * w + xx) * 4;
    return (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
  };
  const s = strength || 1.6;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = (lum(x + 1, y) - lum(x - 1, y)) * s;
      const dy = (lum(x, y + 1) - lum(x, y - 1)) * s;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * w + x) * 4;
      dst[i] = (-dx * inv * 0.5 + 0.5) * 255;
      dst[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      dst[i + 2] = (inv * 0.5 + 0.5) * 255;
      dst[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.repeat.set(rx || 1, ry || 1);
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
  scene.fog = new THREE.Fog(0xc9d4bd, 170, 1350);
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

  // ---- stars: a faint dome of points, visible only at night ----
  const starGeo = new THREE.BufferGeometry();
  {
    const rnd = mulberry(424242);
    const pos = new Float32Array(900 * 3);
    for (let i = 0; i < 900; i += 1) {
      const a = rnd() * Math.PI * 2;
      const e = 0.12 + rnd() * 1.4; // above the horizon
      const r = 1450;
      pos[i * 3] = Math.cos(a) * Math.cos(e) * r;
      pos[i * 3 + 1] = Math.sin(e) * r;
      pos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  }
  const starMat = new THREE.PointsMaterial({ color: 0xdfe8ff, size: 3.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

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
    g.fillStyle = '#4a5a6e';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(883);
    g.strokeStyle = 'rgba(255,255,255,0.09)';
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
  const sun = new THREE.DirectionalLight(0xffdf9e, 2.75);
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
    g.fillStyle = '#4a5a35';
    g.fillRect(0, 0, w, h);
    const rnd = mulberry(777);
    for (let i = 0; i < 1400; i += 1) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 8 + rnd() * 38;
      const c = rnd();
      g.fillStyle = c < 0.3 ? 'rgba(90, 70, 40, 0.18)' : c < 0.55 ? 'rgba(60, 78, 40, 0.16)' : c < 0.8 ? 'rgba(47, 61, 34, 0.16)' : 'rgba(77, 107, 47, 0.12)';
      g.beginPath();
      g.ellipse(x, y, r, r * 0.6, rnd() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 400; i += 1) {
      g.fillStyle = 'rgba(60, 45, 30, 0.20)';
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
  const frondGeo = new THREE.PlaneGeometry(10, 12, 1, 4);
  {
    const fp = frondGeo.attributes.position;
    for (let i = 0; i < fp.count; i += 1) {
      const t = (fp.getY(i) + 6) / 12; // 0 at the base, 1 at the tip
      fp.setZ(i, -t * t * 6); // arch outward
      fp.setX(i, fp.getX(i) * (1 - t * 0.45)); // taper toward the tip
    }
    frondGeo.computeVertexNormals();
  }
  const fernMat = new THREE.MeshStandardMaterial({ color: 0x4d7a35, roughness: 1, side: THREE.DoubleSide, map: grainTex });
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
        col.setHSL(0.26 + rnd() * 0.04, 0.5 + rnd() * 0.15, 0.42 + rnd() * 0.10);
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
  // a gentle S-curve in the shared trunk geometry, so no two trunks read as
  // identical poles (each instance also gets its own y-rotation below)
  const trunkGeo = new THREE.CylinderGeometry(4.5, 7.5, 150, 7);
  {
    const tp = trunkGeo.attributes.position;
    for (let i = 0; i < tp.count; i += 1) {
      const y = tp.getY(i);
      tp.setX(i, tp.getX(i) + Math.sin(((y + 75) / 150) * Math.PI) * 2.5);
    }
    trunkGeo.computeVertexNormals();
  }
  const trunkMesh = new THREE.InstancedMesh(
    trunkGeo,
    (trunkMat = new THREE.MeshStandardMaterial({ color: 0x3d2c1e, roughness: 1, map: grainTex })),
    FOREST_COUNT,
  );
  const canopyMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 8, 6),
    (canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, map: grainTex })),
    FOREST_COUNT * 5,
  );
  {
    const rnd = mulberry(2024);
    const canopyCols = [new THREE.Color(0x8a9a72), new THREE.Color(0x9aaa80), new THREE.Color(0x7a8a66), new THREE.Color(0x6a7a56), new THREE.Color(0xa8b888)];
    for (let i = 0; i < FOREST_COUNT; i += 1) {
      const wx = 40 + rnd() * (WORLD.width - 80);
      const wy = 40 + rnd() * (WORLD.height - 80);
      const p = toThree(wx, wy);
      const trunkSy = 0.8 + rnd() * 0.5;
      const trunkS = 0.8 + rnd() * 0.4;
      const top = p.y + 150 * trunkSy;
      const blobs = [];
      for (let b = 0; b < 5; b += 1) {
        blobs.push({
          dx: (rnd() - 0.5) * 40,
          dy: top - 26 + b * 12 + rnd() * 8,
          dz: (rnd() - 0.5) * 40,
          sx: 22 + rnd() * 12,
          sy: 14 + rnd() * 8,
          sz: 20 + rnd() * 12,
          color: canopyCols[Math.floor(rnd() * 5)],
        });
      }
      forestBase.push({
        x: p.x, y: p.y, z: p.z, trunkSy, trunkS, blobs,
        rotY: rnd() * Math.PI * 2,
        branches: [
          { a: rnd() * Math.PI * 2, h: 82 + rnd() * 12 },
          { a: rnd() * Math.PI * 2, h: 108 + rnd() * 14 },
          { a: rnd() * Math.PI * 2, h: 130 + rnd() * 12 },
        ],
      });
      for (let b = 0; b < 5; b += 1) canopyMesh.setColorAt(i * 5 + b, blobs[b].color);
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
  const shaftGeo = new THREE.PlaneGeometry(72, 280);
  shaftGeo.rotateX(-0.42);
  const shaftMat = new THREE.MeshBasicMaterial({ map: shaftTex, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const shafts = [];
  {
    const rnd = mulberry(606);
    for (let i = 0; i < 20; i += 1) {
      const m = new THREE.Mesh(shaftGeo, shaftMat);
      const a = rnd() * Math.PI * 2;
      const r = 70 + rnd() * 110;
      m.userData.dx = Math.cos(a) * r;
      m.userData.dz = Math.sin(a) * r;
      m.scale.set(0.7 + rnd() * 0.8, 1, 1);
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

  // ---- light pools: soft sun patches on the forest floor ----
  // The floor photo is even-toned, so these warm decals break the flat
  // light and give the ground depth. They sit just above the terrain
  // around the player and fade out at dusk, gone at night.
  const poolTex = canvasTexture(128, 128, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255, 240, 190, 0.9)');
    grad.addColorStop(0.45, 'rgba(255, 235, 170, 0.45)');
    grad.addColorStop(0.75, 'rgba(255, 235, 170, 0.12)');
    grad.addColorStop(1, 'rgba(255, 235, 170, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
  const POOLS = [[60, 40, 55], [-90, 20, 70], [30, -80, 48], [-40, -60, 62], [110, -30, 44], [-120, -70, 58], [80, 90, 50], [-20, 110, 66]];
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false });
  const poolMesh = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20), poolMat, POOLS.length);
  poolMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(poolMesh);
  function syncLightPools(state) {
    const phase = phaseOf(state.time);
    const vis = phase.name !== 'night';
    poolMat.opacity = phase.name === 'dusk' ? 0.05 : 0.07;
    for (let i = 0; i < POOLS.length; i += 1) {
      const [dx, dz, r] = POOLS[i];
      const q = toThree(state.player.x + dx, state.player.y + dz);
      _dummy.position.set(q.x, q.y + 0.5, q.z);
      _dummy.rotation.set(-Math.PI / 2, 0, 0);
      _dummy.scale.set(vis ? r : 0, vis ? r * 0.7 : 0, 1);
      _dummy.updateMatrix();
      poolMesh.setMatrixAt(i, _dummy.matrix);
    }
    poolMesh.instanceMatrix.needsUpdate = true;
  }

  const _dummy = new THREE.Object3D();
  // branches on the trunks: two angled limbs per tree, cleared with the trunk
  const branchMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1.6, 3.4, 46, 6),
    trunkMat,
    FOREST_COUNT * 3,
  );
  function setBranch(i, b, ok) {
    const t = forestBase[i];
    const br = t.branches[b];
    _dummy.position.set(t.x + Math.cos(br.a) * 8, t.y + br.h * t.trunkSy, t.z + Math.sin(br.a) * 8);
    _dummy.rotation.set(Math.cos(br.a) * 0.9, 0, Math.sin(br.a) * 0.9);
    _dummy.scale.set(ok ? t.trunkS : 0, ok ? t.trunkSy : 0, ok ? t.trunkS : 0);
    _dummy.updateMatrix();
    branchMesh.setMatrixAt(i * 3 + b, _dummy.matrix);
  }
  for (let i = 0; i < forestBase.length; i += 1) {
    for (let b = 0; b < 3; b += 1) setBranch(i, b, true);
  }
  branchMesh.castShadow = true;
  scene.add(branchMesh);

  // ---- per-tree bark tints: the same photo, four warm/cool/grey reads ----
  {
    const rnd = mulberry(6060);
    const tints = [new THREE.Color(0xffffff), new THREE.Color(0xefe4d2), new THREE.Color(0xdde2cc), new THREE.Color(0xe8d8c0)];
    for (let i = 0; i < FOREST_COUNT; i += 1) {
      const t = tints[Math.floor(rnd() * tints.length)];
      trunkMesh.setColorAt(i, t);
      for (let b = 0; b < 3; b += 1) branchMesh.setColorAt(i * 3 + b, t);
    }
    trunkMesh.instanceColor.needsUpdate = true;
    branchMesh.instanceColor.needsUpdate = true;
    for (let i = 0; i < 36; i += 1) logMesh.setColorAt(i, tints[Math.floor(rnd() * tints.length)]);
    logMesh.instanceColor.needsUpdate = true;
  }

  // ---- individual leaves on the canopy rims: without them the blobs read
  // as smooth balls on sticks. Each card is a small cluster of pointed
  // leaves on a transparent card, stuck to the outside of a canopy blob
  // so the silhouette breaks up — especially on the trees near the camera.
  const leafCardTex = canvasTexture(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const rnd = mulberry(7777);
    const greens = ['#5a7a3a', '#6b8a42', '#4a6a30', '#7a9a50', '#557233'];
    for (let i = 0; i < 5; i += 1) {
      const cx = 22 + rnd() * (w - 44);
      const cy = 22 + rnd() * (h - 44);
      const len = 34 + rnd() * 22;
      const wid = 14 + rnd() * 8;
      const a = rnd() * Math.PI * 2;
      g.save();
      g.translate(cx, cy);
      g.rotate(a);
      g.fillStyle = greens[i % greens.length];
      g.beginPath();
      g.moveTo(0, -len / 2);
      g.quadraticCurveTo(wid / 2, -len * 0.15, wid * 0.32, len * 0.2);
      g.quadraticCurveTo(wid * 0.28, len * 0.42, 0, len / 2);
      g.quadraticCurveTo(-wid * 0.28, len * 0.42, -wid * 0.32, len * 0.2);
      g.quadraticCurveTo(-wid / 2, -len * 0.15, 0, -len / 2);
      g.fill();
      g.strokeStyle = 'rgba(30, 50, 20, 0.45)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(0, -len / 2 + 2);
      g.lineTo(0, len / 2 - 2);
      g.stroke();
      g.restore();
    }
  });
  const LEAF_CARDS_PER_BLOB = 6;
  const leafCardMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(28, 20),
    new THREE.MeshStandardMaterial({ map: leafCardTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1 }),
    FOREST_COUNT * 5 * LEAF_CARDS_PER_BLOB,
  );
  leafCardMesh.receiveShadow = true;
  leafCardMesh.frustumCulled = false;
  scene.add(leafCardMesh);
  const leafCardBase = [];
  const leafCardTree = [];
  {
    const rnd = mulberry(31337);
    const ld = new THREE.Object3D();
    const cols = [new THREE.Color(0xffffff), new THREE.Color(0xe8f0d0), new THREE.Color(0xd0e0b8), new THREE.Color(0xc8d8a8)];
    let idx = 0;
    for (let i = 0; i < FOREST_COUNT; i += 1) {
      const t = forestBase[i];
      for (let b = 0; b < 5; b += 1) {
        const bl = t.blobs[b];
        for (let k = 0; k < LEAF_CARDS_PER_BLOB; k += 1) {
          // a point on the blob ellipsoid, biased to the lower half the
          // camera actually sees from the ground
          let ux = rnd() * 2 - 1;
          let uy = rnd() * 2 - 1;
          let uz = rnd() * 2 - 1;
          const ul = Math.hypot(ux, uy, uz) || 1;
          ux /= ul; uy /= ul; uz /= ul;
          if (uy > 0.4) uy = 0.4 - rnd() * 0.5;
          const px = t.x + bl.dx + ux * bl.sx * 1.0;
          const py = bl.dy + uy * bl.sy * 1.0;
          const pz = t.z + bl.dz + uz * bl.sz * 1.0;
          ld.position.set(px, py, pz);
          ld.lookAt(px + ux, py + uy, pz + uz);
          ld.rotateZ(rnd() * Math.PI * 2);
          const s = 0.9 + rnd() * 0.8;
          ld.scale.set(s, s, s);
          ld.updateMatrix();
          leafCardBase.push(ld.matrix.clone());
          leafCardTree.push(i);
          leafCardMesh.setColorAt(idx, cols[Math.floor(rnd() * cols.length)]);
          idx += 1;
        }
      }
    }
    leafCardMesh.instanceColor.needsUpdate = true;
  }
  const ZERO_MAT = new THREE.Matrix4().makeScale(0, 0, 0);

  // ---- fallen-leaf drifts: leaves pile up under the trees, not everywhere --
  // A few large leaves per drift, clustered at tree bases — the floor photo
  // already carries the fine moss/soil detail, so these are the only loose
  // leaves in the scene. Cleared near the subjects like the bushes.
  const leafTex = canvasTexture(64, 48, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#c9a86a';
    g.beginPath();
    g.moveTo(w / 2, 2);
    g.bezierCurveTo(w * 0.95, h * 0.3, w * 0.9, h * 0.8, w / 2, h - 2);
    g.bezierCurveTo(w * 0.1, h * 0.8, w * 0.05, h * 0.3, w / 2, 2);
    g.fill();
    g.strokeStyle = 'rgba(60, 40, 20, 0.5)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(w / 2, 4);
    g.lineTo(w / 2, h - 4);
    g.stroke();
  });
  const LEAF_CLUSTERS = 48;
  const LEAVES_PER_CLUSTER = 3;
  const leafMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(18, 12),
    new THREE.MeshStandardMaterial({ map: leafTex, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1 }),
    LEAF_CLUSTERS * LEAVES_PER_CLUSTER,
  );
  const leafBase = [];
  {
    const rnd = mulberry(777001);
    const leafCols = [new THREE.Color(0xc9a86a), new THREE.Color(0xb89a5e), new THREE.Color(0xd9b878), new THREE.Color(0xa88f5e)];
    for (let i = 0; i < LEAF_CLUSTERS; i += 1) {
      const t = forestBase[Math.floor(rnd() * forestBase.length)];
      const leaves = [];
      for (let k = 0; k < LEAVES_PER_CLUSTER; k += 1) {
        leaves.push({ dx: (rnd() - 0.5) * 26, dz: (rnd() - 0.5) * 26, rot: rnd() * Math.PI * 2, s: 0.8 + rnd() * 0.5, color: leafCols[Math.floor(rnd() * leafCols.length)] });
      }
      leafBase.push({ x: t.x, z: t.z, y: t.y, leaves });
    }
    for (let i = 0; i < LEAF_CLUSTERS; i += 1) {
      for (let k = 0; k < LEAVES_PER_CLUSTER; k += 1) leafMesh.setColorAt(i * LEAVES_PER_CLUSTER + k, leafBase[i].leaves[k].color);
    }
  }
  leafMesh.receiveShadow = true;
  scene.add(leafMesh);
  function syncForest(state) {
    const spots = [];
    const forestOk = [];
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
      forestOk[i] = ok;
      _dummy.position.set(t.x, t.y + 75 * t.trunkSy, t.z);
      _dummy.rotation.set(0, t.rotY, 0);
      _dummy.scale.set(ok ? t.trunkS : 0, ok ? t.trunkSy : 0, ok ? t.trunkS : 0);
      _dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, _dummy.matrix);
      for (let b = 0; b < 5; b += 1) {
        const bl = t.blobs[b];
        _dummy.position.set(t.x + bl.dx, bl.dy, t.z + bl.dz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(ok ? bl.sx : 0, ok ? bl.sy : 0, ok ? bl.sz : 0);
        _dummy.updateMatrix();
        canopyMesh.setMatrixAt(i * 5 + b, _dummy.matrix);
      }
    }
    for (let i = 0; i < forestBase.length; i += 1) {
      const ok = clear(forestBase[i].x, forestBase[i].z);
      for (let b = 0; b < 3; b += 1) setBranch(i, b, ok);
    }
    branchMesh.instanceMatrix.needsUpdate = true;
    trunkMesh.instanceMatrix.needsUpdate = true;
    canopyMesh.instanceMatrix.needsUpdate = true;
    // leaf cards ride their tree: visible only where the canopy is visible
    for (let k = 0; k < leafCardBase.length; k += 1) {
      leafCardMesh.setMatrixAt(k, forestOk[leafCardTree[k]] ? leafCardBase[k] : ZERO_MAT);
    }
    leafCardMesh.instanceMatrix.needsUpdate = true;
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
    for (let i = 0; i < leafBase.length; i += 1) {
      const b = leafBase[i];
      const ok = clear(b.x, b.z);
      for (let k = 0; k < LEAVES_PER_CLUSTER; k += 1) {
        const lf = b.leaves[k];
        _dummy.position.set(b.x + lf.dx, b.y + 0.6, b.z + lf.dz);
        _dummy.rotation.set(-Math.PI / 2 + (lf.rot % 0.3), 0, lf.rot);
        _dummy.scale.set(ok ? lf.s : 0, ok ? lf.s : 0, ok ? lf.s : 0);
        _dummy.updateMatrix();
        leafMesh.setMatrixAt(i * LEAVES_PER_CLUSTER + k, _dummy.matrix);
      }
    }
    leafMesh.instanceMatrix.needsUpdate = true;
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
    charred: new THREE.MeshStandardMaterial({ color: 0x241811, roughness: 1, map: grainTex }),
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

  // bark variants: warm, cool and grey tints of the same photo, so no two
  // trunks read as the same tree (the photo swap-in tints them below)
  const barkMats = [M.bark];
  for (const tint of [0x4a3626, 0x3a3428]) {
    barkMats.push(new THREE.MeshStandardMaterial({ color: tint, roughness: 1, map: grainTex }));
  }

  // ---- the hunter: rounded, natural shapes — tapered torso, jointed limbs ----
  function buildHunter() {
    const g = new THREE.Group();
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh; };
    // legs pivot at the hip: thigh + knee + shin + boot with a toe
    function buildLeg(side) {
      const leg = new THREE.Group();
      leg.position.set(side * 7, 32, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(5, 4.2, 15, 10), M.pants);
      thigh.position.y = -7.5;
      thigh.castShadow = true;
      leg.add(thigh);
      const knee = new THREE.Mesh(new THREE.SphereGeometry(4.2, 10, 8), M.pants);
      knee.position.y = -15;
      knee.castShadow = true;
      leg.add(knee);
      // shin pivots at the knee, so the leg can fold (sitting by the fire)
      const shin = new THREE.Group();
      shin.position.y = -15;
      const shinMesh = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 3, 14, 10), M.pants);
      shinMesh.position.y = -7;
      shinMesh.castShadow = true;
      shin.add(shinMesh);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(9, 6, 15), M.boot);
      boot.position.set(0, -14, 2);
      boot.castShadow = true;
      shin.add(boot);
      const toe = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 6), M.boot);
      toe.scale.set(1.1, 0.55, 1.1);
      toe.position.set(0, -14.5, 8.5);
      toe.castShadow = true;
      shin.add(toe);
      leg.add(shin);
      leg.userData.boot = boot;
      leg.userData.shin = shin;
      g.add(leg);
      return leg;
    }
    const legL = buildLeg(-1);
    const legR = buildLeg(1);
    // torso: ONE smooth lathe from hips to neck — hips, waist, chest and
    // shoulders on a single continuous curve, so the rear view has no
    // cylinder seam and no flat back: the back is round, like a real body.
    const torsoProfile = [
      [10.4, 29], [9.8, 33], [10.2, 38], [11.6, 44], [12.4, 49],
      [12.0, 53], [11.0, 57], [8.8, 60], [7.4, 62],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const torso = add(new THREE.Mesh(new THREE.LatheGeometry(torsoProfile, 18), M.shirt), 0, 0, 0);
    // leather belt at the waist
    add(new THREE.Mesh(new THREE.BoxGeometry(24, 4, 14), M.leather), 0, 31, 0);
    // rounded shoulders
    add(new THREE.Mesh(new THREE.SphereGeometry(5.5, 10, 8), M.shirt), -13, 58, 0);
    add(new THREE.Mesh(new THREE.SphereGeometry(5.5, 10, 8), M.shirt), 13, 58, 0);
    // neck + collar: the lathe ends at y62, so the neck rises out of it and
    // the collar ring sits proud of the chest curve
    add(new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5, 6, 10), M.skin), 0, 63, 0);
    add(new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.8, 3.5, 12), M.shirt), 0, 61.5, 0);
    // leather strap across the chest + bandana — deep enough to sit proud of
    // the now-round chest (half-depth 15 vs chest radius ~13)
    const strap = add(new THREE.Mesh(new THREE.BoxGeometry(4, 34, 30), M.leather), -4, 46, 0);
    strap.rotation.z = 0.5;
    add(new THREE.Mesh(new THREE.BoxGeometry(11, 4, 24), new THREE.MeshStandardMaterial({ color: 0x8a2f2a, roughness: 1, map: grainTex })), 0, 58.5, 0);
    // arms pivot at the shoulder: upper arm + elbow + forearm
    function buildArm(side) {
      const arm = new THREE.Group();
      arm.position.set(side * 17, 61, 0);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 3.8, 16, 10), M.shirt);
      upper.position.y = -8;
      upper.castShadow = true;
      arm.add(upper);
      const elbow = new THREE.Mesh(new THREE.SphereGeometry(3.8, 10, 8), M.shirt);
      elbow.position.y = -16;
      elbow.castShadow = true;
      arm.add(elbow);
      const fore = new THREE.Group();
      fore.position.y = -16;
      fore.rotation.x = -0.25;
      const foreMesh = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3, 12, 10), M.shirt);
      foreMesh.position.y = -6;
      foreMesh.castShadow = true;
      fore.add(foreMesh);
      arm.add(fore);
      g.add(arm);
      return arm;
    }
    const armL = buildArm(-1);
    const armR = buildArm(1);
    const handL = add(new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 8), M.skin), -17, 34, 0);
    handL.scale.set(0.9, 1.15, 0.9);
    const handR = add(new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 8), M.skin), 17, 34, 0);
    handR.scale.set(0.9, 1.15, 0.9);
    // head + hat: adult proportions (head ~1/7 of body height, not a big ball)
    const head = add(new THREE.Mesh(new THREE.SphereGeometry(7.2, 20, 14), M.skin), 0, 66.5, 0);
    // hair cap over the back of the head — the camera sees him from behind
    const hair = add(new THREE.Mesh(new THREE.SphereGeometry(7.5, 12, 10), new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 1, map: grainTex })), 0, 67, -1.5);
    hair.scale.set(1, 0.92, 1);
    const hatBrim = add(new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 2, 16), M.hat), 0, 72, 0);
    const hatTop = add(new THREE.Mesh(new THREE.SphereGeometry(7.5, 12, 10), M.hat), 0, 75.5, 0);
    hatTop.scale.set(1, 0.7, 1);
    // beard — pushed forward so it clears the now-round chest
    add(new THREE.Mesh(new THREE.BoxGeometry(10, 4, 5), new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 1, map: grainTex })), 0, 60.5, 8);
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
    // quiver on the back: one group, so the arrows ride the quiver's tilt and
    // sit INSIDE the tube — only the fletched tips peek out above the rim.
    const quiverGroup = new THREE.Group();
    quiverGroup.position.set(11, 49, -15);
    quiverGroup.rotation.z = 0.5;
    g.add(quiverGroup);
    const quiverTube = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.9, 26, 10), M.leather);
    quiverTube.castShadow = true;
    quiverGroup.add(quiverTube);
    for (let i = 0; i < 3; i += 1) {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 22, 6), M.bowWood);
      shaft.position.set(-1.8 + i * 1.8, 3, 0);
      shaft.castShadow = true;
      quiverGroup.add(shaft);
      const fletch = new THREE.Mesh(new THREE.ConeGeometry(1.8, 5, 4), new THREE.MeshStandardMaterial({ color: 0xd8d2c0, roughness: 0.9 }));
      fletch.position.set(-1.8 + i * 1.8, 16, 0);
      fletch.rotation.x = Math.PI;
      fletch.castShadow = true;
      quiverGroup.add(fletch);
    }
    g.userData = { bootL: legL.userData.boot, bootR: legR.userData.boot, legL, legR, shinL: legL.userData.shin, shinR: legR.userData.shin, armL, armR, handL, handR, head, torso, bow, string, arrow, walkPhase: 0 };
    return g;
  }
  const hunter = buildHunter();
  scene.add(hunter);

  // ---- deer: buck with a curved neck, capsule body and jointed legs ----
  function buildDeer() {
    const g = new THREE.Group();
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh; };
    // body: a capsule along the spine + chest and rump volumes
    const bodyGeo = new THREE.CapsuleGeometry(13, 18, 6, 14);
    bodyGeo.rotateX(Math.PI / 2);
    const body = add(new THREE.Mesh(bodyGeo, M.deerCoat), 0, 36, 0);
    body.scale.set(0.92, 0.85, 1.05);
    const chestM = add(new THREE.Mesh(new THREE.SphereGeometry(11, 14, 10), M.deerCoat), 0, 37, 20);
    chestM.scale.set(0.9, 0.9, 0.95);
    const rumpM = add(new THREE.Mesh(new THREE.SphereGeometry(12, 14, 10), M.deerCoat), 0, 38, -20);
    rumpM.scale.set(0.95, 0.9, 0.9);
    const belly = add(new THREE.Mesh(new THREE.SphereGeometry(10, 12, 10), M.deerBelly), 0, 29, 2);
    belly.scale.set(0.85, 0.75, 1.5);
    // withers: a soft hump bridging the neck base into the back, so the
    // neck no longer meets the body at a sharp corner
    const withers = add(new THREE.Mesh(new THREE.SphereGeometry(8, 12, 10), M.deerCoat), 0, 42, 18);
    withers.scale.set(0.95, 0.9, 1);
    // neck: a group pivoting at its base, carrying a curved tube + the head,
    // so grazing lowers the whole neck and head together
    const neck = new THREE.Group();
    neck.position.set(0, 44, 24);
    g.add(neck);
    const neckCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 7, 4),
      new THREE.Vector3(0, 15, 9),
      new THREE.Vector3(0, 22, 13),
    ]);
    const neckTube = new THREE.Mesh(new THREE.TubeGeometry(neckCurve, 12, 5.2, 8), M.deerCoat);
    neckTube.castShadow = true;
    neck.add(neckTube);
    const head = new THREE.Group();
    head.position.set(0, 22, 13);
    neck.add(head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(7.5, 14, 10), M.deerCoat);
    skull.scale.set(0.68, 0.72, 1.05);
    skull.position.set(0, 1, 2);
    skull.castShadow = true;
    head.add(skull);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(6.5, 5.5, 9), M.deerDark);
    snout.position.set(0, -0.5, 9);
    snout.castShadow = true;
    head.add(snout);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 6), M.deerDark);
    nose.position.set(0, 0.5, 13.5);
    head.add(nose);
    // throat: rounds the skull into the neck tube
    const throat = new THREE.Mesh(new THREE.SphereGeometry(4.2, 10, 8), M.deerCoat);
    throat.position.set(0, -3, 5);
    throat.castShadow = true;
    head.add(throat);
    const eyeGeo = new THREE.SphereGeometry(1.4, 6, 6);
    const eyeL = new THREE.Mesh(eyeGeo, M.deerDark);
    eyeL.position.set(-4.6, 3.5, 5.5);
    head.add(eyeL);
    const eyeR = new THREE.Mesh(eyeGeo, M.deerDark);
    eyeR.position.set(4.6, 3.5, 5.5);
    head.add(eyeR);
    const earL = new THREE.Mesh(new THREE.ConeGeometry(3.5, 9, 6), M.deerCoat);
    earL.position.set(-6.5, 5.5, -1);
    earL.rotation.z = 0.5;
    earL.castShadow = true;
    head.add(earL);
    const earR = new THREE.Mesh(new THREE.ConeGeometry(3.5, 9, 6), M.deerCoat);
    earR.position.set(6.5, 5.5, -1);
    earR.rotation.z = -0.5;
    earR.castShadow = true;
    head.add(earR);
    // antlers: two-segment beams that taper to the tips + brow tine + tines
    for (const side of [-1, 1]) {
      const beamLow = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.2, 10, 6), M.antler);
      beamLow.position.set(side * 4, 6, 0);
      beamLow.rotation.z = side * -0.5;
      beamLow.rotation.x = -0.3;
      beamLow.castShadow = true;
      head.add(beamLow);
      const beamHigh = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.7, 10, 6), M.antler);
      beamHigh.position.set(side * 6.5, 13, -2);
      beamHigh.rotation.z = side * -0.7;
      beamHigh.rotation.x = -0.5;
      beamHigh.castShadow = true;
      head.add(beamHigh);
      const brow = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.2, 7, 6), M.antler);
      brow.position.set(side * 5, 3, 5);
      brow.rotation.z = side * -0.4;
      brow.rotation.x = 0.9;
      head.add(brow);
      const tine1 = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.3, 9, 6), M.antler);
      tine1.position.set(side * 8, 10, -1);
      tine1.rotation.z = side * -0.9;
      head.add(tine1);
      const tine2 = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.2, 8, 6), M.antler);
      tine2.position.set(side * 8.5, 15, -3);
      tine2.rotation.z = side * -0.6;
      tine2.rotation.x = -0.5;
      head.add(tine2);
      const tine3 = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1, 7, 6), M.antler);
      tine3.position.set(side * 9.5, 18, -4);
      tine3.rotation.z = side * -0.9;
      tine3.rotation.x = -0.8;
      head.add(tine3);
    }
    // legs: thigh + knee + shin + hoof, pivoting at the hip
    const legs = [];
    for (const [x, z] of [[-8, 20], [8, 20], [-8, -20], [8, -20]]) {
      const leg = new THREE.Group();
      leg.position.set(x, 30, z);
      // hip blend: a ball at the joint so the leg grows out of the body
      const hip = new THREE.Mesh(new THREE.SphereGeometry(4.2, 10, 8), M.deerCoat);
      hip.castShadow = true;
      leg.add(hip);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 2.7, 15, 8), M.deerCoat);
      upper.position.y = -7.5;
      upper.castShadow = true;
      leg.add(upper);
      const knee = new THREE.Mesh(new THREE.SphereGeometry(2.8, 8, 6), M.deerCoat);
      knee.position.y = -15;
      leg.add(knee);
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 1.9, 14, 8), M.deerCoat);
      shin.position.y = -22;
      shin.castShadow = true;
      leg.add(shin);
      const hoof = new THREE.Mesh(new THREE.BoxGeometry(4.5, 3, 5.5), M.deerDark);
      hoof.position.set(0, -28.5, 0.5);
      hoof.castShadow = true;
      leg.add(hoof);
      g.add(leg);
      legs.push(leg);
    }
    const tail = add(new THREE.Mesh(new THREE.ConeGeometry(3, 10, 6), M.deerBelly), 0, 40, -30);
    tail.rotation.x = -2.2;
    // pale rump patch (whitetail flash) on the rear
    const rump = add(new THREE.Mesh(new THREE.SphereGeometry(6, 10, 8), M.deerBelly), 0, 41, -29);
    rump.scale.set(0.9, 1.1, 0.4);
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
  // flame: painted silhouettes of stacked, jittered ellipses — a licking
  // flame with a ragged edge, not a solid cone. The vertical gradient runs
  // dark red at the base through orange to white-hot at the tip.
  function flameTexture(w, h, core) {
    return canvasTexture(w, h, (g) => {
      g.clearRect(0, 0, w, h);
      const rnd = mulberry(core ? 991 : 992);
      const grad = g.createLinearGradient(0, h, 0, 0);
      if (core) {
        grad.addColorStop(0, 'rgba(255, 190, 60, 0.95)');
        grad.addColorStop(0.55, 'rgba(255, 225, 130, 0.97)');
        grad.addColorStop(1, 'rgba(255, 252, 210, 0.95)');
      } else {
        grad.addColorStop(0, 'rgba(180, 20, 0, 0)');
        grad.addColorStop(0.2, 'rgba(255, 60, 0, 0.8)');
        grad.addColorStop(0.5, 'rgba(255, 130, 20, 0.92)');
        grad.addColorStop(0.8, 'rgba(255, 205, 90, 0.95)');
        grad.addColorStop(1, 'rgba(255, 250, 200, 0)');
      }
      g.fillStyle = grad;
      let cx = w / 2;
      for (let i = 0; i < 9; i += 1) {
        const t = i / 8; // 0 base -> 1 tip
        const y = h - 4 - t * (h - 10);
        const rw = (w * 0.42) * (1 - t * 0.72) * (0.85 + rnd() * 0.3);
        const rh = (h * 0.16) * (0.8 + rnd() * 0.4);
        cx += (rnd() - 0.5) * w * 0.08;
        g.beginPath();
        g.ellipse(cx, y, rw, rh, 0, 0, Math.PI * 2);
        g.fill();
      }
    });
  }
  const flameTexOuter = flameTexture(128, 256, false);
  const flameTexCore = flameTexture(96, 192, true);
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
    // teepee of charred logs leaning into the coals
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2;
      const log = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 34, 6), M.charred);
      log.position.set(Math.cos(a) * 7, 12, Math.sin(a) * 7);
      log.rotation.set(Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55);
      log.castShadow = true;
      g.add(log);
    }
    // glowing coal bed: dark lumps with hot emissive cores
    const coals = [];
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2 + 0.3;
      const coal = new THREE.Mesh(
        new THREE.IcosahedronGeometry(3 + (i % 3), 0),
        new THREE.MeshStandardMaterial({ color: 0x1a0f08, roughness: 1, emissive: 0xff4400, emissiveIntensity: 0.8 + (i % 3) * 0.4 }),
      );
      coal.position.set(Math.cos(a) * (4 + (i % 3) * 2), 2.5, Math.sin(a) * (4 + (i % 3) * 2));
      coal.castShadow = true;
      g.add(coal);
      coals.push(coal);
    }
    // flame: three crossed layers, each with its own flicker phase
    function flameLayer(tex, w, h, opacity) {
      const layer = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
      for (const ry of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
        plane.rotation.y = ry;
        layer.add(plane);
      }
      return layer;
    }
    const flameOuter = flameLayer(flameTexOuter, 30, 44, 0.8);
    flameOuter.position.y = 22;
    g.add(flameOuter);
    const flameMid = flameLayer(flameTexOuter, 20, 32, 0.9);
    flameMid.position.y = 16;
    g.add(flameMid);
    // fourth layer: a narrow, fast inner tongue between mid and core
    const flameMid2 = flameLayer(flameTexOuter, 15, 26, 0.85);
    flameMid2.position.y = 19;
    g.add(flameMid2);
    const flameCore = flameLayer(flameTexCore, 11, 20, 1);
    flameCore.position.y = 10;
    g.add(flameCore);
    // warm ember glow pooling on the ground under the fire
    const ember = new THREE.Mesh(new THREE.CircleGeometry(100, 24), new THREE.MeshBasicMaterial({ map: emberTex, transparent: true, opacity: 0.62, depthWrite: false, blending: THREE.AdditiveBlending }));
    ember.rotation.x = -Math.PI / 2;
    ember.position.y = 1.5;
    g.add(ember);
    const light = new THREE.PointLight(0xff8c2e, 2600, 700, 1.6);
    light.position.y = 26;
    g.add(light);
    const puffs = [];
    for (let i = 0; i < 4; i += 1) {
      const sm = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, opacity: 0.18, depthWrite: false }));
      sm.scale.set(16, 16, 1);
      sm.userData.t = i / 4;
      g.add(sm);
      puffs.push(sm);
    }
    // rising embers: tiny hot sparks that climb and fade
    const sparks = [];
    for (let i = 0; i < 6; i += 1) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: emberTex, color: 0xffb050, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
      sp.scale.set(4, 4, 1);
      sp.userData.t = i / 6;
      g.add(sp);
      sparks.push(sp);
    }
    g.userData = { flameOuter, flameMid, flameMid2, flameCore, ember, light, puffs, sparks, coals, seed: Math.random() * 10 };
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
  function buildResourceMesh(kind, r) {
    const g = new THREE.Group();
    if (kind === KIND_MESQUITE) {
      // one of three bark tints, hashed from the resource position
      const barkMat = barkMats[Math.abs(Math.floor((r.x * 7 + r.y * 13) % barkMats.length))];
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 62, 7), barkMat);
      trunk.position.y = 31;
      trunk.rotation.z = 0.08;
      trunk.castShadow = true;
      g.add(trunk);
      // layered canopy: overlapping blobs at different heights, not one flat disc
      const canopySpots = [
        [-15, 62, 4, 14], [0, 70, -2, 17], [15, 64, 3, 14],
        [-7, 76, 6, 12], [8, 73, -6, 12],
        [-20, 56, -8, 11], [20, 58, 8, 11],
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
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(3, 4.5, 34, 6), barkMat);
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
        mesh = buildResourceMesh(r.kind, r);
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
      // over the right shoulder, close in, narrowed field of view — the
      // cover frame: hunter's shoulder fills the left third, the buck
      // fills the middle, like the reference clip
      const rx = -dirZ;
      const rz = dirX;
      camGoal.set(pp.x - dirX * 118 + rx * 64, pp.y + 60, pp.z - dirZ * 118 + rz * 64);
      lookGoal.set(pp.x + dirX * 320, pp.y + 30, pp.z + dirZ * 320);
      camera.fov = 43;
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
  const cDay = new THREE.Color(0xc4d2bc);
  const cDusk = new THREE.Color(0xe8b48a);
  const cNight = new THREE.Color(0x0e1626);
  const skyDay = { top: new THREE.Color(0x4a86c8), hor: new THREE.Color(0xd6e2cc), bot: new THREE.Color(0x6b7a4a) };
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
    sun.intensity = phase.name === 'night' ? 0 : 2.75 - dark * 1.4;
    sun.color.setHex(phase.name === 'dusk' ? 0xffb36a : 0xffdf9e);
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
    starMat.opacity = phase.name === 'night' ? 0.95 : 0;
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
    if (p.sitting) {
      // Campfire seat: hips on the ground, knees up, shins down to the
      // ground, bow resting across the lap, arms relaxed at the sides.
      // (Staged camp shot only — the live game never sets p.sitting.)
      hunter.position.y = pp.y - 16;
      hunter.scale.y = 1;
      u.legL.rotation.set(-1.5, 0, -0.18);
      u.legR.rotation.set(-1.5, 0, 0.18);
      u.shinL.rotation.x = 1.5;
      u.shinR.rotation.x = 1.5;
      u.armL.rotation.set(-0.1, 0, -0.15);
      u.armR.rotation.set(-0.1, 0, 0.15);
      u.handL.position.set(-18, 34, 6);
      u.handR.position.set(18, 34, 6);
      // The bow leans at the hunter's side, butt on the ground, tip against
      // the shoulder — on the fire side, so the firelight rims it and it
      // reads from the camera behind, clear of the carcass.
      u.bow.position.set(24, 40, 4);
      u.bow.rotation.set(0.1, 0, 0.35);
      u.arrow.visible = false;
      hunter.visible = !(p.invulnerable > 0 && Math.floor(p.invulnerable * 10) % 2 === 0);
      return;
    }
    // standing poses never fold the shins or tilt the bow sideways
    u.shinL.rotation.x = 0;
    u.shinR.rotation.x = 0;
    u.legL.rotation.z = 0;
    u.legR.rotation.z = 0;
    u.bow.rotation.z = 0;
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
      const targetNeck = d.mode === 'graze' ? 1.9 : d.mode === 'alert' ? 0.35 : 0.6;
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
      // organic flicker: three incommensurate waves, never a steady pulse
      const e = elapsed;
      const fl = f.flicker;
      const flick = 0.82 + 0.13 * Math.sin(e * 11 + fl) + 0.07 * Math.sin(e * 23 + fl * 2.7) + 0.04 * Math.sin(e * 41 + fl * 4.1);
      const sway = Math.sin(e * 2.3 + fl) * 0.06;
      u.flameOuter.scale.set(flick * (1 + sway), flick * (1 + Math.sin(e * 7 + fl) * 0.1), flick);
      u.flameOuter.rotation.z = sway * 0.5;
      u.flameMid.scale.set(flick, flick * (1 + Math.sin(e * 9 + fl * 1.3) * 0.12), flick);
      u.flameMid.rotation.z = -sway * 0.7;
      u.flameMid2.scale.set(flick * (1 + Math.sin(e * 17 + fl * 2.1) * 0.1), flick * (1 + Math.sin(e * 11 + fl * 0.7) * 0.12), flick);
      u.flameMid2.rotation.z = sway * 0.9;
      u.flameCore.scale.set(0.9 + 0.2 * flick, 0.9 + 0.25 * flick, 1);
      u.flameCore.rotation.z = sway;
      u.light.intensity = 2600 * flick;
      u.light.color.setHex(flick > 0.9 ? 0xffa050 : 0xff8c2e);
      u.ember.material.opacity = 0.5 + 0.22 * flick;
      for (const c of u.coals) c.material.emissiveIntensity = 0.7 + 0.35 * flick + 0.15 * Math.sin(e * 13 + c.position.x);
      for (const sm of u.puffs) {
        sm.userData.t += 0.002;
        if (sm.userData.t > 1) sm.userData.t = 0;
        const t = sm.userData.t;
        sm.position.set(Math.sin(e * 0.7 + fl + t * 9) * 8, 26 + t * 90, Math.cos(e * 0.5 + t * 7) * 6);
        sm.material.opacity = 0.18 * (1 - t);
        const s = 16 + t * 30;
        sm.scale.set(s, s, 1);
      }
      for (const sp of u.sparks) {
        sp.userData.t += 0.004;
        if (sp.userData.t > 1) sp.userData.t = 0;
        const t = sp.userData.t;
        sp.position.set(Math.sin(e * 1.1 + fl + t * 12) * 6, 8 + t * 70, Math.cos(e * 0.9 + t * 9) * 5);
        sp.material.opacity = 0.85 * (1 - t);
        const s = 3 + t * 2;
        sp.scale.set(s, s, 1);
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
    syncLightPools(state);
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
    tex.repeat.set(5, 3);
    groundMat.map = tex;
    groundMat.bumpMap = tex;
    groundMat.bumpScale = 0.5;
    groundMat.color.setHex(0xffffff);
    try {
      groundMat.normalMap = normalMapFromImage(tex.image, 1.6, 5, 3);
      groundMat.normalScale.set(0.9, 0.9);
    } catch { /* relief is optional; the colour map still stands */ }
    groundMat.needsUpdate = true;
    const mossPhoto = tex.clone();
    mossPhoto.repeat.set(1, 1);
    mossPhoto.needsUpdate = true;
    mossMat.map = mossPhoto;
    mossMat.color.setHex(0xffffff);
    try {
      mossMat.normalMap = normalMapFromImage(tex.image, 1.4, 1, 1);
      mossMat.normalScale.set(0.7, 0.7);
    } catch { /* relief is optional */ }
    mossMat.needsUpdate = true;
  });
  loadPhoto('textures/bark.jpg', (tex) => {
    tex.repeat.set(2, 5);
    let nrm = null;
    try { nrm = normalMapFromImage(tex.image, 1.6, 2, 5); } catch { /* relief is optional */ }
    const barkTints = [0xffffff, 0xf0e0c8, 0xd8e0cc];
    for (let i = 0; i < barkMats.length; i += 1) {
      const mat = barkMats[i];
      mat.map = tex;
      mat.bumpMap = tex;
      mat.bumpScale = 0.4;
      if (nrm) {
        mat.normalMap = nrm;
        mat.normalScale.set(0.8, 0.8);
      }
      mat.color.setHex(barkTints[i]);
      mat.needsUpdate = true;
    }
    for (const mat of [trunkMat, logMat]) {
      mat.map = tex;
      mat.bumpMap = tex;
      mat.bumpScale = 0.4;
      if (nrm) {
        mat.normalMap = nrm;
        mat.normalScale.set(0.8, 0.8);
      }
      mat.color.setHex(0xffffff);
      mat.needsUpdate = true;
    }
  });
  loadPhoto('textures/foliage.jpg', (tex) => {
    tex.repeat.set(2, 1);
    let nrm = null;
    try { nrm = normalMapFromImage(tex.image, 1.4, 2, 1); } catch { /* relief is optional */ }
    for (const mat of [canopyMat, bushMat, M.leaf, M.leaf2]) {
      mat.map = tex;
      mat.bumpMap = tex;
      mat.bumpScale = 0.25;
      if (nrm) {
        mat.normalMap = nrm;
        mat.normalScale.set(0.5, 0.5);
      }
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
    try {
      M.deerCoat.normalMap = normalMapFromImage(tex.image, 1.4, 1, 1);
      M.deerCoat.normalScale.set(0.7, 0.7);
    } catch { /* relief is optional */ }
    M.deerCoat.needsUpdate = true;
    const bellyFur = tex.clone();
    bellyFur.repeat.set(1, 1);
    bellyFur.needsUpdate = true;
    M.deerBelly.map = bellyFur;
    M.deerBelly.bumpMap = bellyFur;
    M.deerBelly.bumpScale = 0.25;
    try {
      M.deerBelly.normalMap = normalMapFromImage(tex.image, 1.4, 1, 1);
      M.deerBelly.normalScale.set(0.7, 0.7);
    } catch { /* relief is optional */ }
    M.deerBelly.needsUpdate = true;
  });
  const ready = Promise.race([
    Promise.all(photoLoads),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);

  return { draw, aimAngle, ready };
}
