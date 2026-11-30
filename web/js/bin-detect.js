// Work out where each .bin from an Arduino IDE / PlatformIO build goes in flash (classic ESP32 layout),
// from the file contents first and the file name second, so people can just drop the build folder.

const IMAGE_MAGIC = 0xE9;
const CHIP_NAMES = { 0: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 12: 'ESP32-C2', 13: 'ESP32-C6', 16: 'ESP32-H2', 18: 'ESP32-P4' };

export const ADDR = { merged: 0x0, bootloader: 0x1000, partitions: 0x8000, otadata: 0xE000, app: 0x10000 };
export const ROLE_LABEL = {
  merged: 'ไฟล์รวม (merged)',
  bootloader: 'bootloader',
  partitions: 'ตาราง partition',
  otadata: 'boot_app0 (otadata)',
  app: 'โปรแกรม (app)',
};

/** boot_app0.bin is identical in every Arduino-ESP32 project: build it here instead of making people find it. */
export function bootApp0() {
  const b = new Uint8Array(0x2000).fill(0xFF);
  b.set([0x01, 0x00, 0x00, 0x00], 0);
  b.set([0x9A, 0x98, 0x43, 0x47], 28);   // CRC32 of the sequence number
  b.set([0x00, 0x00, 0x00, 0x00], 0x1000);
  return b;
}

// ESP image header: byte 0 magic, 12..13 chip id (extended header).
const chipOf = (bytes, at = 0) => bytes.length > at + 14 ? bytes[at + 12] | (bytes[at + 13] << 8) : null;

function roleOf(name, bytes) {
  const n = name.toLowerCase();
  if (bytes.length > 0x10000 && bytes[0x1000] === IMAGE_MAGIC && bytes[0] !== IMAGE_MAGIC) return 'merged';
  if (/merged|factory|with_bootloader/.test(n) && bytes[0x1000] === IMAGE_MAGIC) return 'merged';
  if (bytes[0] === 0xAA && bytes[1] === 0x50) return 'partitions';
  if (/boot_app0|otadata/.test(n) || (bytes.length === 0x2000 && bytes[0] !== IMAGE_MAGIC)) return 'otadata';
  if (bytes[0] === IMAGE_MAGIC) {
    if (/bootloader/.test(n)) return 'bootloader';
    if (/partition/.test(n)) return null;
    return bytes.length < 0x7000 ? 'bootloader' : 'app';
  }
  return null;
}

/**
 * files: [{ name, bytes:Uint8Array }]
 * -> { images:[{ name, bytes, address, role, added? }], notes:[string], warnings:[string], error?:string }
 */
export function planImages(files) {
  const notes = [], warnings = [];
  const found = [];
  const ignored = [];
  for (const f of files) {
    const role = roleOf(f.name, f.bytes);
    if (role) found.push({ ...f, role });
    else ignored.push(f.name);
  }
  if (ignored.length) notes.push(`ข้ามไฟล์ที่ไม่ใช่ของบอร์ด: ${ignored.join(', ')}`);
  if (!found.length) return { images: [], notes, warnings, error: 'ไม่พบไฟล์ .bin ที่ใช้แฟลชได้ — ใช้ Sketch → Export Compiled Binary ใน Arduino IDE ก่อน' };

  // Arduino core 3.x exports the parts *and* a merged image: the merged one alone is enough.
  const merged = found.filter(f => f.role === 'merged');
  let images;
  if (merged.length) {
    const m = merged.sort((a, b) => b.bytes.length - a.bytes.length)[0];
    images = [{ ...m, address: ADDR.merged }];
    if (found.length > 1) notes.push(`ใช้ ${m.name} ไฟล์เดียว (มี bootloader + partition + โปรแกรมอยู่ในนั้นแล้ว)`);
  } else {
    const pick = role => {
      const list = found.filter(f => f.role === role);
      if (list.length > 1) warnings.push(`มี ${ROLE_LABEL[role]} หลายไฟล์ (${list.map(f => f.name).join(', ')}) — ใช้ ${list[0].name}`);
      return list[0];
    };
    images = ['bootloader', 'partitions', 'otadata', 'app'].map(pick).filter(Boolean).map(f => ({ ...f, address: ADDR[f.role] }));
    const has = role => images.some(i => i.role === role);
    if (!has('app')) return { images: [], notes, warnings, error: 'ไม่พบไฟล์โปรแกรม (เช่น ชื่อโค้ด.ino.bin หรือ firmware.bin)' };
    if (has('bootloader') && has('partitions') && !has('otadata')) {
      images.splice(2, 0, { name: 'boot_app0.bin', bytes: bootApp0(), address: ADDR.otadata, role: 'otadata', added: true });
      notes.push('เติม boot_app0.bin ให้เอง (ไฟล์นี้เหมือนกันทุกโปรเจกต์)');
    }
    if (!has('bootloader') || !has('partitions'))
      warnings.push('มีแค่บางไฟล์ — จะเขียนเฉพาะที่มี ใช้ได้ถ้าบอร์ดเคยลงโปรแกรมที่ใช้ partition แบบเดียวกันมาก่อน ถ้าบอร์ดไม่บูต ให้เลือกไฟล์จากโฟลเดอร์ build ให้ครบ');
  }

  // Built for another chip? (S3/C3 bootloaders go at 0x0 and use other code; they would brick-loop an ESP32.)
  for (const img of images) {
    const at = img.role === 'merged' ? 0x1000 : 0;
    if (img.role === 'partitions' || img.role === 'otadata') continue;
    const chip = chipOf(img.bytes, at);
    if (chip && CHIP_NAMES[chip])   // only ids we know: older images leave these bytes unset
      return { images: [], notes, warnings: [], error: `${img.name} build สำหรับ ${CHIP_NAMES[chip]} แต่บอร์ดนี้คือ ESP32 — ใน Arduino IDE ให้เลือก Board: “ESP32 Dev Module” แล้ว Export ใหม่` };
  }
  for (const img of images)
    if (img.address + img.bytes.length > 4 * 1024 * 1024) return { images: [], notes, warnings, error: `${img.name} ใหญ่เกิน flash 4 MB` };
  return { images, notes, warnings };
}

/** Files from a drop: plain files and whole folders (Chrome/Edge directory entries), .bin only. */
export async function filesFromDrop(dataTransfer) {
  const out = [];
  const entries = [...dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dataTransfer.files].filter(f => /\.bin$/i.test(f.name));
  const walk = async (entry, depth) => {
    if (entry.isFile) {
      if (/\.bin$/i.test(entry.name)) out.push(await new Promise((res, rej) => entry.file(res, rej)));
    } else if (entry.isDirectory && depth < 6) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, depth + 1);
      }
    }
  };
  for (const e of entries) await walk(e, 0);
  return out;
}
