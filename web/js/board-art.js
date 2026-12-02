// Photo-like top view of an ESP32-DevKitC (WROOM-32D) in SVG, shared by the pin picker and the
// wiring diagram. Callers draw the header pins themselves (they're interactive / colour-coded);
// this draws everything else and returns the gold fill to use for pins.

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  for (const c of children) if (c != null) n.append(c);
  return n;
}
let seq = 0;

const stops = (...list) => list.map(([o, c, a]) => s('stop', { offset: o, 'stop-color': c, 'stop-opacity': a ?? 1 }));
const lin = (id, x2, y2, ...st) => s('linearGradient', { id, x1: 0, y1: 0, x2, y2 }, ...stops(...st));

/**
 * geo: { x, y, w, h }      PCB outline
 *      pinX(i)             x of header index i (0 = antenna end)
 *      topY, botY          y of the J2 / J3 pin rows
 * Returns { defs, art, pinFill, pinTip, headerY } — append defs + art before the pins.
 */
export function boardArt(geo) {
  const id = `pp${++seq}`;
  const u = (geo.botY - geo.topY) / 152;                  // 1 at the pin picker's size
  const midY = (geo.topY + geo.botY) / 2;
  const right = geo.x + geo.w;

  const defs = s('defs', {},
    s('filter', { id: `${id}-shadow`, x: '-10%', y: '-20%', width: '120%', height: '150%' },
      s('feDropShadow', { dx: 0, dy: 4 * u, stdDeviation: 5 * u, 'flood-color': '#000', 'flood-opacity': 0.35 })),
    s('filter', { id: `${id}-soft`, x: '-20%', y: '-20%', width: '140%', height: '160%' },
      s('feDropShadow', { dx: 0, dy: 1.2 * u, stdDeviation: 1.2 * u, 'flood-color': '#000', 'flood-opacity': 0.55 })),
    lin(`${id}-pcb`, 0, 1, ['0', '#23262d'], ['.5', '#17191e'], ['1', '#0e0f12']),
    lin(`${id}-metal`, 1, 1, ['0', '#f4f6f8'], ['.35', '#c9ced4'], ['.5', '#e9ecef'], ['.75', '#b5bbc2'], ['1', '#d9dde1']),
    lin(`${id}-usb`, 0, 1, ['0', '#eef0f2'], ['.45', '#a9b0b8'], ['1', '#7d858e']),
    lin(`${id}-gold`, 1, 1, ['0', '#f7df8a'], ['.5', '#d4a937'], ['1', '#9c7417']),
    lin(`${id}-plastic`, 0, 1, ['0', '#2b2d31'], ['.5', '#111214'], ['1', '#050506']),
    lin(`${id}-chip`, 0, 1, ['0', '#34373d'], ['1', '#141518']),
    lin(`${id}-modpcb`, 0, 1, ['0', '#1d2433'], ['1', '#101521']),
    s('radialGradient', { id: `${id}-cap`, cx: '35%', cy: '30%', r: '70%' }, ...stops(['0', '#5a5f68'], ['.6', '#1d1f23'], ['1', '#08090a'])),
    s('radialGradient', { id: `${id}-led`, cx: '50%', cy: '50%', r: '50%' }, ...stops(['0', '#ff6b6b'], ['.6', '#ff2d2d', 0.55], ['1', '#ff0000', 0])),
  );
  const F = name => `url(#${id}-${name})`;

  const art = s('g', { class: 'board-art' });
  const add = (...n) => art.append(...n);

  // USB socket sticking out on the left
  const ux = geo.x - 30 * u, uw = 48 * u, uh = 36 * u;
  add(s('rect', { x: ux, y: midY - uh / 2, width: uw, height: uh, rx: 3 * u, fill: F('usb'), stroke: '#6b737c', 'stroke-width': u, filter: F('shadow') }),
    s('rect', { x: ux + 3 * u, y: midY - 7 * u, width: 15 * u, height: 14 * u, rx: 2 * u, fill: '#2a2d31' }),
    s('rect', { x: ux + 5 * u, y: midY - 2.5 * u, width: 11 * u, height: 5 * u, rx: 1 * u, fill: '#c9a227' }));

  // board
  add(s('rect', { x: geo.x, y: geo.y, width: geo.w, height: geo.h, rx: 9 * u, fill: F('pcb'), stroke: '#2f333b', 'stroke-width': 1.5 * u, filter: F('shadow') }),
    s('rect', { x: geo.x + 3 * u, y: geo.y + 3 * u, width: geo.w - 6 * u, height: geo.h - 6 * u, rx: 7 * u, fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.05, 'stroke-width': 2 * u }));

  // black plastic header strips under the pins
  const hx = geo.pinX(18) - 14 * u, hw = geo.pinX(0) - geo.pinX(18) + 28 * u, hh = 22 * u;
  for (const y of [geo.topY, geo.botY])
    add(s('rect', { x: hx, y: y - hh / 2, width: hw, height: hh, rx: 2 * u, fill: F('plastic'), filter: F('soft') }));

  // small passives / LED / chips on the left half (purely decorative)
  const L = geo.x;
  const smd = (x, y, w, h, body = '#b99b6b') => add(
    s('rect', { x, y, width: w, height: h, rx: 0.8 * u, fill: body }),
    s('rect', { x, y, width: w * 0.24, height: h, fill: '#cfd3d8' }),
    s('rect', { x: x + w * 0.76, y, width: w * 0.24, height: h, fill: '#cfd3d8' }));
  // buttons: metal base + round black cap
  const button = (cx, cy) => add(
    s('rect', { x: cx - 12 * u, y: cy - 11 * u, width: 24 * u, height: 22 * u, rx: 2 * u, fill: F('metal'), stroke: '#7b828a', 'stroke-width': 0.8 * u, filter: F('soft') }),
    s('circle', { cx, cy, r: 7.5 * u, fill: F('cap') }));
  button(L + 30 * u, midY - 32 * u);
  button(L + 30 * u, midY + 32 * u);
  add(s('text', { class: 'art-silk', x: L + 47 * u, y: midY - 28 * u, 'font-size': 10 * u }, 'EN'),
    s('text', { class: 'art-silk', x: L + 47 * u, y: midY + 36 * u, 'font-size': 10 * u }, 'Boot'));
  // power LED with glow
  add(s('circle', { cx: L + 84 * u, cy: midY - 40 * u, r: 9 * u, fill: F('led') }),
    s('rect', { x: L + 79 * u, y: midY - 43 * u, width: 10 * u, height: 6 * u, rx: 1 * u, fill: '#ffd0d0' }));
  // USB-UART bridge (QFN)
  const qx = L + 100 * u, qy = midY - 22 * u, qs = 38 * u;
  for (let k = 0; k < 7; k++) {
    const o = qs * (0.14 + k * 0.12);
    add(s('rect', { x: qx + o - 1 * u, y: qy - 2.5 * u, width: 2 * u, height: 3 * u, fill: '#c7ccd2' }),
      s('rect', { x: qx + o - 1 * u, y: qy + qs - 0.5 * u, width: 2 * u, height: 3 * u, fill: '#c7ccd2' }),
      s('rect', { x: qx - 2.5 * u, y: qy + o - 1 * u, width: 3 * u, height: 2 * u, fill: '#c7ccd2' }),
      s('rect', { x: qx + qs - 0.5 * u, y: qy + o - 1 * u, width: 3 * u, height: 2 * u, fill: '#c7ccd2' }));
  }
  add(s('rect', { x: qx, y: qy, width: qs, height: qs, rx: 2 * u, fill: F('chip'), filter: F('soft') }),
    s('circle', { cx: qx + 6 * u, cy: qy + 6 * u, r: 1.6 * u, fill: '#55595f' }),
    s('text', { class: 'art-chip', x: qx + qs / 2, y: qy + qs / 2 + 3 * u, 'text-anchor': 'middle', 'font-size': 7 * u }, 'CP2102'));
  // 3.3 V regulator (SOT-223) with its metal tab
  const rx = L + 160 * u, ry = midY - 24 * u;
  add(s('rect', { x: rx + 4 * u, y: ry - 6 * u, width: 22 * u, height: 8 * u, fill: F('metal') }),
    s('rect', { x: rx, y: ry, width: 30 * u, height: 26 * u, rx: 1.5 * u, fill: F('chip'), filter: F('soft') }));
  for (const k of [0, 1, 2]) add(s('rect', { x: rx + (4 + k * 9.5) * u, y: ry + 26 * u, width: 3.5 * u, height: 6 * u, fill: F('metal') }));
  smd(L + 160 * u, midY + 20 * u, 14 * u, 7 * u);
  smd(L + 182 * u, midY + 20 * u, 14 * u, 7 * u, '#3b3f46');
  smd(L + 210 * u, midY - 22 * u, 12 * u, 6 * u, '#3b3f46');
  smd(L + 210 * u, midY - 8 * u, 12 * u, 6 * u);
  smd(L + 100 * u, midY + 26 * u, 12 * u, 6 * u);
  smd(L + 118 * u, midY + 26 * u, 12 * u, 6 * u, '#3b3f46');
  // board name in silkscreen
  add(s('text', { class: 'art-silk title', x: L + 232 * u, y: midY + 4 * u, 'font-size': 13 * u }, 'ESP32-DevKitC'),
    s('text', { class: 'art-silk', x: L + 232 * u, y: midY + 18 * u, 'font-size': 8 * u, opacity: 0.7 }, 'V4'));

  // WROOM-32D module: dark module PCB, castellated pads, metal can, antenna past the board edge
  const mx = geo.pinX(6) - 8 * u, mTop = geo.topY + 30 * u, mBot = geo.botY - 30 * u;
  const mr = right + 40 * u, mh = mBot - mTop;
  add(s('rect', { x: mx, y: mTop, width: mr - mx, height: mh, rx: 3 * u, fill: F('modpcb'), stroke: '#2c3447', 'stroke-width': u, filter: F('shadow') }));
  for (let px = mx + 8 * u; px < geo.pinX(0) + 14 * u; px += 10 * u)
    add(s('rect', { x: px, y: mTop - 1 * u, width: 5 * u, height: 5 * u, fill: F('gold') }),
      s('rect', { x: px, y: mBot - 4 * u, width: 5 * u, height: 5 * u, fill: F('gold') }));
  const cx = mx + 8 * u, cw = geo.pinX(0) + 12 * u - cx;
  add(s('rect', { x: cx, y: mTop + 7 * u, width: cw, height: mh - 14 * u, rx: 2 * u, fill: F('metal'), stroke: '#8d949c', 'stroke-width': 0.8 * u }),
    s('rect', { x: cx + 3 * u, y: mTop + 10 * u, width: cw - 6 * u, height: mh - 20 * u, rx: 1.5 * u, fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.5, 'stroke-width': 0.8 * u }),
    s('text', { class: 'art-can', x: cx + cw / 2, y: mTop + mh / 2 - 6 * u, 'text-anchor': 'middle', 'font-size': 15 * u, 'font-weight': 700 }, 'ESPRESSIF'),
    s('text', { class: 'art-can', x: cx + cw / 2, y: mTop + mh / 2 + 10 * u, 'text-anchor': 'middle', 'font-size': 10 * u }, 'ESP32-WROOM-32D'),
    s('text', { class: 'art-can', x: cx + cw / 2, y: mTop + mh / 2 + 23 * u, 'text-anchor': 'middle', 'font-size': 7 * u, opacity: 0.7 }, 'Wi-Fi · Bluetooth'));
  // meander PCB antenna
  const ax = geo.pinX(0) + 20 * u, aTop = mTop + 10 * u, aLen = mh - 20 * u;
  const zig = Array.from({ length: 6 }, (_, k) => `v${k % 2 ? -aLen : aLen}h${(mr - ax - 8 * u) / 6}`).join('');
  add(s('path', { d: `M${ax} ${aTop}${zig}`, fill: 'none', stroke: F('gold'), 'stroke-width': 2.4 * u, 'stroke-linejoin': 'miter' }));

  return {
    defs, art,
    pinFill: F('gold'),
    pinTipFill: '#0b0c0e',
    headerHalf: hh / 2,
  };
}
