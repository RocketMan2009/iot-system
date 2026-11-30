// "📚 บทเรียน" — โหมดสอน: เลือกระดับ → เลือกบท → อ่านหลักการ → ติ๊กความปลอดภัย →
// ลงมือทำ → ภารกิจที่เว็บตรวจเองจากบอร์ดจริง → แบบทดสอบ → แบบฝึกหัด
// ใช้ข้อมูลเดียวกับแดชบอร์ด (onBrokerChange) ไม่ส่งคำสั่งใดๆ ไปที่บอร์ด
// ยกเว้นเครื่องวัด latency ที่ผู้เรียนกดเอง
import { el, store, toast } from './util.js';
import { onBrokerChange, brokerConnected, sendRelay } from './mqtt-dashboard.js';
import { LEVELS, LESSONS } from './lessons-data.js';

const KEY = 'hub.learn';
let st = { level: null, open: null, safety: {}, quiz: {}, passed: {}, self: {}, ...(store(KEY) || {}) };
const save = () => store(KEY, st);

let root, showTab;
let devices = new Map();
let deviceId = null;            // board used for checks
let liveTimer = null;

// ---------- what the web has seen since the page opened ----------
const seen = {
  relay: new Map(),     // `${id}/${ch}` -> last bool
  relayOn: new Set(),   // ids that switched to ON while watched
  relayOff: new Set(),
  status: new Map(),    // id -> last status
  flips: new Map(),     // id -> Set of statuses changed to
  sensorT: new Map(),   // id -> {min,max}
  sensorH: new Map(),
};
const latency = { samples: [], running: false };

function observe(devs) {
  for (const [id, d] of devs) {
    for (const [ch, on] of Object.entries(d.states || {})) {
      const k = `${id}/${ch}`;
      if (seen.relay.has(k) && seen.relay.get(k) !== on) (on ? seen.relayOn : seen.relayOff).add(id);
      seen.relay.set(k, on);
    }
    const prev = seen.status.get(id);
    if (prev && d.status && prev !== d.status) {
      if (!seen.flips.has(id)) seen.flips.set(id, new Set());
      seen.flips.get(id).add(d.status);
    }
    if (d.status) seen.status.set(id, d.status);
    const s = d.sensor;
    if (s?.ok && Number.isFinite(s.t)) {
      for (const [map, v] of [[seen.sensorT, s.t], [seen.sensorH, s.h]]) {
        if (!Number.isFinite(v)) continue;
        const r = map.get(id) || { min: v, max: v };
        map.set(id, { min: Math.min(r.min, v), max: Math.max(r.max, v) });
      }
    }
  }
}

// ---------- automatic checks ----------
const range = (m, id) => { const r = m.get(id); return r ? r.max - r.min : 0; };
const CHECKS = {
  broker: { label: 'หน้าเว็บเชื่อมต่อ MQTT broker แล้ว', hint: 'ไปที่แดชบอร์ด → การ์ด MQTT Broker → กดเชื่อมต่อ', test: () => brokerConnected() },
  online: { label: 'บอร์ดขึ้นสถานะออนไลน์', hint: 'ตรวจไฟเลี้ยงบอร์ด, Wi-Fi และ base topic ให้ตรงกัน', test: d => d?.status === 'online' },
  info: { label: 'เว็บรู้จักบอร์ด (ได้รับข้อความ info)', hint: 'บอร์ดต้องเชื่อม broker เดียวกันและ base topic เดียวกัน', test: d => !!d?.info },
  relayOn: { label: 'เห็นรีเลย์เปลี่ยนเป็น “เปิด” ขณะเปิดหน้านี้', hint: 'กดเปิดช่องรีเลย์บนการ์ดบอร์ด หรือรอให้กฎ/ตารางเวลาสั่ง', test: (d, id) => seen.relayOn.has(id) },
  relayOff: { label: 'เห็นรีเลย์เปลี่ยนเป็น “ปิด” ขณะเปิดหน้านี้', hint: 'กดปิดช่องรีเลย์ที่เปิดอยู่', test: (d, id) => seen.relayOff.has(id) },
  statusFlip: { label: 'เห็นบอร์ดเปลี่ยน ออฟไลน์ → ออนไลน์', hint: 'ถอดไฟบอร์ด รอจนขึ้นออฟไลน์ (≈ 45–60 วินาที) แล้วเสียบกลับ', test: (d, id) => { const f = seen.flips.get(id); return !!f?.has('offline') && f.has('online') && d?.status === 'online'; } },
  sensorOk: { label: 'เซนเซอร์ SHT31 ส่งค่าได้', hint: 'ตรวจสาย 3V3 / GND / SDA 21 / SCL 22 แล้วรอ 15–30 วินาที', test: d => !!d?.sensor?.ok },
  sensorChange: { label: 'ค่าเซนเซอร์เปลี่ยน (อุณหภูมิ ≥ 0.5 °C หรือความชื้น ≥ 3 %)', hint: 'จับเซนเซอร์หรือเป่าลมหายใจ แล้วรอ 1–2 รอบการอ่าน', test: (d, id) => range(seen.sensorT, id) >= 0.5 || range(seen.sensorH, id) >= 3 },
  scheduleAny: { label: 'มีตารางเวลาที่เปิดใช้งานอย่างน้อย 1 ข้อ', hint: 'เพิ่มช่วงเวลาแล้วกด “บันทึกลงบอร์ด”', test: d => !!d?.schedule?.rules?.some(r => r.en) },
  scheduleWeekdays: { label: 'มีตารางเวลาสำหรับ จันทร์–ศุกร์ (d = 62)', hint: 'เลือกเฉพาะวันจันทร์ถึงศุกร์ในช่วงเวลานั้น', test: d => !!d?.schedule?.rules?.some(r => r.en && r.d === 62) },
  autoAny: { label: 'มีกฎอุณหภูมิ/ความชื้นที่เปิดใช้งาน', hint: 'เพิ่มกฎในการ์ดควบคุมตามอุณหภูมิ แล้วบันทึกลงบอร์ด', test: d => !!d?.auto?.rules?.some(r => r.en) },
  autoHy: { label: 'กฎมีระยะกันสั่นมากกว่า 0', hint: 'ตั้งระยะกันสั่น เช่น 0.5–2', test: d => !!d?.auto?.rules?.some(r => r.en && Number(r.hy) > 0) },
  autoTemp: { label: 'มีกฎ “อุณหภูมิมากกว่า …” ที่เปิดใช้งาน', hint: 'เลือกเซนเซอร์ = อุณหภูมิ และเงื่อนไข = มากกว่า', test: d => !!d?.auto?.rules?.some(r => r.en && r.s === 't' && r.op === '>') },
  rssi: { label: 'ได้รับ telemetry (ความแรง Wi-Fi) จากบอร์ด', hint: 'บอร์ดส่ง telemetry ทุก 30 วินาที', test: d => Number.isFinite(d?.telemetry?.rssi) },
  latency5: { label: 'วัด latency ได้อย่างน้อย 5 ครั้ง', hint: 'ใช้เครื่องวัด latency ด้านบน', test: () => latency.samples.length >= 5 },
};

// ---------- tiny formatter: **bold** and `code` only, never HTML ----------
function fmt(text) {
  return String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map(part =>
    part.startsWith('**') ? el('b', {}, part.slice(2, -2))
      : part.startsWith('`') ? el('code', {}, part.slice(1, -1))
        : document.createTextNode(part));
}

// ---------- public ----------
export function initLessons(container, show) {
  root = container;
  showTab = show;
  onBrokerChange(e => {
    devices = e.devices || devices;
    observe(devices);
    if (!deviceId || !devices.has(deviceId)) deviceId = pickDevice();
    refreshLive();
  });
  render();
}

function pickDevice() {
  const ids = [...devices.keys()].sort();
  return ids.find(id => devices.get(id)?.status === 'online') || ids[0] || null;
}

const lessonsOf = lv => LESSONS.filter(l => l.level === lv);
const lessonById = id => LESSONS.find(l => l.id === id);
function isDone(l) {
  const checks = l.checks || [];
  const p = st.passed[l.id] || {};
  const self = st.self[l.id] || {};
  const quizOk = (l.quiz || []).every((q, i) => st.quiz[l.id]?.[i] === q.answer);
  return checks.every(c => p[c]) && (l.selfCheck || []).every((_, i) => self[i]) && quizOk;
}

function render() {
  clearInterval(liveTimer);
  if (st.open && lessonById(st.open)) return renderLesson(lessonById(st.open));
  renderHome();
}

// ---------- home: level picker + lesson list ----------
function renderHome() {
  const level = st.level;
  root.replaceChildren(
    el('div', { class: 'wz-head' },
      el('div', {},
        el('h2', {}, '📚 บทเรียน PlugPilot'),
        el('p', { class: 'muted' }, 'เรียนรู้ IoT จากบอร์ดจริง — แต่ละบทมีหลักการ, เช็กลิสต์ความปลอดภัย, ภารกิจที่เว็บตรวจให้อัตโนมัติ และแบบทดสอบ')),
      el('a', { class: 'btn small', href: '#', onclick: e => { e.preventDefault(); showTab('start'); } }, '★ เริ่มต้นใช้งาน')),
    el('div', { class: 'ln-levels', role: 'radiogroup', 'aria-label': 'เลือกระดับ' },
      ...LEVELS.map(lv => {
        const ls = lessonsOf(lv.id);
        const done = ls.filter(isDone).length;
        return el('button', {
          type: 'button', role: 'radio', 'aria-checked': String(level === lv.id),
          class: `ln-level${level === lv.id ? ' selected' : ''}`,
          onclick: () => { st.level = lv.id; save(); render(); },
        },
        el('span', { class: 'ln-level-name' }, lv.name),
        el('b', {}, lv.who),
        el('small', {}, lv.note),
        el('span', { class: 'ln-progress' }, `${done}/${ls.length} บท`));
      })),
    level ? el('div', { class: 'ln-list' }, ...lessonsOf(level).map((l, i) => lessonCard(l, i)))
      : el('p', { class: 'muted ln-empty' }, '👆 เลือกระดับของผู้เรียนก่อน'),
  );
}

function lessonCard(l, i) {
  const done = isDone(l);
  return el('button', { type: 'button', class: `card ln-card${done ? ' done' : ''}`, onclick: () => openLesson(l.id) },
    el('span', { class: 'ln-num' }, done ? '✓' : String(i + 1)),
    el('span', { class: 'ln-card-body' },
      el('b', {}, l.title),
      el('span', { class: 'muted' }, `⏱ ${l.time} · ขั้น: ${l.ladder}`),
      el('span', { class: 'ln-goal' }, ...fmt(l.goals[0]))),
    el('span', { class: 'ln-go' }, '→'));
}

function openLesson(id) {
  // each lesson watches its own actions: forget relay/status changes seen in earlier lessons
  seen.relayOn.clear(); seen.relayOff.clear(); seen.flips.clear(); seen.sensorT.clear(); seen.sensorH.clear();
  st.open = id;
  save();
  render();
  root.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- one lesson ----------
let live = {};    // elements refreshed when board data changes

function renderLesson(l) {
  live = {};
  const lv = LEVELS.find(x => x.id === l.level);
  const list = lessonsOf(l.level);
  const idx = list.indexOf(l);
  const safetyDone = (st.safety[l.id] || []).filter(Boolean).length === l.safety.length;

  const section = (icon, title, ...body) => el('section', { class: 'card ln-sec' },
    el('h3', {}, `${icon} ${title}`), ...body);

  const safetyList = el('ul', { class: 'ln-safety' }, ...l.safety.map((s, i) => {
    const id = `ln-s-${l.id}-${i}`;
    return el('li', {},
      el('input', {
        type: 'checkbox', id, checked: !!st.safety[l.id]?.[i],
        onchange: e => {
          st.safety[l.id] = st.safety[l.id] || [];
          st.safety[l.id][i] = e.target.checked;
          save();
          const all = l.safety.every((_, j) => st.safety[l.id][j]);
          live.gate.hidden = all;
          live.work.hidden = !all;
          if (all) toast('ผ่านเช็กลิสต์ความปลอดภัยแล้ว — ลงมือทำได้เลย');
          refreshLive();
        },
      }),
      el('label', { for: id }, ...fmt(s)));
  }));

  live.gate = el('p', { class: 'banner warn ln-gate', hidden: safetyDone }, '🔒 ติ๊กเช็กลิสต์ความปลอดภัยให้ครบทุกข้อก่อน จึงจะเห็นขั้นตอนลงมือทำ');
  live.work = el('div', { hidden: !safetyDone },
    section('🛠️', 'ลงมือทำ',
      el('ol', { class: 'wz-howto' }, ...l.steps.map(s => el('li', {}, ...fmt(s.text),
        s.goto ? el('button', { class: 'btn small', type: 'button', onclick: () => goto(s.goto) }, 'ไปที่หน้านั้น →') : null)))),
    l.widget === 'latency' ? latencyWidget() : null,
    section('✅', 'ภารกิจ (เว็บตรวจให้จากบอร์ดจริง)',
      el('div', { class: 'ln-device-row' },
        el('label', {}, 'บอร์ดที่ใช้ทดลอง ',
          live.devSel = el('select', { onchange: e => { deviceId = e.target.value; refreshLive(); } }))),
      live.checks = el('ul', { class: 'ln-checks' }),
      l.selfCheck ? el('div', {},
        el('p', { class: 'muted' }, 'ภารกิจที่ผู้เรียนติ๊กเอง (ครู/เพื่อนช่วยตรวจ):'),
        el('ul', { class: 'ln-safety' }, ...l.selfCheck.map((s, i) => {
          const id = `ln-self-${l.id}-${i}`;
          return el('li', {},
            el('input', { type: 'checkbox', id, checked: !!st.self[l.id]?.[i], onchange: e => { (st.self[l.id] = st.self[l.id] || {})[i] = e.target.checked; save(); refreshLive(); } }),
            el('label', { for: id }, ...fmt(s)));
        }))) : null),
  );

  root.replaceChildren(...[
    el('div', { class: 'ln-top' },
      el('button', { class: 'btn small', type: 'button', onclick: () => { st.open = null; save(); render(); } }, '← บทเรียนทั้งหมด'),
      el('span', { class: 'muted' }, `${lv.name} · ${lv.who} · บทที่ ${idx + 1}/${list.length}`)),
    el('div', { class: 'wz-step-title ln-title' },
      el('span', { class: 'wz-num' }, String(idx + 1)),
      el('h2', {}, l.title),
      el('span', { class: 'pill' }, `⏱ ${l.time}`),
      el('span', { class: 'pill' }, `ขั้น: ${l.ladder}`),
      live.donePill = el('span', { class: 'pill' })),
    section('🎯', 'เป้าหมายการเรียนรู้', el('ul', {}, ...l.goals.map(g => el('li', {}, ...fmt(g))))),
    section('💡', 'หลักการ', ...l.concept.map(c => el('p', {}, ...fmt(c)))),
    l.parts || l.wiring ? section('🧰', 'อุปกรณ์และการต่อวงจร',
      l.parts ? table(['อุปกรณ์', 'จำนวน', 'หมายเหตุ'], l.parts) : null,
      l.wiring ? table(['จาก', 'ต่อไปที่'], l.wiring) : null) : null,
    section('⚠️', 'จุดตรวจความปลอดภัย (ติ๊กก่อนเปิดไฟ)', safetyList),
    live.gate,
    live.work,
    section('📝', 'แบบทดสอบ', ...l.quiz.map((q, qi) => quizItem(l, q, qi))),
    section('🧩', 'แบบฝึกหัด',
      el('h4', {}, 'ประยุกต์'), el('ol', {}, ...l.exercises.apply.map(x => el('li', {}, ...fmt(x)))),
      el('h4', {}, 'ท้าทาย 🌱'), el('ol', {}, ...l.exercises.challenge.map(x => el('li', {}, ...fmt(x)))),
      el('p', { class: 'muted' }, 'เฉลยแบบฝึกหัดอยู่ในคู่มือครู (ไม่แสดงบนหน้านี้)')),
    el('div', { class: 'wz-nav' },
      el('button', { class: 'btn', type: 'button', disabled: idx === 0, onclick: () => openLesson(list[idx - 1].id) }, '← บทก่อนหน้า'),
      idx < list.length - 1
        ? el('button', { class: 'btn primary big', type: 'button', onclick: () => openLesson(list[idx + 1].id) }, 'บทถัดไป →')
        : el('button', { class: 'btn primary big', type: 'button', onclick: () => { st.open = null; save(); render(); } }, 'กลับหน้ารวมบทเรียน')),
  ].filter(Boolean));
  refreshLive();
  liveTimer = setInterval(refreshLive, 2000);
}

function table(head, rows) {
  return el('div', { class: 'table-wrap' }, el('table', { class: 'ln-table' },
    el('thead', {}, el('tr', {}, ...head.map(h => el('th', {}, h)))),
    el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map(c => el('td', {}, ...fmt(c))))))));
}

function quizItem(l, q, qi) {
  const chosen = st.quiz[l.id]?.[qi];
  const answered = chosen !== undefined && chosen !== null;
  const box = el('div', { class: 'ln-quiz' },
    el('p', {}, el('b', {}, `${qi + 1}. `), ...fmt(q.q)),
    el('div', { class: 'ln-opts' }, ...q.options.map((o, oi) => el('button', {
      type: 'button',
      class: `btn ln-opt${answered && oi === chosen ? (oi === q.answer ? ' right' : ' wrong') : ''}`,
      onclick: () => {
        (st.quiz[l.id] = st.quiz[l.id] || {})[qi] = oi;
        save();
        box.replaceWith(quizItem(l, q, qi));
        refreshLive();
      },
    }, ...fmt(o)))),
    answered ? el('p', { class: `ln-explain ${chosen === q.answer ? 'ok' : 'bad'}` },
      chosen === q.answer ? '✓ ถูกต้อง — ' : '✗ ยังไม่ใช่ ลองใหม่ได้ — ', ...fmt(chosen === q.answer ? q.explain : 'อ่านหลักการด้านบนอีกครั้ง แล้วเลือกใหม่')) : null);
  return box;
}

function goto({ tab, target }) {
  showTab(tab);
  if (target) {
    const t = document.getElementById(target);
    (t?.closest('.card') || t)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function refreshLive() {
  const l = st.open && lessonById(st.open);
  if (!l || !live.checks) return;
  // device picker
  const ids = [...devices.keys()].sort();
  const sel = live.devSel;
  if (sel) {
    const want = ids.map(id => `${id}|${devices.get(id)?.status}`).join(',');
    if (sel.dataset.sig !== want) {
      sel.dataset.sig = want;
      sel.replaceChildren(...(ids.length ? ids.map(id => el('option', { value: id, selected: id === deviceId },
        `${id} (${devices.get(id)?.status === 'online' ? 'ออนไลน์' : devices.get(id)?.status === 'offline' ? 'ออฟไลน์' : 'ไม่ทราบ'})`))
        : [el('option', { value: '' }, brokerConnected() ? 'ยังไม่พบบอร์ด' : 'ยังไม่ได้เชื่อม broker')]));
    }
  }
  const d = deviceId ? devices.get(deviceId) : null;
  const p = st.passed[l.id] = st.passed[l.id] || {};
  // missions count only after the safety checklist is done (the work area is hidden until then)
  const safe = l.safety.every((_, i) => st.safety[l.id]?.[i]);
  let changed = false;
  live.checks.replaceChildren(...(l.checks || []).map(c => {
    const def = CHECKS[c];
    let ok = false;
    try { ok = !!def.test(d, deviceId); } catch { ok = false; }
    if (ok && safe && !p[c]) { p[c] = true; changed = true; }
    const pass = !!p[c];
    return el('li', { class: pass ? 'ok' : '' },
      el('span', { class: 'ln-tick' }, pass ? '✓' : '○'),
      el('span', {}, def.label, pass ? null : el('small', { class: 'muted' }, ` — ${def.hint}`)));
  }));
  if (changed) { save(); toast('✓ ภารกิจสำเร็จ!'); }
  const done = isDone(l);
  live.donePill.textContent = done ? '✓ เรียนจบบทนี้แล้ว' : 'ยังไม่จบบท';
  live.donePill.className = `pill ${done ? 'on' : ''}`;
  live.lat?.();
}

// ---------- L3 latency tool ----------
function latencyWidget() {
  const chSel = el('select', {});
  const out = el('div', { class: 'ln-lat-out' });
  const btn = el('button', { class: 'btn primary', type: 'button', onclick: run }, 'วัด 10 ครั้ง');
  const clear = el('button', { class: 'btn small', type: 'button', onclick: () => { latency.samples = []; show(); } }, 'ล้างผล');

  function show() {
    const s = latency.samples.slice().sort((a, b) => a - b);
    if (!s.length) { out.replaceChildren(el('p', { class: 'muted' }, 'ยังไม่มีผลการวัด')); return; }
    const avg = s.reduce((a, b) => a + b, 0) / s.length;
    const q = f => s[Math.min(s.length - 1, Math.ceil(f * s.length) - 1)];
    out.replaceChildren(table(['จำนวน', 'เฉลี่ย', 'มัธยฐาน', 'p95', 'ต่ำสุด', 'สูงสุด'],
      [[String(s.length), `${avg.toFixed(0)} ms`, `${q(0.5).toFixed(0)} ms`, `${q(0.95).toFixed(0)} ms`, `${s[0].toFixed(0)} ms`, `${s[s.length - 1].toFixed(0)} ms`]]),
    el('p', { class: 'muted mono ln-lat-raw' }, 'ค่าดิบ (ms): ', latency.samples.map(x => x.toFixed(0)).join(', ')));
  }
  live.lat = () => {
    const d = deviceId && devices.get(deviceId);
    const relays = d?.info?.relays || [];
    const sig = relays.map(r => r.ch).join(',');
    if (chSel.dataset.sig !== sig) {
      chSel.dataset.sig = sig;
      chSel.replaceChildren(...relays.map(r => el('option', { value: r.ch }, `CH${r.ch} (GPIO ${r.gpio})`)));
    }
    btn.disabled = latency.running || !d || d.status !== 'online' || !relays.length || !brokerConnected();
  };

  const waitState = (id, ch, from, timeoutMs) => new Promise(resolve => {
    const t0 = performance.now();
    const tick = () => {
      const now = devices.get(id)?.states?.[ch];
      if (now !== undefined && now !== from) return resolve(performance.now() - t0);
      if (performance.now() - t0 > timeoutMs) return resolve(null);
      setTimeout(tick, 5);
    };
    tick();
  });

  async function run() {
    const id = deviceId, ch = Number(chSel.value);
    if (!id || !ch) return;
    latency.running = true; live.lat();
    let lost = 0;
    for (let i = 0; i < 10; i++) {
      const from = devices.get(id)?.states?.[ch];
      const t0 = performance.now();
      sendRelay(id, ch, 'TOGGLE');
      const ms = await waitState(id, ch, from, 4000);
      if (ms == null) lost++;
      else latency.samples.push(performance.now() - t0);
      show();
      await new Promise(r => setTimeout(r, 400));
    }
    latency.running = false;
    if (lost) toast(`ไม่ได้รับ state กลับ ${lost} ครั้ง (เกิน 4 วินาที)`, 5000);
    refreshLive();
  }

  show();
  return el('section', { class: 'card ln-sec' },
    el('h3', {}, '⏱️ เครื่องวัด latency (set → state)'),
    el('p', { class: 'muted' }, 'กดแล้วเว็บจะสั่ง TOGGLE ช่องที่เลือก 10 ครั้ง (จบที่สถานะเดิม) และจับเวลาตั้งแต่ส่งคำสั่งจนได้รับ state จากบอร์ด'),
    el('div', { class: 'ln-device-row' }, el('label', {}, 'ช่อง ', chSel), btn, clear),
    out);
}
