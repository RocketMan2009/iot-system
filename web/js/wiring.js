// Dynamic wiring diagram: ESP32-DevKitC -> N-channel relay module -> AC loads.
// Redrawn from the current relay pin list (CH1 = pins[0] ...), so it always matches the firmware's pin map.
import { el } from './util.js';
import { J2, J3, ALIAS } from './pin-picker.js';

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  for (const c of children) if (c != null) n.append(c);
  return n;
}

// Distinct, readable on light and dark backgrounds.
const WIRE_COLORS = ['#eab308', '#f97316', '#22c55e', '#06b6d4', '#a855f7', '#ec4899', '#84cc16', '#14b8a6',
  '#f43f5e', '#8b5cf6', '#0ea5e9', '#d946ef', '#facc15', '#10b981', '#fb923c'];
// With the SHT31 drawn, yellow and purple belong to its SDA/SCL wires, so relays skip them.
const NO_SENSOR_HUES = new Set(['#eab308', '#facc15', '#a855f7', '#8b5cf6', '#d946ef']);
const RELAY_COLORS_WITH_SENSOR = WIRE_COLORS.filter(c => !NO_SENSOR_HUES.has(c));
export const wireColor = (i, sensor = false) => {
  const list = sensor ? RELAY_COLORS_WITH_SENSOR : WIRE_COLORS;
  return list[i % list.length];
};
const RED = '#dc2626', BLACK = 'var(--wire-gnd)', BLUE = '#2563eb';

// ---- layout constants ----
// The board is drawn as it lies on the table (like the photo / pin picker): USB + EN/Boot on the left,
// WROOM antenna on the right, J2 along the top edge and J3 along the bottom, pin 1 at the antenna end.
const PITCH = 24;
const PX0 = 110;                                 // x of the pin furthest from the antenna (J2 5V / J3 CLK)
const pinX = i => PX0 + (18 - i) * PITCH;        // header index -> x
const PCB_X = 70, PCB_R = pinX(0) + 34;          // board outline
const ANT_R = PCB_R + 34;                        // antenna overhang
const BOARD_H = 150;                             // top row at +14, bottom row at +136
const LANE = 9;                                  // spacing of parallel wires
const MOD_W = 236;                               // relay module
const ROW = 56;                                  // height of one relay channel

const tagText = p => (typeof p === 'number' ? (ALIAS[p] ? `${ALIAS[p]}·${p}` : `GPIO${p}`) : p === '5V' ? '5V0' : p);
const silkText = p => (typeof p === 'number' ? (ALIAS[p] || String(p)) : p);

function fanIcon(x, y) {
  const g = s('g', { class: 'load-icon', transform: `translate(${x} ${y})` });
  g.append(s('circle', { r: 15 }));
  for (const a of [0, 120, 240]) g.append(s('ellipse', { cx: 0, cy: -7, rx: 3.6, ry: 7, transform: `rotate(${a})` }));
  g.append(s('circle', { r: 2.5, class: 'hub' }));
  return g;
}

// ---- SHT31 (optional): sits above the board, its pins left-to-right VIN GND SCL SDA ----
const SCL_COLOR = '#a855f7', SDA_COLOR = '#eab308';
const SENSOR_DEFS = [
  { pin: 'VIN', row: 'J2', idx: 0, color: RED, title: '3V3 (บอร์ด) → VIN ของ SHT31 (ห้ามต่อ 5V)' },
  { pin: 'GND', row: 'J3', idx: 0, color: BLACK, cls: 'gnd', title: 'GND (บอร์ด) → GND ของ SHT31' },
  { pin: 'SCL', row: 'J3', idx: 2, color: SCL_COLOR, title: 'GPIO22 → SCL ของ SHT31 (I²C clock)' },
  { pin: 'SDA', row: 'J3', idx: 5, color: SDA_COLOR, title: 'GPIO21 → SDA ของ SHT31 (I²C data)' },
];

/**
 * Renders the wiring for `pins` into `container` (replacing its content).
 * opts.names: { [ch]: "ชื่อโหลด" } optional labels for loads.
 * opts.sensor: also draw the SHT31 module (I2C: SDA GPIO21, SCL GPIO22) above the board.
 */
export function renderWiring(container, pins, opts = {}) {
  const n = pins.length;
  if (!n) {
    container.replaceChildren(el('div', { class: 'sched-empty' }, 'ยังไม่ได้เลือกขารีเลย์ — เลือกขาในแท็บ “ตั้งค่าบอร์ด (USB)”'));
    return;
  }
  const sensor = !!opts.sensor;

  // ---- relay wires: header pin -> module pin ----
  const relayWires = [
    { label: '5V', row: 'J2', idx: 18, color: RED, cls: 'vcc', title: '5V (บอร์ด) → VCC ของโมดูลรีเลย์', target: 'vcc' },
    // with the sensor, its GND takes the GND at the antenna end and the relay module uses the one next to GPIO21
    { label: 'GND', row: 'J3', idx: sensor ? 6 : 0, color: BLACK, cls: 'gnd', title: 'GND (บอร์ด) → GND ของโมดูลรีเลย์', target: 'gnd' },
    ...pins.map((g, k) => {
      const t = J2.indexOf(g);
      return { label: `GPIO${g}`, row: t >= 0 ? 'J2' : 'J3', idx: t >= 0 ? t : J3.indexOf(g), color: wireColor(k, sensor), ch: k + 1,
        title: `GPIO${g} → IN${k + 1} (รีเลย์ช่อง ${k + 1})`, target: k };
    }),
  ];
  const sensorWires = sensor ? SENSOR_DEFS.map(d => ({ ...d })) : [];

  // ---- vertical layout ----
  const topRelay = relayWires.filter(w => w.row === 'J2').sort((a, b) => a.idx - b.idx);       // antenna end first
  const botAll = [...sensorWires.filter(w => w.row === 'J3'), ...relayWires.filter(w => w.row === 'J3')];
  const SENSOR_H = sensor ? 112 : 0;
  // above the board: sensor crossing lanes (one per sensor wire) then the top-row relay lanes
  const overTop = 18 + SENSOR_H + (sensor ? sensorWires.length * LANE + 14 : 0);
  const BOARD_Y = overTop + topRelay.length * LANE + 26;
  const TOP_Y = BOARD_Y + 14, BOT_Y = BOARD_Y + BOARD_H - 14;

  // top-row relay wires: pin nearest the antenna gets the lane nearest the board (no crossings)
  topRelay.forEach((w, j) => { w.hy = BOARD_Y - 14 - j * LANE; });
  // bottom-row wires: sensor wires take the lanes nearest the board, then relays, antenna end first
  const botSensor = botAll.filter(w => w.pin).sort((a, b) => a.idx - b.idx);
  const botRelay = botAll.filter(w => !w.pin).sort((a, b) => a.idx - b.idx);
  [...botSensor, ...botRelay].forEach((w, j) => { w.hy = BOARD_Y + BOARD_H + 14 + j * LANE; });
  const belowLanes = BOARD_Y + BOARD_H + 14 + botAll.length * LANE;

  // sensor: VIN (leftmost pin) on the lowest crossing lane and the leftmost riser, so the four never cross
  const S_X = pinX(9), S_W = 190, S_TOP = 18, S_PIN_Y = S_TOP + SENSOR_H - 22;
  sensorWires.forEach((w, k) => {
    w.px = S_X + 26 + k * 44;
    w.oy = overTop - 14 - (sensorWires.length - 1 - k) * LANE;    // k=0 lowest
    w.rx = ANT_R + 14 + k * LANE;                                  // riser right of the board (bottom-row wires)
  });

  // relay module to the right; risers between board and module, one lane per wire
  const RISERS = ANT_R + 14 + sensorWires.length * LANE + 18;
  const MOD_X = RISERS + relayWires.length * LANE + 26;
  const MOD_TOP = BOARD_Y - 4;
  const vccY = MOD_TOP + 34, gndY = MOD_TOP + 60;
  const chY = k => MOD_TOP + 106 + k * ROW;
  const MOD_BOTTOM = chY(n - 1) + 40;
  const targetY = w => (w.target === 'vcc' ? vccY : w.target === 'gnd' ? gndY : chY(w.target));
  // lanes: wires to higher targets use lanes closer to the module (fewer crossings)
  [...relayWires].sort((a, b) => targetY(a) - targetY(b)).forEach((w, rank) => { w.vx = MOD_X - 22 - rank * LANE; });

  const LOAD_X = MOD_X + MOD_W + 74, L_BUS = LOAD_X + 74, N_BUS = L_BUS + 44;
  const W = N_BUS + 40;
  const H = Math.max(belowLanes, MOD_BOTTOM) + 60;

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'wiring', role: 'img',
    'aria-label': `วงจรต่อ ESP32 กับโมดูลรีเลย์ ${n} ช่อง${sensor ? ' และเซ็นเซอร์ SHT31' : ''}` });

  // ---- ESP32-DevKitC (top view) ----
  const used = new Map([...relayWires, ...sensorWires].map(w => [`${w.row}${w.idx}`, w]));
  const midY = BOARD_Y + BOARD_H / 2;
  const zig = Array.from({ length: 5 }, (_, k) => `v${k % 2 ? -62 : 62}h9`).join('');
  const board = s('g', { class: 'w-board' });
  board.append(
    s('rect', { class: 'usb', x: PCB_X - 34, y: midY - 18, width: 44, height: 36, rx: 4 }),
    s('rect', { class: 'pcb', x: PCB_X, y: BOARD_Y, width: PCB_R - PCB_X, height: BOARD_H, rx: 10 }),
    s('rect', { class: 'btn-hw', x: PCB_X + 12, y: midY - 32, width: 22, height: 20, rx: 3 }),
    s('text', { class: 'silk', x: PCB_X + 40, y: midY - 18 }, 'EN'),
    s('rect', { class: 'btn-hw', x: PCB_X + 12, y: midY + 12, width: 22, height: 20, rx: 3 }),
    s('text', { class: 'silk', x: PCB_X + 40, y: midY + 26 }, 'Boot'),
    s('rect', { class: 'ic', x: PCB_X + 84, y: midY - 20, width: 40, height: 40, rx: 3 }),
    s('rect', { class: 'ic', x: PCB_X + 138, y: midY - 22, width: 28, height: 40, rx: 2 }),
    s('text', { class: 'silk title', x: PCB_X + 200, y: midY + 4 }, 'ESP32-DevKitC'),
    s('rect', { class: 'module', x: pinX(6) - 4, y: BOARD_Y + 36, width: ANT_R - pinX(6) + 4, height: BOARD_H - 72, rx: 4 }),
    s('rect', { class: 'shield', x: pinX(6) + 2, y: BOARD_Y + 42, width: pinX(0) - pinX(6) + 8, height: BOARD_H - 84, rx: 3 }),
    s('text', { class: 'chip', x: (pinX(6) + pinX(0)) / 2 + 6, y: midY - 2, 'text-anchor': 'middle' }, 'ESPRESSIF'),
    s('text', { class: 'chip-sub', x: (pinX(6) + pinX(0)) / 2 + 6, y: midY + 13, 'text-anchor': 'middle' }, 'ESP32-WROOM-32'),
    s('path', { class: 'antenna', d: `M${pinX(0) + 20} ${midY - 31}${zig}` }),
    s('text', { class: 'silk', x: PCB_X + 8, y: TOP_Y + 4 }, 'J2'),
    s('text', { class: 'silk', x: PCB_X + 8, y: BOT_Y + 4 }, 'J3'),
  );
  const header = (list, row) => list.forEach((p, i) => {
    const x = pinX(i), top = row === 'J2';
    const y = top ? TOP_Y : BOT_Y;
    const w = used.get(`${row}${i}`);
    board.append(
      s('rect', { class: `pin${w ? ' used' : ''}`, x: x - 7, y: y - 7, width: 14, height: 14, rx: 3, style: w ? `fill:${w.color}` : null }),
      s('circle', { class: 'hole', cx: x, cy: y, r: 2.6 }),
      s('text', { class: `silk${w ? ' used' : ''}`, x, y: top ? y + 21 : y - 14, 'text-anchor': 'middle' }, silkText(p)),
      w ? s('title', {}, `${tagText(p)} · ${row} ขาที่ ${i + 1}`) : null,
    );
  });
  header(J2, 'J2');
  header(J3, 'J3');
  svg.append(board);

  // ---- relay module ----
  const mod = s('g', { class: 'w-relay' });
  mod.append(
    s('rect', { class: 'rpcb', x: MOD_X, y: MOD_TOP, width: MOD_W, height: MOD_BOTTOM - MOD_TOP, rx: 10 }),
    s('text', { class: 'rtitle', x: MOD_X + MOD_W / 2, y: MOD_TOP - 10, 'text-anchor': 'middle' }, `โมดูลรีเลย์ ${n} ช่อง (5V)`),
  );
  const modPin = (y, label) => mod.append(
    s('circle', { class: 'rpin', cx: MOD_X + 14, cy: y, r: 5 }),
    s('text', { class: 'rpin-label', x: MOD_X + 26, y: y + 4 }, label));
  modPin(vccY, 'VCC');
  modPin(gndY, 'GND');
  for (let k = 0; k < n; k++) {
    const y = chY(k);
    modPin(y, `IN${k + 1}`);
    mod.append(
      s('rect', { class: 'relay-cube', x: MOD_X + 68, y: y - 22, width: 104, height: 44, rx: 3 }),
      s('text', { class: 'cube-text', x: MOD_X + 120, y: y - 3, 'text-anchor': 'middle' }, 'SRD-05VDC'),
      s('text', { class: 'cube-text', x: MOD_X + 120, y: y + 11, 'text-anchor': 'middle' }, `K${k + 1}`),
      s('rect', { class: 'terminal', x: MOD_X + 180, y: y - 26, width: 32, height: 52, rx: 3 }),
    );
    for (const [dy, t] of [[-16, 'NO'], [0, 'COM'], [16, 'NC']]) {
      mod.append(
        s('circle', { class: 'screw', cx: MOD_X + 196, cy: y + dy, r: 5.5 }),
        s('text', { class: 'term-label', x: MOD_X + 218, y: y + dy + 3 }, t));
    }
  }
  svg.append(mod);

  // ---- mains side: COM -> L, NO -> load -> N ----
  const mains = s('g', { class: 'w-mains' });
  const busTop = chY(0) - 34, busBottom = MOD_BOTTOM + 20;
  for (let k = 0; k < n; k++) {
    const y = chY(k);
    const comX = MOD_X + 196;
    const loadY = y - 16;
    const name = opts.names?.[k + 1];
    mains.append(
      s('polyline', { class: 'ac l', points: `${comX + 6},${y} ${L_BUS},${y}` }),
      s('polyline', { class: 'ac l', points: `${comX + 6},${loadY} ${LOAD_X - 15},${loadY}` }),
      // load -> N, hopping over the L bus
      s('path', { class: 'ac n', d: `M${LOAD_X + 15} ${loadY}H${L_BUS - 6}a6 6 0 0 1 12 0H${N_BUS}` }),
      fanIcon(LOAD_X, loadY),
      s('text', { class: 'load-label', x: LOAD_X, y: loadY - 21, 'text-anchor': 'middle' }, name ? `${name}` : `โหลด CH${k + 1}`),
      s('circle', { class: 'joint l', cx: L_BUS, cy: y, r: 3.5 }),
      s('circle', { class: 'joint n', cx: N_BUS, cy: loadY, r: 3.5 }),
    );
  }
  mains.append(
    s('line', { class: 'bus l', x1: L_BUS, y1: busTop, x2: L_BUS, y2: busBottom }),
    s('line', { class: 'bus n', x1: N_BUS, y1: busTop, x2: N_BUS, y2: busBottom }),
    s('text', { class: 'bus-label l', x: L_BUS, y: busBottom + 26, 'text-anchor': 'middle' }, 'L'),
    s('text', { class: 'bus-label n', x: N_BUS, y: busBottom + 26, 'text-anchor': 'middle' }, 'N'),
    s('text', { class: 'mains-note', x: (L_BUS + N_BUS) / 2, y: busTop - 12, 'text-anchor': 'middle' }, 'ไฟบ้าน 220V AC'),
  );
  svg.append(mains);

  // ---- SHT31 ----
  if (sensor) {
    const g = s('g', { class: 'w-sensor' });
    g.append(
      s('rect', { class: 'spcb', x: S_X, y: S_TOP, width: S_W, height: S_PIN_Y - S_TOP + 14, rx: 8 }),
      s('circle', { class: 'shole', cx: S_X + 22, cy: S_TOP + 24, r: 12 }),
      s('text', { class: 'stitle', x: S_X + 44, y: S_TOP + 29 }, 'SHT31'),
      s('rect', { class: 'schip', x: S_X + 140, y: S_TOP + 12, width: 24, height: 24, rx: 3 }),
      s('text', { class: 'ssub', x: S_X + S_W / 2, y: S_TOP + 52, 'text-anchor': 'middle' }, 'อุณหภูมิ / ความชื้น · I²C'),
      s('text', { class: 'rtitle', x: S_X + S_W + 12, y: S_TOP + 28 }, 'เซ็นเซอร์ SHT31 (3.3V)'),
    );
    for (const w of sensorWires) g.append(
      s('circle', { class: 'rpin', cx: w.px, cy: S_PIN_Y, r: 5 }),
      s('text', { class: 'rpin-label', x: w.px, y: S_PIN_Y - 10, 'text-anchor': 'middle' }, w.pin));
    svg.append(g);
  }

  // ---- low-voltage wires (drawn last so they sit on top) ----
  const layer = s('g', { class: 'w-wires' });
  const draw = (w, pts, end) => {
    const points = pts.map(p => p.join(',')).join(' ');
    layer.append(s('g', { class: `wire ${w.cls || ''}`, 'data-ch': w.ch ?? '' },
      s('title', {}, w.title),
      s('polyline', { class: 'halo', points }),
      s('polyline', { class: 'core', points, style: `stroke:${w.color}` }),
      s('circle', { class: 'end', cx: end[0], cy: end[1], r: 4, style: `fill:${w.color}` })));
  };
  for (const w of relayWires) {
    const x = pinX(w.idx), ty = targetY(w);
    const y = w.row === 'J2' ? TOP_Y - 7 : BOT_Y + 7;
    draw(w, [[x, y], [x, w.hy], [w.vx, w.hy], [w.vx, ty], [MOD_X + 14, ty]], [MOD_X + 14, ty]);
  }
  for (const w of sensorWires) {
    const x = pinX(w.idx);
    const pts = w.row === 'J2'
      ? [[x, TOP_Y - 7], [x, w.oy], [w.px, w.oy], [w.px, S_PIN_Y]]
      : [[x, BOT_Y + 7], [x, w.hy], [w.rx, w.hy], [w.rx, w.oy], [w.px, w.oy], [w.px, S_PIN_Y]];
    draw(w, pts, [w.px, S_PIN_Y]);
  }
  svg.append(layer);
  container.replaceChildren(svg);
}

/** Connection table rows matching the diagram. */
export function wiringTable(pins, sensor = false) {
  const row = (color, from, to, note) => el('tr', {},
    el('td', {}, el('span', { class: 'swatch', style: `background:${color}` })),
    el('td', { class: 'mono' }, from), el('td', {}, '→'), el('td', { class: 'mono' }, to), el('td', { class: 'muted' }, note));
  const where = g => `${J2.includes(g) ? `J2 ขาที่ ${J2.indexOf(g) + 1} แถวบน` : `J3 ขาที่ ${J3.indexOf(g) + 1} แถวล่าง`}`;
  return el('table', { class: 'pinmap wiring-table' },
    el('thead', {}, el('tr', {}, el('th', {}), el('th', {}, 'ESP32-DevKitC'), el('th', {}), el('th', {}, 'ต่อไปที่'), el('th', {}, 'หมายเหตุ'))),
    el('tbody', {},
      row(RED, '5V (J2 ขาที่ 19 แถวบน ฝั่ง USB)', 'รีเลย์ VCC / DC+', 'ไฟเลี้ยงคอยล์รีเลย์'),
      row('#1f2328', sensor ? 'GND (J3 ขาที่ 7 แถวล่าง)' : 'GND (J3 ขาที่ 1 แถวล่าง ฝั่งเสาอากาศ)', 'รีเลย์ GND / DC-', 'กราวด์ร่วม'),
      ...pins.map((g, k) => row(wireColor(k, sensor), `GPIO${g} (${where(g)})`, `รีเลย์ IN${k + 1}`, `สั่งรีเลย์ช่อง ${k + 1}`)),
      ...(sensor ? [
        row(RED, '3V3 (J2 ขาที่ 1 แถวบน ฝั่งเสาอากาศ)', 'SHT31 VIN', 'ไฟเลี้ยงเซ็นเซอร์ 3.3V (ห้ามใช้ 5V)'),
        row('#1f2328', 'GND (J3 ขาที่ 1 แถวล่าง ฝั่งเสาอากาศ)', 'SHT31 GND', 'กราวด์'),
        row(SCL_COLOR, 'GPIO22 (J3 ขาที่ 3 แถวล่าง)', 'SHT31 SCL', 'I²C clock'),
        row(SDA_COLOR, 'GPIO21 (J3 ขาที่ 6 แถวล่าง)', 'SHT31 SDA', 'I²C data'),
      ] : []),
    ));
}
