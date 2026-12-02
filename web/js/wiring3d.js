// 3D wiring view (three.js): ESP32-DevKitC + relay module (+ SHT31) on a workbench, jumper wires
// arcing from pin to pin. Units are millimetres; pins point up so the Dupont plugs are visible.
// Loaded on demand by wiring.js; mount3D() returns { dispose }.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { J2, J3, ALIAS } from './pin-picker.js';
import { wireColor } from './wiring.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PITCH = 2.54;
const ROW_Z = 12.7;                           // J2 at -z (far), J3 at +z (near)
const pinXAt = i => 22.86 - i * PITCH;        // header index -> x (0 = antenna end, +x)
const PCB_T = 1.6, PLASTIC_T = 2.5, PIN_TOP = PCB_T + 8.5, PLUG_H = 14;
const PLUG_TOP = PCB_T + PLASTIC_T + PLUG_H;  // where jumper cables leave the Dupont housings
const RED = '#dc2626', BLACK = '#26282c', SCL_COLOR = '#a855f7', SDA_COLOR = '#eab308';

const silkText = p => (typeof p === 'number' ? (ALIAS[p] || String(p)) : p);

// ---------- small helpers ----------
function canvasTexture(wmm, hmm, ppm, draw) {
  const c = document.createElement('canvas');
  c.width = Math.round(wmm * ppm);
  c.height = Math.round(hmm * ppm);
  const g = c.getContext('2d');
  draw(g, c.width, c.height, ppm);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function textSprite(text, { size = 4, color = '#1f2328', bg = 'rgba(255,255,255,.92)', bold = true } = {}) {
  const px = 64;
  const font = `${bold ? 600 : 400} ${px}px "IBM Plex Sans Thai", "IBM Plex Mono", sans-serif`;
  const m = document.createElement('canvas').getContext('2d');
  m.font = font;
  const w = Math.ceil(m.measureText(text).width) + px * 0.9, h = Math.ceil(px * 1.45);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) {
    g.fillStyle = bg;
    const r = h / 2;
    g.beginPath(); g.moveTo(r, 0); g.arcTo(w, 0, w, h, r); g.arcTo(w, h, 0, h, r); g.arcTo(0, h, 0, 0, r); g.arcTo(0, 0, w, 0, r); g.fill();
  }
  g.font = font; g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + px * 0.04);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // fixed on-screen size (sizeAttenuation off) so labels stay readable at any zoom
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
  const k = size * 0.0085;
  sp.scale.set(k * w / h, k, 1);
  sp.renderOrder = 10;
  return sp;
}

const mat = {
  pcb: new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.65 }),
  plastic: new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.55 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xe0b44a, metalness: 1, roughness: 0.28 }),
  silver: new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1, roughness: 0.25 }),
  chip: new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.45 }),
  capTan: new THREE.MeshStandardMaterial({ color: 0xb99b6b, roughness: 0.6 }),
  btnCap: new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.4 }),
  led: new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0xff2020, emissiveIntensity: 2.2 }),
  relayBlue: new THREE.MeshStandardMaterial({ color: 0x1f5fd1, roughness: 0.35 }),
  termBlue: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5 }),
  modPcb: new THREE.MeshStandardMaterial({ color: 0x1b2232, roughness: 0.6 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf5f3ee, roughness: 0.5 }),
};

function box(w, h, d, material, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
function cyl(r, h, material, x, y, z, seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
/** Box whose top face shows a canvas texture (other faces plain). */
function texturedBox(w, h, d, side, top, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [side, side, top, side, side, side]);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

// male header row: plastic strip + gold posts pointing up. Returns pin top positions.
function headerRow(group, xs, z, y0 = PCB_T) {
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  group.add(box(x1 - x0 + PITCH, PLASTIC_T, PITCH, mat.plastic, (x0 + x1) / 2, y0 + PLASTIC_T / 2, z));
  return xs.map(x => {
    group.add(box(0.64, PIN_TOP - y0, 0.64, mat.gold, x, y0 + (PIN_TOP - y0) / 2, z));
    return V(x, y0, z);
  });
}

// ---------- ESP32-DevKitC ----------
function buildEsp32(used) {
  const g = new THREE.Group();
  const X0 = -29, X1 = 25.4, W = X1 - X0, D = 27.9;
  const tex = canvasTexture(W, D, 16, (c, w, h, ppm) => {
    const grd = c.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#22252b'); grd.addColorStop(1, '#101114');
    c.fillStyle = grd; c.fillRect(0, 0, w, h);
    const X = x => (x - X0) * ppm, Z = z => (z + D / 2) * ppm;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const label = (p, i, row) => {
      const on = used.has(`${row}${i}`);
      c.font = `${on ? 700 : 500} ${1.45 * ppm}px "IBM Plex Mono", monospace`;
      c.fillStyle = on ? '#ffffff' : '#c9ced4';
      c.fillText(silkText(p), X(pinXAt(i)), Z(row === 'J2' ? -ROW_Z + 2.9 : ROW_Z - 2.9));
    };
    J2.forEach((p, i) => label(p, i, 'J2'));
    J3.forEach((p, i) => label(p, i, 'J3'));
    c.fillStyle = '#f1f3f5';
    c.font = `600 ${2.3 * ppm}px "IBM Plex Mono", monospace`;
    c.textAlign = 'left';
    c.fillText('ESP32-DevKitC V4', X(-13), Z(5.8));
    c.font = `600 ${1.5 * ppm}px "IBM Plex Mono", monospace`;
    c.fillText('EN', X(-23.6), Z(-6.6));
    c.fillText('Boot', X(-23.6), Z(6.6));
    c.fillText('J2', X(-28.4), Z(-ROW_Z));
    c.fillText('J3', X(-28.4), Z(ROW_Z));
  });
  g.add(texturedBox(W, PCB_T, D, mat.pcb, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), (X0 + X1) / 2, PCB_T / 2, 0));

  // USB socket, buttons, LED, USB-UART, regulator, passives
  g.add(box(6, 3, 8, mat.silver, X0 + 1.5, PCB_T + 1.5, 0));
  for (const z of [-4.2, 4.2]) {
    g.add(box(4.2, 1.3, 4.2, mat.silver, -25.5, PCB_T + 0.65, z));
    g.add(cyl(1.3, 1.1, mat.btnCap, -25.5, PCB_T + 1.8, z));
  }
  g.add(box(1.6, 0.7, 0.9, mat.led, -20, PCB_T + 0.35, -8.5));
  g.add(box(5, 0.9, 5, mat.chip, -15, PCB_T + 0.45, 0));
  g.add(box(6.5, 1.7, 3.6, mat.chip, -7.5, PCB_T + 0.85, -3.5));
  g.add(box(3.2, 0.2, 3.6, mat.silver, -7.5, PCB_T + 0.1, -6));
  for (const [x, z] of [[-11, 4], [-9, 4], [-3, 0], [-3, 2], [-15, -5], [-17, 5]])
    g.add(box(1.6, 0.6, 0.8, mat.capTan, x, PCB_T + 0.3, z));

  // WROOM-32D: module PCB with gold antenna, metal can
  const MX0 = 4.9, MX1 = 30.4, MW = MX1 - MX0, MD = 18;
  const modTex = canvasTexture(MW, MD, 16, (c, w, h, ppm) => {
    c.fillStyle = '#1b2232'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#d4a937'; c.lineWidth = 0.5 * ppm;
    const ax = (MW - 6.6) * ppm, aw = 5.4 * ppm;
    c.beginPath(); c.moveTo(ax, 1.5 * ppm);
    for (let k = 0; k < 6; k++) {
      const y = k % 2 ? 1.5 * ppm : h - 1.5 * ppm;
      c.lineTo(ax + (k * aw) / 6, y); c.lineTo(ax + ((k + 1) * aw) / 6, y);
    }
    c.stroke();
    c.fillStyle = '#d4a937';
    for (let x = 0.8; x < MW - 7.5; x += 1.27) { c.fillRect(x * ppm, 0, 0.6 * ppm, 0.7 * ppm); c.fillRect(x * ppm, h - 0.7 * ppm, 0.6 * ppm, 0.7 * ppm); }
  });
  g.add(texturedBox(MW, 0.8, MD, mat.modPcb, new THREE.MeshStandardMaterial({ map: modTex, roughness: 0.55 }), (MX0 + MX1) / 2, PCB_T + 0.4, 0));
  const canTex = canvasTexture(17.6, 15.8, 24, (c, w, h, ppm) => {
    c.fillStyle = '#d4d8dc'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#4a5058'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `700 ${2.2 * ppm}px "IBM Plex Mono", monospace`; c.fillText('ESPRESSIF', w / 2, h * 0.36);
    c.font = `500 ${1.45 * ppm}px "IBM Plex Mono", monospace`; c.fillText('ESP32-WROOM-32D', w / 2, h * 0.56);
    c.font = `400 ${1.0 * ppm}px "IBM Plex Mono", monospace`; c.fillText('Wi-Fi · Bluetooth', w / 2, h * 0.72);
  });
  g.add(texturedBox(17.6, 3.1, 15.8, mat.silver,
    new THREE.MeshStandardMaterial({ map: canTex, metalness: 0.75, roughness: 0.3 }), MX0 + 0.8 + 8.8, PCB_T + 0.8 + 1.55, 0));

  const tops = {
    J2: headerRow(g, J2.map((_, i) => pinXAt(i)), -ROW_Z),
    J3: headerRow(g, J3.map((_, i) => pinXAt(i)), ROW_Z),
  };
  return { group: g, pinBase: (row, i) => tops[row][i] };
}

// ---------- relay module (n channels) ----------
function buildRelay(n, ox) {
  const g = new THREE.Group();
  const CH = 16, D = Math.max(34, n * CH + 10), W = 52;
  const z0 = -((n - 1) * CH) / 2;
  const chZ = k => z0 + k * CH;
  const names = ['VCC', 'GND', ...Array.from({ length: n }, (_, k) => `IN${k + 1}`)];
  const hz0 = -((names.length - 1) * PITCH) / 2;
  const hdrZ = j => hz0 + j * PITCH;
  const HX = -W / 2 + 4;                      // header column (local x)

  const tex = canvasTexture(W, D, 14, (c, w, h, ppm) => {
    const grd = c.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, '#173a8a'); grd.addColorStop(1, '#0f2a66');
    c.fillStyle = grd; c.fillRect(0, 0, w, h);
    const X = x => (x + W / 2) * ppm, Z = z => (z + D / 2) * ppm;
    c.fillStyle = '#e8eefc'; c.textBaseline = 'middle';
    c.font = `600 ${1.5 * ppm}px "IBM Plex Mono", monospace`; c.textAlign = 'left';
    names.forEach((t, j) => c.fillText(t, X(HX + 2.2), Z(hdrZ(j))));
    c.textAlign = 'center';
    c.font = `600 ${1.3 * ppm}px "IBM Plex Mono", monospace`;
    for (let k = 0; k < n; k++) {
      [['NO', -5], ['COM', 0], ['NC', 5]].forEach(([t, dz]) => c.fillText(t, X(W / 2 - 13.6), Z(chZ(k) + dz)));
      c.fillStyle = '#ff6b6b'; c.beginPath(); c.arc(X(HX + 13), Z(chZ(k)), 0.7 * ppm, 0, 7); c.fill(); c.fillStyle = '#e8eefc';
    }
  });
  g.add(texturedBox(W, PCB_T, D, mat.relayBlue, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), 0, PCB_T / 2, 0));

  const cubeTex = canvasTexture(19, 15, 20, (c, w, h, ppm) => {
    c.fillStyle = '#2563eb'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#e6eeff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `700 ${1.9 * ppm}px "IBM Plex Mono", monospace`; c.fillText('SRD-05VDC-SL-C', w / 2, h * 0.38);
    c.font = `500 ${1.3 * ppm}px "IBM Plex Mono", monospace`; c.fillText('10A 250VAC', w / 2, h * 0.62);
  });
  const cubeTop = new THREE.MeshStandardMaterial({ map: cubeTex, roughness: 0.35 });
  const screws = [];
  for (let k = 0; k < n; k++) {
    const z = chZ(k);
    g.add(texturedBox(19, 15.5, 15, mat.relayBlue, cubeTop, 3, PCB_T + 7.75, z));
    g.add(box(7.5, 10, 15, mat.termBlue, W / 2 - 4.5, PCB_T + 5, z));
    screws.push([-5, 0, 5].map(dz => {
      g.add(cyl(1.6, 0.8, mat.silver, W / 2 - 4.5, PCB_T + 10.4, z + dz));
      return V(ox + W / 2 - 0.75, PCB_T + 4, z + dz);              // cable entry on the side face
    }));
  }
  // input header runs along z on the left edge
  g.add(box(PITCH, PLASTIC_T, names.length * PITCH, mat.plastic, HX, PCB_T + PLASTIC_T / 2, 0));
  names.forEach((_, j) => g.add(box(0.64, PIN_TOP - PCB_T, 0.64, mat.gold, HX, PCB_T + (PIN_TOP - PCB_T) / 2, hdrZ(j))));
  g.position.x = ox;
  const pin = name => V(ox + HX, PCB_T, hdrZ(names.indexOf(name)));
  return { group: g, pin, screws, chZ, D, W };
}

// ---------- SHT31 breakout ----------
function buildSht31(ox, oz) {
  const g = new THREE.Group();
  const W = 14, D = 16;
  const tex = canvasTexture(W, D, 20, (c, w, h, ppm) => {
    c.fillStyle = '#5b2a86'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#c9a227'; c.lineWidth = 0.6 * ppm;
    c.beginPath(); c.arc(3 * ppm, 3.2 * ppm, 1.6 * ppm, 0, 7); c.stroke();
    c.fillStyle = '#f3e8ff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `700 ${2.2 * ppm}px "IBM Plex Mono", monospace`; c.fillText('SHT31', w / 2 + 1 * ppm, 3.3 * ppm);
    c.font = `600 ${1.2 * ppm}px "IBM Plex Mono", monospace`;
    ['VIN', 'GND', 'SCL', 'SDA'].forEach((t, j) => c.fillText(t, (W / 2 + (j - 1.5) * PITCH) * ppm, (D - 5.2) * ppm));
  });
  g.add(texturedBox(W, PCB_T, D, new THREE.MeshStandardMaterial({ color: 0x5b2a86, roughness: 0.6 }),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), 0, PCB_T / 2, 0));
  g.add(box(2.5, 0.9, 2.5, mat.chip, 0, PCB_T + 0.45, -0.5));
  const xs = [0, 1, 2, 3].map(j => (j - 1.5) * PITCH);
  headerRow(g, xs, D / 2 - 2.2);
  g.position.set(ox, 0, oz);
  return { group: g, pin: j => V(ox + xs[j], PCB_T, oz + D / 2 - 2.2) };
}

// ---------- jumper wire with Dupont housings ----------
function jumper(scene, a, b, color, lift = 0) {
  const g = new THREE.Group();
  const housing = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.5 });
  const cable = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.45 });
  for (const p of [a, b]) {
    g.add(box(2.5, PLUG_H, 2.5, housing, p.x, p.y + PLASTIC_T + PLUG_H / 2, p.z));
    g.add(box(1.4, 1.2, 1.4, cable, p.x, p.y + PLASTIC_T + PLUG_H + 0.4, p.z));
  }
  const A = V(a.x, a.y + PLASTIC_T + PLUG_H, a.z), B = V(b.x, b.y + PLASTIC_T + PLUG_H, b.z);
  const d = Math.hypot(A.x - B.x, A.z - B.z);
  const peak = Math.max(A.y, B.y) + 8 + d * 0.16 + lift;
  const lerp = t => V(A.x + (B.x - A.x) * t, peak, A.z + (B.z - A.z) * t);
  const curve = new THREE.CatmullRomCurve3([A, V(A.x, A.y + 5, A.z), lerp(0.3), lerp(0.7), V(B.x, B.y + 5, B.z), B], false, 'centripetal');
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 140, 0.6, 10, false), cable);
  tube.castShadow = true;
  g.add(tube);
  scene.add(g);
}

/** Low mains cable lying on the bench. */
function mainsCable(scene, a, b, color) {
  const mid = V((a.x + b.x) / 2, Math.max(a.y, b.y) + 3, (a.z + b.z) / 2);
  const curve = new THREE.CatmullRomCurve3([a, V(a.x + 4, a.y, a.z), mid, V(b.x - 3, b.y + 1, b.z), b], false, 'centripetal');
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 0.9, 10, false), new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
  m.castShadow = true;
  scene.add(m);
}

// ---------- mount ----------
export function mount3D(container, pins, opts = {}) {
  const n = pins.length;
  const sensor = !!opts.sensor;

  const wrap = document.createElement('div');
  wrap.className = 'w3d';
  const canvas = document.createElement('canvas');
  const hint = document.createElement('div');
  hint.className = 'w3d-hint';
  hint.textContent = matchMedia('(pointer: coarse)').matches
    ? 'ลากนิ้วเพื่อหมุน · ใช้สองนิ้วเพื่อซูม/เลื่อน'
    : 'ลากเพื่อหมุน · คลิกที่ภาพแล้วใช้ล้อเมาส์ซูม · คลิกขวาลากเพื่อเลื่อน';
  const views = document.createElement('div');
  views.className = 'w3d-views';
  wrap.append(canvas, hint, views);
  container.replaceChildren(wrap);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xece6da);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  // workbench
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshStandardMaterial({ color: 0xe9e2d4, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(1200, 120, 0xcfc6b4, 0xdcd4c4);
  grid.position.y = 0.02;
  scene.add(grid);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9ad96, 0.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-60, 160, 90);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -160, right: 220, top: 160, bottom: -160, near: 10, far: 500 });
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 4;
  scene.add(sun);

  // ---- parts ----
  const relayWires = [
    { row: 'J2', idx: 18, to: '5V→VCC', target: 'VCC', color: RED },
    { row: 'J3', idx: sensor ? 6 : 0, target: 'GND', color: BLACK },
    ...pins.map((g, k) => {
      const t = J2.indexOf(g);
      return { row: t >= 0 ? 'J2' : 'J3', idx: t >= 0 ? t : J3.indexOf(g), target: `IN${k + 1}`, color: wireColor(k, sensor), ch: k + 1 };
    }),
  ];
  const sensorWires = sensor ? [
    { row: 'J2', idx: 0, j: 0, color: RED },
    { row: 'J3', idx: 0, j: 1, color: BLACK },
    { row: 'J3', idx: 2, j: 2, color: SCL_COLOR },
    { row: 'J3', idx: 5, j: 3, color: SDA_COLOR },
  ] : [];
  const used = new Set([...relayWires, ...sensorWires].map(w => `${w.row}${w.idx}`));

  const esp = buildEsp32(used);
  scene.add(esp.group);
  const RELAY_X = 82;
  const relay = buildRelay(n, RELAY_X);
  scene.add(relay.group);
  let sht = null;
  if (sensor) { sht = buildSht31(10, -48); scene.add(sht.group); }

  relayWires.forEach((w, k) => jumper(scene, esp.pinBase(w.row, w.idx), relay.pin(w.target), w.color, (k % 4) * 2.2));
  sensorWires.forEach((w, k) => jumper(scene, esp.pinBase(w.row, w.idx), sht.pin(w.j), w.color, k * 1.6));

  // mains: COM -> L rail, NO -> load -> N rail
  const LX = RELAY_X + relay.W / 2 + 44, NX = LX + 9;
  const railLen = relay.D + 24;
  const rail = (x, color) => {
    const m = cyl(1.4, railLen, new THREE.MeshStandardMaterial({ color, roughness: 0.4 }), x, 1.4, 0);
    m.rotation.x = Math.PI / 2;
    scene.add(m);
  };
  rail(LX, 0xdc2626);
  rail(NX, 0x2563eb);
  for (let k = 0; k < n; k++) {
    const [no, com] = relay.screws[k];
    const z = relay.chZ(k);
    const lampX = RELAY_X + relay.W / 2 + 22;
    // a small lamp as the load
    scene.add(cyl(2.6, 2.2, mat.white, lampX, 1.1, z - 4));
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(2.6, 20, 14), new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffd36b, emissiveIntensity: 0.25, roughness: 0.2 }));
    bulb.position.set(lampX, 4.6, z - 4);
    bulb.castShadow = true;
    scene.add(bulb);
    mainsCable(scene, com, V(LX, 1.4, z + 1.5), 0xdc2626);
    mainsCable(scene, no, V(lampX - 2.6, 1.2, z - 4), 0xb45309);
    mainsCable(scene, V(lampX + 2.6, 1.2, z - 4), V(NX, 1.4, z - 4), 0x2563eb);
    const name = opts.names?.[k + 1] || `โหลด CH${k + 1}`;
    const s = textSprite(name, { size: 2.4 });
    s.position.set(lampX, 11, z - 4);
    scene.add(s);
  }

  // labels
  const lbl = (text, x, y, z, o) => { const s = textSprite(text, o); s.position.set(x, y, z); scene.add(s); };
  lbl('ESP32-DevKitC', -2, 34, -20, { size: 4.2 });
  lbl(`โมดูลรีเลย์ ${n} ช่อง (5V)`, RELAY_X, 34, -relay.D / 2 - 6, { size: 4.2 });
  lbl('L', LX, 6, relay.D / 2 + 16, { size: 5, color: '#fff', bg: '#dc2626' });
  lbl('N', NX, 6, relay.D / 2 + 16, { size: 5, color: '#fff', bg: '#2563eb' });
  lbl('ไฟบ้าน 220V AC', (LX + NX) / 2, 6, relay.D / 2 + 27, { size: 3 });
  if (sht) lbl('SHT31 (3.3V)', 10, 22, -58, { size: 3.6 });
  // ---- camera: fit the parts (not the floor) ----
  const fitBox = new THREE.Box3();
  scene.children.forEach(o => { if (o !== floor && o !== grid && !o.isLight && !o.isSprite) fitBox.expandByObject(o); });
  const center = fitBox.getCenter(V(0, 0, 0));
  center.y = 6;
  const radius = fitBox.getBoundingSphere(new THREE.Sphere()).radius;
  const span = radius * 2;
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 4000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.minDistance = 40;
  controls.maxDistance = span * 4;
  controls.enableZoom = false;                  // page scrolling stays normal until the user picks the scene
  // distance that fits the bounding sphere for the current aspect ratio
  const fitDist = () => {
    const v = THREE.MathUtils.degToRad(camera.fov) / 2;
    const h = Math.atan(Math.tan(v) * camera.aspect);
    const tight = camera.aspect >= 1.4 ? 0.66 : 0.66 + (1.4 - camera.aspect) * 0.45;  // phones need more room
    return (radius / Math.sin(Math.min(v, h))) * Math.min(tight, 0.95);
  };
  const from = (dx, dy, dz) => center.clone().add(V(dx, dy, dz).normalize().multiplyScalar(fitDist()));
  const VIEWS = {
    'มุมเฉียง': () => [from(-0.28, 0.78, 0.62), center.clone()],
    'มุมบน': () => [from(0, 1, 0.001), center.clone()],
    'ด้านหน้า': () => [from(0, 0.32, 1), center.clone()],
  };
  const setView = name => {
    const [pos, target] = VIEWS[name]();
    camera.position.copy(pos);
    controls.target.copy(target);
    controls.update();
    [...views.children].forEach(b => b.classList.toggle('on', b.textContent === name));
    kick();
  };
  for (const name of Object.keys(VIEWS)) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn small'; b.textContent = name;
    b.addEventListener('click', () => setView(name));
    views.append(b);
  }

  // ---- render on demand ----
  let raf = 0, alive = true;
  const frame = () => {
    raf = 0;
    if (!alive) return;
    const moving = controls.update();
    renderer.render(scene, camera);
    if (moving) kick();
  };
  function kick() { if (!raf && alive) raf = requestAnimationFrame(frame); }
  controls.addEventListener('change', kick);
  const wantZoom = () => { controls.enableZoom = true; hint.classList.add('fade'); };
  canvas.addEventListener('pointerdown', wantZoom);
  canvas.addEventListener('pointerleave', () => { controls.enableZoom = false; });

  const resize = () => {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    kick();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(wrap);
  resize();
  setView('มุมเฉียง');
  // canvas text uses the web fonts: redraw once they are ready
  document.fonts?.ready.then(() => kick());

  return {
    dispose() {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse(o => {
        o.geometry?.dispose();
        for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
      });
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
