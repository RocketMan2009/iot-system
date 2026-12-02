// Interactive ESP32-DevKitC V4 (WROOM-32D) pinout: click safe GPIOs to assign relay channels.
// Drawn as the board lies on the table (USB left, antenna right). Header arrays list pin 1 first
// (pin 1 = antenna end): J2 = top row, J3 = bottom row.
import { el } from './util.js';

// Must match SAFE_PINS in firmware/src/main.cpp — the firmware re-validates anyway.
export const SAFE_PINS = [4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];
export const DEFAULT_PINS = [16, 17, 18, 19, 23, 25, 26, 27];

export const J2 = ['3V3', 'EN', 36, 39, 34, 35, 32, 33, 25, 26, 27, 14, 12, 'GND', 13, 9, 10, 11, '5V'];   // top row
export const J3 = ['GND', 23, 22, 1, 3, 21, 'GND', 19, 18, 5, 17, 16, 4, 0, 2, 15, 8, 7, 6];             // bottom row
export const ALIAS = { 36: 'VP', 39: 'VN', 1: 'TX', 3: 'RX', 9: 'D2', 10: 'D3', 11: 'CMD', 8: 'D1', 7: 'D0', 6: 'CLK' };

// kind -> [css class, Thai reason shown in tooltip / legend]
const KINDS = {
  safe:    ['safe', 'ใช้ต่อรีเลย์ได้'],
  caution: ['caution', 'ใช้ได้ แต่มีข้อควรระวัง'],
  strap:   ['strap', 'strapping pin — มีผลตอนบูต ห้ามต่อรีเลย์'],
  flash:   ['flash', 'ต่อกับ SPI flash — ห้ามใช้เด็ดขาด'],
  input:   ['input', 'input only — ขับรีเลย์ไม่ได้'],
  uart:    ['uart', 'UART0 ใช้คุยกับคอมผ่าน USB'],
  power:   ['power', 'ขาไฟเลี้ยง / ควบคุม'],
};
const CAUTION_NOTE = {
  14: 'GPIO14 มีสัญญาณ PWM สั้น ๆ ตอนบูต รีเลย์อาจกระตุกครั้งเดียว',
  21: 'GPIO21 = SDA ของเซ็นเซอร์ SHT31 — เลือกเป็นรีเลย์ได้ถ้าไม่ใช้เซ็นเซอร์',
  22: 'GPIO22 = SCL ของเซ็นเซอร์ SHT31 — เลือกเป็นรีเลย์ได้ถ้าไม่ใช้เซ็นเซอร์',
};

export function kindOf(p) {
  if (typeof p === 'string') return 'power';
  if ([6, 7, 8, 9, 10, 11].includes(p)) return 'flash';
  if ([0, 2, 5, 12, 15].includes(p)) return 'strap';
  if ([34, 35, 36, 39].includes(p)) return 'input';
  if ([1, 3].includes(p)) return 'uart';
  if (CAUTION_NOTE[p]) return 'caution';
  return 'safe';
}

const pinName = p => (typeof p === 'string' ? p : ALIAS[p] ? `${ALIAS[p]} (GPIO${p})` : `GPIO${p}`);

/** "J3 ขาที่ 12 (แถวล่าง)" for a GPIO, or "" if it isn't on a header. Pin 1 = antenna end. */
export function headerPosition(gpio) {
  let i = J2.indexOf(gpio);
  if (i >= 0) return `J2 ขาที่ ${i + 1} (แถวบน)`;
  i = J3.indexOf(gpio);
  return i >= 0 ? `J3 ขาที่ ${i + 1} (แถวล่าง)` : '';
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  for (const c of children) n.append(c);
  return n;
}

/**
 * Renders the board into `container`. Returns { getPins, setPins }.
 * opts.onChange(pins) fires after every user change.
 */
export function createPinPicker(container, opts = {}) {
  let pins = [...DEFAULT_PINS];
  // Drawn like the real board seen from the top: USB + EN/BOOT on the left, antenna on the right,
  // J2 along the top edge and J3 along the bottom, pin 1 of each header at the antenna end.
  const W = 820, H = 400, PITCH = 32, X0 = 104;
  const TOP_Y = 124, BOT_Y = 276;
  const colX = i => X0 + (18 - i) * PITCH;        // header index -> x (index 0 = antenna end = right)

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'board', role: 'group', 'aria-label': 'ESP32-DevKitC pinout' });
  const zig = Array.from({ length: 5 }, (_, k) => `v${k % 2 ? -64 : 64}h10`).join('');
  svg.append(
    s('rect', { class: 'usb', x: 38, y: 182, width: 46, height: 36, rx: 4 }),
    s('rect', { class: 'usb-mouth', x: 42, y: 192, width: 10, height: 16, rx: 2 }),
    s('rect', { class: 'pcb', x: 70, y: 106, width: 642, height: 188, rx: 10 }),
    // components on the left half
    s('rect', { class: 'btn-hw', x: 88, y: 158, width: 26, height: 24, rx: 3 }),
    s('circle', { class: 'btn-cap', cx: 101, cy: 170, r: 7 }),
    s('text', { class: 'silk', x: 120, y: 174 }, 'EN'),
    s('rect', { class: 'btn-hw', x: 88, y: 218, width: 26, height: 24, rx: 3 }),
    s('circle', { class: 'btn-cap', cx: 101, cy: 230, r: 7 }),
    s('text', { class: 'silk', x: 120, y: 234 }, 'Boot'),
    s('rect', { class: 'led', x: 150, y: 160, width: 12, height: 6, rx: 1 }),
    s('rect', { class: 'ic', x: 170, y: 180, width: 46, height: 46, rx: 3 }),
    s('text', { class: 'silk tiny-silk', x: 193, y: 240, 'text-anchor': 'middle' }, 'USB-UART'),
    s('rect', { class: 'ic', x: 240, y: 172, width: 32, height: 44, rx: 2 }),
    s('rect', { class: 'ic', x: 290, y: 186, width: 18, height: 12, rx: 1 }),
    s('rect', { class: 'ic', x: 316, y: 186, width: 18, height: 12, rx: 1 }),
    s('text', { class: 'silk title', x: 300, y: 232, 'text-anchor': 'middle' }, 'ESP32-DevKitC'),
    // WROOM module: metal can + PCB antenna hanging past the board edge
    s('rect', { class: 'module', x: 482, y: 156, width: 270, height: 92, rx: 4 }),
    s('rect', { class: 'shield', x: 490, y: 163, width: 184, height: 78, rx: 3 }),
    s('text', { class: 'chip-label', x: 582, y: 200, 'text-anchor': 'middle' }, 'ESP32'),
    s('text', { class: 'chip-sub', x: 582, y: 220, 'text-anchor': 'middle' }, 'WROOM-32D'),
    s('path', { class: 'antenna', d: `M688 170${zig}` }),
    s('text', { class: 'silk', x: 86, y: TOP_Y + 4, 'text-anchor': 'end' }, 'J2'),
    s('text', { class: 'silk', x: 86, y: BOT_Y + 4, 'text-anchor': 'end' }, 'J3'),
    s('text', { class: 'tiny', x: 61, y: 236, 'text-anchor': 'middle' }, 'USB'),
  );

  const pinEls = new Map();   // gpio -> { g, badge, badgeText }
  const addPin = (p, i, row) => {
    const top = row === 'J2';
    const x = colX(i);
    const y = top ? TOP_Y : BOT_Y;
    const kind = kindOf(p);
    const [cls, reason] = KINDS[kind];
    const clickable = kind === 'safe' || kind === 'caution';
    const tip = `${pinName(p)} — ${CAUTION_NOTE[p] || reason} · ${row} ขาที่ ${i + 1}`;
    const silk = typeof p === 'number' ? (ALIAS[p] || `${p}`) : p;    // what is printed on the board
    // badges in two staggered lanes so neighbouring channels never overlap
    const lane = (18 - i) % 2;
    const by = top ? (lane ? 50 : 18) : (lane ? 322 : 354);

    const g = s('g', { class: `pin ${cls}${clickable ? ' clickable' : ''}`, 'data-gpio': typeof p === 'number' ? p : '' });
    g.append(
      s('title', {}, tip),
      s('rect', { class: 'hit', x: x - 15, y: top ? 10 : BOT_Y - 14, width: 30, height: top ? TOP_Y + 14 - 10 : H - 10 - (BOT_Y - 14), rx: 6 }),
      s('rect', { class: 'pad', x: x - 8, y: y - 8, width: 16, height: 16, rx: 3 }),
      s('circle', { class: 'hole', cx: x, cy: y, r: 3.5 }),
      s('text', { class: 'pin-label', x, y: top ? y + 24 : y - 16, 'text-anchor': 'middle' }, silk),
    );
    let badge = null, badgeText = null;
    if (clickable) {
      g.append(s('line', { class: 'lead', x1: x, y1: top ? by + 22 : y + 10, x2: x, y2: top ? y - 10 : by }));
      badge = s('rect', { class: 'badge', x: x - 20, y: by, width: 40, height: 22, rx: 11 });
      badgeText = s('text', { class: 'badge-text', x, y: by + 15, 'text-anchor': 'middle' });
      g.append(badge, badgeText);
      g.setAttribute('tabindex', '0');
      g.setAttribute('role', 'button');
      g.setAttribute('aria-label', tip);
      const toggle = () => {
        pins = pins.includes(p) ? pins.filter(x => x !== p) : pins.length < SAFE_PINS.length ? [...pins, p] : pins;
        paint();
        opts.onChange?.(pins);
      };
      g.addEventListener('click', toggle);
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
      pinEls.set(p, { g, badge, badgeText });
    }
    svg.append(g);
  };
  J2.forEach((p, i) => addPin(p, i, 'J2'));
  J3.forEach((p, i) => addPin(p, i, 'J3'));

  function paint() {
    for (const [gpio, { g, badgeText }] of pinEls) {
      const idx = pins.indexOf(gpio);
      g.classList.toggle('selected', idx >= 0);
      badgeText.textContent = idx >= 0 ? `CH${idx + 1}` : '';
    }
  }

  const legend = el('div', { class: 'pin-legend' },
    ...[['safe', 'เลือกได้'], ['caution', 'เลือกได้ (ระวัง)'], ['strap', 'strapping'], ['flash', 'flash ห้ามใช้'], ['input', 'input only'], ['uart', 'USB serial'], ['power', 'ไฟเลี้ยง']]
      .map(([k, t]) => el('span', { class: `lg ${k}` }, el('i'), t)));

  container.replaceChildren(svg, legend);
  paint();

  return {
    getPins: () => [...pins],
    setPins(list) {
      pins = (list || []).filter(p => SAFE_PINS.includes(p));
      paint();
    },
  };
}
