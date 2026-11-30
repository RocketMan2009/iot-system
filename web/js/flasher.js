// Browser flasher using esptool-js (ROM bootloader protocol over Web Serial).
import { toast, setPill, appendLog, serialLock, USB_SERIAL_FILTERS, portErrorHint, el } from './util.js';
import { planImages, filesFromDrop, ROLE_LABEL } from './bin-detect.js';

const ESPTOOL_URL = 'https://unpkg.com/esptool-js@0.4.5/bundle.js';
const LOCK = 'แฟลชเฟิร์มแวร์';
const IMAGE_MAGIC = 0xE9;
const $ = id => document.getElementById(id);

let busy = false;
let esptool = null;   // lazily imported module
let manifest = null;  // firmware/manifest.json produced by CI (absent when running locally)
let lastPort = null;  // port picked last time: a retry can reuse it without the picker

// "auto" = start fast and step down when writing fails (long/cheap USB cables, CH340 clones).
const AUTO_BAUDS = [460800, 230400, 115200];
const baudLadder = b => (b === 'auto' || !b ? AUTO_BAUDS : [Number(b)]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function initFlasher() {
  document.querySelectorAll('input[name="flash-mode"]').forEach(r =>
    r.addEventListener('change', () => {
      const mode = document.querySelector('input[name="flash-mode"]:checked').value;
      $('flash-split').hidden = mode !== 'split';
      $('flash-merged').hidden = mode !== 'merged';
      $('flash-auto').hidden = mode !== 'auto';
    }));
  initDropZone();
  $('flash-clear').addEventListener('click', () => $('flash-log').replaceChildren());
  if (!('serial' in navigator)) {
    $('flash-start').disabled = $('flash-erase-only').disabled = true;
    return;
  }
  $('flash-start').addEventListener('click', () => run('flash'));
  $('fw-flash-latest').addEventListener('click', () => run('latest'));
  loadManifest();
  $('flash-erase-only').addEventListener('click', () => run('erase'));
}

const log = (msg, cls) => appendLog($('flash-log'), msg, cls);
const terminal = { clean() {}, writeLine: d => log(d), write: d => log(d) };

function setProgress(pct, text) {
  $('flash-bar').style.width = `${pct}%`;
  $('flash-progress-text').textContent = text || '';
  emit({ type: 'progress', pct, text });
}

// ---------- API for the setup wizard ----------
const flashListeners = new Set();
const emit = e => flashListeners.forEach(fn => fn(e));
/** fn({type:'progress'|'done'|'error'|'cancel', pct?, text?, message?}) */
export const onFlash = fn => flashListeners.add(fn);
/** Must be called from a click handler (opens the USB port picker).
 *  opts.baud: 'auto' | number · opts.reusePort: try the port picked last time first */
export const flashLatest = (opts = {}) => run('latest', opts);
export const hasHostedFirmware = () => !!manifest;

// ArrayBuffer -> "binary string" (format esptool-js 0.4 expects)
function toBinaryString(buf) {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return out;
}

async function loadManifest() {
  try {
    const res = await fetch('firmware/manifest.json', { cache: 'no-cache' });
    if (!res.ok) return;
    manifest = await res.json();
    $('fw-version').textContent = `v${manifest.version}`;
    $('fw-meta').textContent = `${manifest.chip} · ${(manifest.size / 1024).toFixed(0)} KB · build ${new Date(manifest.built).toLocaleString()}`;
    $('fw-latest').hidden = false;
  } catch { /* no hosted firmware: manual file upload only */ }
}

// Download the CI-built merged image and check its SHA-256 before it goes anywhere near the chip.
async function fetchLatestImage() {
  setProgress(0, 'กำลังดาวน์โหลดเฟิร์มแวร์…');
  const res = await fetch(`firmware/${manifest.file}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`ดาวน์โหลดไม่สำเร็จ (HTTP ${res.status})`);
  const buf = await res.arrayBuffer();
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
  if (digest !== manifest.sha256) throw new Error('SHA-256 ของไฟล์ไม่ตรงกับ manifest — ยกเลิกการแฟลช');
  if (new Uint8Array(buf)[0x1000] !== IMAGE_MAGIC) throw new Error('ไฟล์เฟิร์มแวร์บนเว็บไม่ใช่ merged image ที่ถูกต้อง');
  log(`# downloaded ${manifest.file} v${manifest.version} (${buf.byteLength} bytes, sha256 ok)`);
  return [{ data: toBinaryString(buf), address: manifest.address ?? 0, name: manifest.file, size: buf.byteLength }];
}

// ---------- drop zone: files or a whole build folder, addresses worked out automatically ----------
let dropPlan = null;

function initDropZone() {
  const zone = $('drop-zone');
  const take = async files => {
    const list = [];
    for (const f of files) if (/\.bin$/i.test(f.name)) list.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    dropPlan = planImages(list);
    renderDropPlan();
  };
  ['dragenter', 'dragover'].forEach(t => zone.addEventListener(t, e => { e.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => zone.addEventListener(t, () => zone.classList.remove('over')));
  zone.addEventListener('drop', async e => { e.preventDefault(); take(await filesFromDrop(e.dataTransfer)); });
  $('drop-files').addEventListener('change', e => take([...e.target.files]));
  $('drop-dir').addEventListener('change', e => take([...e.target.files]));
}

function renderDropPlan() {
  const box = $('drop-plan');
  const p = dropPlan;
  box.hidden = !p;
  if (!p) return;
  const kb = n => `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  box.replaceChildren(...[
    p.error ? el('p', { class: 'drop-error' }, '✘ ', p.error)
      : el('table', { class: 'drop-table' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Address'), el('th', {}, 'ไฟล์'), el('th', {}, 'ส่วน'), el('th', {}, 'ขนาด'))),
        el('tbody', {}, p.images.map(i => el('tr', {},
          el('td', { class: 'mono' }, `0x${i.address.toString(16).toUpperCase()}`),
          el('td', {}, i.name, i.added ? el('span', { class: 'drop-tag' }, 'เติมให้') : null),
          el('td', {}, ROLE_LABEL[i.role]),
          el('td', { class: 'mono' }, kb(i.bytes.length)))))),
    ...p.warnings.map(w => el('p', { class: 'drop-warn' }, '⚠ ', w)),
    ...p.notes.map(n => el('p', { class: 'muted' }, n)),
    p.error ? null : el('p', { class: 'muted' }, 'ตรวจแล้วกด “เชื่อมต่อ & แฟลช” ด้านล่าง · ⚠ โปรแกรม PlugPilot ในบอร์ดจะถูกแทนที่ (กด “แฟลชเลย (1 คลิก)” เพื่อกลับมา)'),
  ].filter(Boolean));
}

async function collectImages() {
  const mode = document.querySelector('input[name="flash-mode"]:checked').value;
  if (mode === 'auto') {
    if (!dropPlan) return [];
    if (dropPlan.error) throw new Error(dropPlan.error);
    for (const w of dropPlan.warnings) log(`! ${w}`, 'err');
    return dropPlan.images.map(i => ({ data: toBinaryString(i.bytes), address: i.address, name: i.name, size: i.bytes.length }));
  }
  const inputs = [...document.querySelectorAll(`#flash-${mode} input[type=file]`)];
  const images = [];
  for (const input of inputs) {
    const file = input.files[0];
    if (!file) continue;
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const address = parseInt(input.dataset.addr, 16);

    // Sanity checks: catch the classic "app image flashed at 0x0" mistake.
    if (mode === 'merged') {
      if (bytes[0] === IMAGE_MAGIC)
        throw new Error(`${file.name} เป็นไฟล์ image เดี่ยว (ไม่ใช่ merged.bin) — ใช้โหมด "แยกไฟล์" แล้ววางที่ 0x10000`);
      if (bytes.length > 0x1000 && bytes[0x1000] !== IMAGE_MAGIC)
        log(`! คำเตือน: ${file.name} ไม่มี bootloader ที่ 0x1000 — อาจไม่ใช่ merged.bin ของ ESP32`, 'err');
    } else if ((address === 0x1000 || address === 0x10000) && bytes[0] !== IMAGE_MAGIC) {
      throw new Error(`${file.name} ไม่ใช่ ESP image (magic byte ไม่ใช่ 0xE9) — ตรวจว่าวางไฟล์ถูกช่อง`);
    }
    if (address + bytes.length > 4 * 1024 * 1024) throw new Error(`${file.name} ใหญ่เกิน flash 4 MB`);
    images.push({ data: toBinaryString(buf), address, name: file.name, size: bytes.length });
  }
  if (mode === 'split' && images.length && !images.some(i => i.address === 0x10000))
    log('! คำเตือน: ไม่ได้เลือก firmware.bin (0x10000)', 'err');
  return images;
}

async function run(action, opts = {}) {
  if (busy) return;
  let images = [];
  if (action === 'flash') {
    try { images = await collectImages(); }
    catch (err) { toast(err.message, 6000); log(`! ${err.message}`, 'err'); return; }
    if (!images.length) return toast('เลือกไฟล์ .bin ก่อน');
  } else if (action === 'latest') {
    if (!manifest) return emit({ type: 'error', message: 'ยังไม่มีเฟิร์มแวร์บนเว็บนี้ (manifest.json ไม่พบ)' });
  } else if (!confirm('ลบข้อมูลทั้งหมดในแฟลช (เฟิร์มแวร์ + config)?')) {
    return;
  }
  if (!serialLock.acquire(LOCK)) return;

  busy = true;
  $('flash-start').disabled = $('flash-erase-only').disabled = $('fw-flash-latest').disabled = true;
  let transport = null;
  let stage = 'port';
  let baud = 0;
  try {
    let port = null;
    if (opts.reusePort && lastPort) {
      try { if ((await navigator.serial.getPorts()).includes(lastPort)) port = lastPort; } catch {}
    }
    if (!port) {
      try { port = await navigator.serial.requestPort({ filters: USB_SERIAL_FILTERS }); }
      catch { emit({ type: 'cancel' }); return; }   // user cancelled the picker (picker must open first, while the click still counts)
    }
    lastPort = port;
    if (action === 'latest') images = await fetchLatestImage();

    setPill($('flash-status'), 'Loading…', 'busy');
    esptool ??= await import(ESPTOOL_URL);
    const ladder = baudLadder(opts.baud ?? $('flash-baud').value);

    for (let i = 0; i < ladder.length; i++) {
      baud = ladder[i];
      transport = new esptool.Transport(port, true);
      const loader = new esptool.ESPLoader({ transport, baudrate: baud, romBaudrate: 115200, terminal });

      stage = 'connect';
      setPill($('flash-status'), 'Connecting…', 'busy');
      setProgress(0, 'กำลังเข้าสู่ bootloader…');
      // most boards enter the bootloader by themselves; if not, holding BOOT now gets them in
      const bootHint = setTimeout(() => {
        setProgress(0, 'ยังเข้าโหมดลงโปรแกรมไม่ได้ — กดปุ่ม BOOT บนบอร์ดค้างไว้ตอนนี้ ปล่อยเมื่อแถบเริ่มวิ่ง');
        emit({ type: 'boot-hint' });
      }, 4000);
      let chip;
      try { chip = await loader.main(); }   // auto-reset into ROM bootloader + sync + stub
      finally { clearTimeout(bootHint); }
      log(`# chip: ${chip} · baud ${baud}`);
      emit({ type: 'connected', chip, baud });
      if (!/ESP32(?!-(?:[SCH]\d|P4))/.test(chip)) log(`! คำเตือน: บอร์ดนี้คือ ${chip} แต่เฟิร์มแวร์ build สำหรับ ESP32 (esp32dev)`, 'err');

      stage = 'write';
      try {
        if (action === 'erase' || $('flash-erase').checked) {
          setPill($('flash-status'), 'Erasing…', 'busy');
          setProgress(0, 'กำลังลบแฟลช (ประมาณ 10–20 วินาที)…');
          await loader.eraseFlash();
          log('# flash erased');
        }
        if (images.length) {
          setPill($('flash-status'), 'Flashing…', 'busy');
          const total = images.reduce((s, x) => s + x.size, 0);
          const done = new Array(images.length).fill(0);
          const t0 = performance.now();
          await loader.writeFlash({
            fileArray: images.map(({ data, address }) => ({ data, address })),
            flashSize: 'keep',
            flashMode: 'keep',
            flashFreq: 'keep',
            eraseAll: false,
            compress: true,
            reportProgress: (idx, written, size) => {
              done[idx] = (written / size) * images[idx].size;
              const pct = Math.min(100, (done.reduce((a, b) => a + b, 0) / total) * 100);
              setProgress(pct, `${images[idx].name} @ 0x${images[idx].address.toString(16)} — ${pct.toFixed(0)}% (${baud} baud)`);
            },
          });
          log(`# done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
        }
        await loader.hardReset();
        break;
      } catch (err) {
        if (i === ladder.length - 1) throw err;
        // data errors at high speed: same port, slower speed, no need to ask the user anything
        log(`! เขียนไม่ผ่านที่ ${baud} baud (${err.message || err}) — ลองใหม่ที่ ${ladder[i + 1]} baud`, 'err');
        emit({ type: 'retry', from: baud, baud: ladder[i + 1] });
        try { await transport.disconnect(); } catch {}
        transport = null;
        await sleep(600);
      }
    }

    setProgress(100, images.length ? 'แฟลชสำเร็จ — บอร์ดรีบูตแล้ว ไปแท็บ “ตั้งค่าบอร์ด” ต่อได้เลย' : 'ลบแฟลชเรียบร้อย');
    setPill($('flash-status'), 'Done', 'on');
    toast(images.length ? 'แฟลชสำเร็จ ✔' : 'ลบแฟลชเรียบร้อย ✔');
    emit({ type: 'done', baud });
  } catch (err) {
    console.error(err);
    setPill($('flash-status'), 'Failed', 'err');
    log(`! ${err.message || err}`, 'err');
    const portErr = /open/i.test(err.message || '') || err.name === 'NetworkError' || err.name === 'InvalidStateError';
    const kind = portErr ? 'port' : stage === 'connect' ? 'boot' : 'write';
    const hint = kind === 'port' ? portErrorHint(err)
      : kind === 'boot' ? 'บอร์ดไม่เข้าโหมดลงโปรแกรม — กดปุ่ม BOOT ค้างไว้ แล้วกดลงโปรแกรมอีกครั้ง (ปล่อยเมื่อแถบเริ่มวิ่ง)'
      : `เขียนไม่ผ่านแม้ที่ ${baud} baud — เปลี่ยนสาย USB (สั้นลง/ส่งข้อมูลได้) หรือเสียบช่อง USB อื่นที่ตัวคอมโดยตรง`;
    log(`! ${hint}`, 'err');
    toast(hint, 9000);
    emit({ type: 'error', kind, baud, message: hint });
  } finally {
    try { await transport?.disconnect(); } catch {}
    serialLock.release(LOCK);
    busy = false;
    $('flash-start').disabled = $('flash-erase-only').disabled = $('fw-flash-latest').disabled = false;
  }
}
