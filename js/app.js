/* บันทึกรถเข้า-ออก (PWA) – แอปจดรถเข้า-ออกแบบไม่มีบัตร สำรองกรณีระบบหลักใช้ไม่ได้
 * ข้อมูลเก็บในเครื่อง (localStorage) • OCR ทะเบียนในเครื่อง (PP-OCRv5 Thai, ONNX) • CSV เข้ากับ ParkingCalc.au3
 *
 * Changelog
 *   R2.7  เครื่องหลัก=เข้า+ออก (role both) • PIN ผู้ดูแลตู้ในโหมดเครื่องเดียว • สร้าง QR จากโหมดเครื่องเดียว • รูปมีกรอบทึบ+แถบเวลาใต้รูป
 *   R2.6  หลังรีเซ็ตทั้งลาน กลับเป็นโหมดเครื่องเดียวอัตโนมัติ (ติ๊กไว้เป็นค่าเริ่มต้น)
 *   R2.5  เสียง/แฟลช/สั่นตอนถ่าย + รีเซ็ตล้างรายการทั้งลาน (ผู้ดูแลตู้)
 *   R2.4  เครื่องขาออกซ่อนปุ่มสแกนป้าย (สแกนเฉพาะขาเข้า) — ขาออกเลือกทะเบียนจากรายการที่จอดอยู่
 *   R2.3  ข้อความอธิบายบนเครื่องขาออกว่าทำไมไม่มีปุ่มบันทึกเข้า (ต้องเข้าโหมดผู้ดูแลตู้)
 *   R2.2  กดชัตเตอร์เร็วขึ้น: ใช้ผลที่อ่านอัตโนมัติล่าสุดทันทีแทนการอ่านซ้ำ + โหลดโมเดล OCR รอไว้ตอนเปิดแอป
 *   R2.1  แก้สแกนป้ายช้าในโหมดหลายเครื่อง: หยุดซิงก์ระหว่างเปิดกล้อง + ไม่วาด/เซฟใหม่เมื่อไม่มีข้อมูลเปลี่ยน
 *   R2.0  ใช้หลายเครื่องพร้อมกัน (ออนไลน์ผ่าน Supabase): ขาเข้า/ขาออก/โหมดผู้ดูแลตู้ (PIN), จับคู่เครื่องด้วย QR, ซิงก์รายการ, ประวัติการแก้ไข; โหมดเครื่องเดียวยังใช้ได้เหมือนเดิม
 *   R1.4  เก็บรูปที่ถ่าย (สแกน/เลือกรูป) ไว้กับรายการตอนบันทึกเข้า/ออก พร้อมประทับ ทะเบียน+เวลาที่บันทึก+เวลาถ่ายบนรูป (IndexedDB, ลบอัตโนมัติเกิน N วัน)
 *   R1.3  ปุ่ม "สลิป" ดูสลิปย้อนหลังได้ทันที: ในหน้ารายการ (รถที่ออกแล้ว) และหัวข้อ "ออกล่าสุด" ในหน้าหลัก
 *   R1.2  สลิปรถออก (รูปแบบตามสลิปจริง) แสดงหลังยืนยันออก ให้ลูกค้าถ่ายรูป / บันทึกรูป / แชร์ / เปิดดูซ้ำจากหน้าแก้ไข; ตั้งหัว-ท้ายสลิปได้
 *   R1.1  เพิ่มช่อง ชื่อโครงการ/ผู้จัดทำ/ผู้อนุมัติ ในหน้าตั้งค่า (จำไว้ ใช้ร่วมกับหน้าใบสรุป)
 *   R1.0  รุ่นแรก: สแกนป้าย (OCR) / พิมพ์ทะเบียน, บันทึกเข้า-ออก, คิดค่าจอด (ฟรีช่วงแรก, ปัดชั่วโมงขึ้น),
 *         รายการ+ค้นหา+แก้ไข, ใบสรุปปิดกะ (รูปแบ่งหน้าละ 30 แถว/PDF/CSV/ข้อความ), สำรองอัตโนมัติรายวัน, ออฟไลน์
 */
(function () {
  'use strict';
  const VER = 'R2.7';
  const C = window.Core;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const IMG_ROWS = 30;

  /* ---------- ข้อมูล ---------- */
  const Cloud = window.Cloud; Cloud.init(window.PL_CONFIG);
  let cl = Cloud.cfg();                  // ข้อมูลเครื่องที่จับคู่แล้ว (null = โหมดเครื่องเดียว)
  const CLOUD = !!cl;
  const K = { recs: CLOUD ? 'pl.crecs' : 'pl.recs', set: CLOUD ? 'pl.cset' : 'pl.set', snap: 'pl.snap.', exp: 'pl.lastExport', banner: 'pl.bannerOff', mode: 'pl.mode', slipc: 'pl.slipctr' };
  let recs = [];
  let set = { rate: 20, free: 15, ded: false, proj: '', prep: '', appr: '', slipT: 'ใบเสร็จรับเงิน', slipF: '** ขอบคุณที่ใช้บริการ **', photoDays: 14 };
  try { recs = JSON.parse(localStorage.getItem(K.recs) || '[]'); if (!Array.isArray(recs)) recs = []; } catch (e) { recs = []; }
  try { Object.assign(set, JSON.parse(localStorage.getItem(K.set) || '{}')); } catch (e) { /* ใช้ค่าเริ่มต้น */ }

  const uuid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15), v = c === 'x' ? r : (r & 3 | 8); return v.toString(16); });
  const newId = () => CLOUD ? uuid() : Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function ensureIds() { let ch = false; recs.forEach(r => { if (!r.id) { r.id = newId(); ch = true; } }); return ch; }
  if (!CLOUD && ensureIds()) try { localStorage.setItem(K.recs, JSON.stringify(recs)); } catch (e) { /* ignore */ }

  /* ---------- รูปประกอบรายการ (IndexedDB: รูปใหญ่เกินกว่า localStorage) ---------- */
  const PH = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => { const q = indexedDB.open('parkinglog', 1); q.onupgradeneeded = () => q.result.createObjectStore('photos', { keyPath: 'k' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }));
    const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('photos', mode); const rq = fn(t.objectStore('photos')); t.oncomplete = () => res(rq ? rq.result : undefined); t.onerror = t.onabort = () => rej(t.error); }); };
    return {
      put: (k, blob) => tx('readwrite', st => st.put({ k, blob, ts: Date.now() })),
      get: k => tx('readonly', st => st.get(k)),
      del: k => tx('readwrite', st => st.delete(k)),
      async cleanup(days) {
        const cut = Date.now() - days * 86400000, db = await open();
        return new Promise(res => { const t = db.transaction('photos', 'readwrite'); let n = 0; t.objectStore('photos').openCursor().onsuccess = e => { const c = e.target.result; if (!c) return; if (c.value.ts < cut) { c.delete(); n++; } c.continue(); }; t.oncomplete = () => res(n); t.onerror = () => res(0); });
      }
    };
  })();
  function delPhotos(r) { if (r && r.id) { PH.del(r.id + ':in').catch(() => {}); PH.del(r.id + ':out').catch(() => {}); } }

  function todayKey() { const d = new Date(); return d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2); }
  function save() {
    try {
      localStorage.setItem(K.recs, JSON.stringify(recs));
      if (CLOUD) return true;
      localStorage.setItem(K.snap + todayKey(), JSON.stringify(recs));
      const keys = Object.keys(localStorage).filter(k => k.indexOf(K.snap) === 0).sort();
      while (keys.length > 7) localStorage.removeItem(keys.shift());
      return true;
    } catch (e) { toast('บันทึกไม่ได้: พื้นที่เก็บข้อมูลเต็ม ให้ส่งออก CSV แล้วลบข้อมูลเก่า', true); return false; }
  }
  function saveSet() { try { localStorage.setItem(K.set, JSON.stringify(set)); } catch (e) { /* ignore */ } }

  /* ---------- ตัวช่วย UI ---------- */
  let toastT;
  function toast(msg, err) { const t = $('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, err ? 4500 : 2500); }
  function thaiDateTime(d) { return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) + ' ' + d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); }
  function cleanPlate(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  const parked = () => recs.filter(r => !r.out);
  function findParked(plate) { const k = C.plateKey(plate); return k ? recs.find(r => !r.out && C.plateKey(r.plate) === k) : null; }
  /* ---- บทบาท: local = เครื่องเดียว (ทำได้ทุกอย่าง), in = ขาเข้า, out = ขาออก, admin = โหมดผู้ดูแลตู้ (ใส่ PIN แล้ว) ---- */
  const adminOn = () => CLOUD && !!cl.admin;
  const role = () => !CLOUD ? 'local' : (adminOn() ? 'admin' : cl.role);
  const canEnter = () => role() !== 'out';
  const canExit = () => role() !== 'in';
  const LPK = 'pl.lpin'; let lAdm = false, lAct = 0;                       // PIN ผู้ดูแลตู้ของโหมดเครื่องเดียว (เก็บเฉพาะแฮช)
  const lpin = () => { try { return JSON.parse(localStorage.getItem(LPK) || 'null'); } catch (e) { return null; } };
  const localLocked = () => !CLOUD && !!lpin() && !lAdm;
  const canFull = () => role() === 'admin' || (role() === 'local' && !localLocked());        // แก้เวลา/ลบ/ยกเลิกออก/ตั้งอัตรา
  const myDev = () => (CLOUD ? cl.devId : '');
  const staffName = () => (CLOUD ? (cl.staffName || cl.devName || '') : (set.prep || ''));
  function canFixPlate(r) {
    if (canFull()) return true;
    if (role() === 'out') return true;
    return role() === 'in' && !r.out && r.inDev === myDev();
  }
  function curTime() { return ($('chkManual').checked && canFull()) ? C.fromLocalInput($('tManual').value) : C.fmtStamp(new Date()); }

  /* ---------- แท็บ ---------- */
  document.querySelectorAll('.bar button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.bar button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
    if (b.dataset.tab === 'list') renderList();
    if (b.dataset.tab === 'sum') renderSummary();
    if (b.dataset.tab === 'set') renderSettings();
    window.scrollTo(0, 0);
  }));

  /* ---------- หน้าหลัก ---------- */
  function renderStats() {
    const today = C.fmtStamp(new Date()).slice(0, 10);
    let out = 0, cash = 0;
    recs.forEach(r => { if (r.out && r.out.slice(0, 10) === today) { out++; cash += Number(r.fee) || 0; } });
    $('stPark').textContent = parked().length; $('stOut').textContent = out; $('stCash').textContent = C.fmtMoney(cash);
  }
  function renderParkList() {
    let list = parked().sort((a, b) => (a.in < b.in ? 1 : -1));
    const fq = !canEnter() ? C.plateKey($('plate').value || '') : '';      // เครื่องขาออก: พิมพ์บางส่วนของทะเบียนเพื่อกรองรายการ
    if (fq) list = list.filter(r => C.plateKey(r.plate).indexOf(fq) >= 0);
    $('parkCount').textContent = list.length ? '(' + list.length + ' คัน)' : '';
    const now = C.fmtStamp(new Date());
    $('parkList').innerHTML = list.length ? list.map(r => {
      const i = recs.indexOf(r), sec = Math.max(0, C.diffSec(r.in, now));
      return '<div class="item park" data-i="' + i + '"><div><div class="pl">' + esc(r.plate) + '</div><div class="sub">เข้า ' + C.fmtShort(r.in) + ' • จอดมา ' + C.fmtDur(sec) + '</div></div>' + (canExit() ? '<button class="go" data-go="' + i + '">ออก</button>' : '') + '</div>';
    }).join('') : '<div class="muted" style="text-align:center;padding:16px">ไม่มีรถจอดอยู่</div>';
  }
  const camMark = r => (r.phIn || r.phOut ? ' 📷' : '');
  function renderRecent() {
    const list = recs.map((r, i) => ({ r, i })).filter(x => x.r.out).sort((a, b) => (a.r.out < b.r.out ? 1 : -1)).slice(0, 5);
    $('recentList').innerHTML = list.length ? list.map(({ r, i }) => '<div class="item" data-i="' + i + '"><div><div class="pl">' + esc(r.plate) + '</div><div class="sub">ออก ' + C.fmtShort(r.out) + ' • ' + C.fmtDur(r.sec) + camMark(r) + '</div></div><div class="rt"><div class="amt">' + C.fmtMoney(r.fee) + '<div class="sub">บาท</div></div><button class="go slip" data-slip="' + i + '">สลิป</button></div></div>').join('') : '<div class="muted" style="text-align:center;padding:16px">ยังไม่มีรถออก</div>';
  }
  $('recentList').addEventListener('click', e => {
    const s = e.target.closest('[data-slip]'); if (s) return showSlip(recs[+s.dataset.slip]);
    const it = e.target.closest('.item'); if (it) openEdit(+it.dataset.i);
  });
  $('parkList').addEventListener('click', e => {
    const g = e.target.closest('[data-go]');
    if (g) { $('plate').value = recs[+g.dataset.go].plate; clearOcrInfo(); refreshMain(); window.scrollTo(0, 0); return; }
    const it = e.target.closest('.item'); if (it) openEdit(+it.dataset.i);
  });

  function refreshMain() {
    const plate = cleanPlate($('plate').value), m = findParked(plate);
    const t = curTime();
    $('tNow').textContent = $('chkManual').checked ? (t ? C.fmtShort(t) + t.slice(16) : '—') : thaiDateTime(new Date());
    const box = $('matchBox');
    // รายการใกล้เคียง (เผื่อ OCR อ่านเพี้ยน 1 ตัว)
    const key = C.plateKey(plate);
    let sg = [];
    if (key.length >= 2 && !m) sg = parked().filter(r => { const k = C.plateKey(r.plate); return k.indexOf(key) >= 0 || key.indexOf(k) >= 0 || C.lev(k, key) <= 1; }).slice(0, 6);
    $('sugg').hidden = !sg.length;
    $('sugg').innerHTML = sg.length ? '<span class="muted small" style="width:100%">รถที่จอดอยู่ใกล้เคียง (กดเพื่อเลือก):</span>' + sg.map(r => '<button class="chip" data-p="' + esc(r.plate) + '">' + esc(r.plate) + '</button>').join('') : '';
    if (m && canExit()) {
      box.hidden = false;
      if (!t || !C.validStamp(t)) { box.innerHTML = 'เวลาไม่ถูกต้อง'; $('btnOut').disabled = true; }
      else {
        const sec = C.diffSec(m.in, t), f = C.calcFee(Math.max(0, sec), +set.rate, +set.free, !!set.ded);
        box.innerHTML = '<b>พบรถจอดอยู่</b> • เข้า ' + C.fmtShort(m.in) + '<br>จอดมา ' + C.fmtDur(Math.max(0, sec)) + (f.hours ? ' • คิด ' + f.hours + ' ชม.' : ' • ฟรี') + '<br>ค่าจอด <b class="fee">' + C.fmtMoney(f.fee) + '</b> บาท' + (sec < 0 ? '<br><span style="color:#dc2626">เวลาออกน้อยกว่าเวลาเข้า</span>' : '');
        $('btnOut').disabled = sec < 0;
      }
    } else box.hidden = true;
    $('btnOut').hidden = !m || !canExit(); $('btnInAnyway').hidden = !m || CLOUD || !canEnter(); $('btnIn').hidden = !!m || !canEnter();
    if (!canEnter()) renderParkList();
    $('btnManualOut').hidden = !(CLOUD && canExit() && !m && plate);
    const rn = $('roleNote');
    if (m && !canExit()) { rn.hidden = false; rn.textContent = 'ทะเบียนนี้บันทึกเข้าไว้แล้ว — เครื่องขาเข้าบันทึกออกไม่ได้'; }
    else if (!m && plate && !canEnter()) { rn.hidden = false; rn.textContent = 'เครื่องนี้เป็นเครื่องขาออก จึงไม่มีปุ่มบันทึกเข้า — ถ้าจะบันทึกเข้าที่เครื่องนี้ ให้กด 🔒 ผู้ดูแลตู้ (ใส่ PIN) • ถ้ารถออกแล้วหาไม่เจอ ใช้ปุ่มส้มบันทึกออกด้วยมือ'; }
    else rn.hidden = true;
  }
  $('plate').addEventListener('input', () => { refreshMain(); });
  $('btnClear').addEventListener('click', () => { $('plate').value = ''; clearOcrInfo(); refreshMain(); $('plate').focus(); });
  $('sugg').addEventListener('click', e => { const c = e.target.closest('[data-p]'); if (c) { $('plate').value = c.dataset.p; refreshMain(); } });
  $('chkManual').addEventListener('change', () => {
    const on = $('chkManual').checked; $('tManual').hidden = !on;
    if (on) $('tManual').value = C.toLocalInput(C.fmtStamp(new Date()));
    refreshMain();
  });
  $('tManual').addEventListener('input', refreshMain);

  function doEntry(force) {
    const plate = cleanPlate($('plate').value), t = curTime();
    if (!plate) return toast('กรอกทะเบียนก่อน', true);
    if (!t || !C.validStamp(t)) return toast('เวลาไม่ถูกต้อง', true);
    if (!force && findParked(plate)) return toast('ทะเบียนนี้จอดอยู่แล้ว', true);
    if (force && !confirm('ทะเบียน ' + plate + ' ยังจอดอยู่ในลาน\nบันทึกเข้าซ้ำอีกรายการ?')) return;
    if (CLOUD && !canEnter()) return toast('เครื่องนี้บันทึกเข้าไม่ได้', true);
    const rec = { id: newId(), plate, in: t, out: '' }, ph = takePend();
    if (CLOUD) { rec.inDev = cl.devId; rec.inStaff = staffName(); }
    recs.push(rec);
    if (!save()) { recs.pop(); return; }
    if (CLOUD) { Cloud.enqueue({ fn: 'rec_add_in', now: true, args: { p_id: rec.id, p_plate: plate, p_tin: t, p_manual: !!($('chkManual').checked && adminOn()), p_staff: staffName() } }); syncNow(); }
    toast('บันทึกเข้า ' + plate + ' เวลา ' + t.slice(11, 19));
    $('plate').value = ''; clearOcrInfo(); renderAll(); attachPhoto(rec, 'in', ph);
  }
  $('btnIn').addEventListener('click', () => doEntry(false));
  $('btnInAnyway').addEventListener('click', () => doEntry(true));

  function doExit(r, t) {
    if (!C.validStamp(t)) return toast('เวลาไม่ถูกต้อง', true);
    const sec = C.diffSec(r.in, t); if (sec < 0) return toast('เวลาออกน้อยกว่าเวลาเข้า', true);
    if (CLOUD) return cloudExit(r, t);
    const f = C.calcFee(sec, +set.rate, +set.free, !!set.ded), old = Object.assign({}, r);
    Object.assign(r, { out: t, sec, hrs: f.hours, rate: +set.rate, free: +set.free, ded: set.ded ? 1 : 0, fee: f.fee });
    if (!save()) { Object.keys(r).forEach(k => delete r[k]); Object.assign(r, old); return; }
    const ph = takePend();
    showSlip(r);
    $('plate').value = ''; clearOcrInfo(); renderAll(); attachPhoto(r, 'out', ph);
  }
  $('btnOut').addEventListener('click', () => { const m = findParked($('plate').value); if (m) doExit(m, curTime()); });
  $('dOk').addEventListener('click', () => { $('done').hidden = true; });

  /* ---------- สลิปรถออก (รูปแบบตามสลิปจริง: วันที่แบบ ค.ศ.) ---------- */
  let slipCv = null, slipName = 'slip.png';
  const fmtDMY = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
  function ensureSlipNo(r) {
    if (r.slip) return r.slip;
    if (CLOUD) return 'M-' + String(r.id).slice(0, 8).toUpperCase();      // รายการที่ผู้ดูแลแก้ให้ออก (ไม่มีเลขจากเครื่อง)
    const d = r.out.slice(0, 10).replace(/\//g, ''); let mx = 0;
    recs.forEach(x => { if (x.slip && x.slip.indexOf('B' + d) === 0) mx = Math.max(mx, parseInt(x.slip.slice(-3), 10) || 0); });
    r.slip = 'B' + d + '-' + ('00' + (mx + 1)).slice(-3); save(); return r.slip;
  }
  // เลขสลิปแบบหลายเครื่อง: D<เครื่อง>-yyyyMMdd-NNN (นับแยกต่อเครื่อง จึงไม่ซ้ำกัน)
  function nextSlip(stamp) {
    const d = stamp.slice(0, 10).replace(/\//g, ''), pre = cl.code + '-' + d + '-'; let mx = 0;
    recs.forEach(x => { if (x.slip && x.slip.indexOf(pre) === 0) mx = Math.max(mx, parseInt(x.slip.slice(pre.length), 10) || 0); });
    let c = {}; try { c = JSON.parse(localStorage.getItem(K.slipc) || '{}'); } catch (e) { /* ignore */ }
    if (c.k === pre) mx = Math.max(mx, c.n || 0);
    mx++; try { localStorage.setItem(K.slipc, JSON.stringify({ k: pre, n: mx })); } catch (e) { /* ignore */ }
    return pre + ('00' + mx).slice(-3);
  }
  function drawSlip(r) {
    const F = '"Noto Sans Thai","Sarabun",Tahoma,sans-serif', W = 560, H = 690, S = 2;
    const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
    const g = cv.getContext('2d'); g.scale(S, S); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.textBaseline = 'middle';
    const ink = '#111';
    const T = (s, x, y, font, al, maxW) => { g.font = font; g.fillStyle = ink; g.textAlign = al || 'left'; if (maxW) g.fillText(String(s), x, y, maxW); else g.fillText(String(s), x, y); };
    g.setLineDash([7, 5]); g.strokeStyle = '#555'; g.lineWidth = 1.5; g.strokeRect(24, 22, W - 48, 76); g.setLineDash([]);
    T(set.proj || 'อาคารจอดรถ', W / 2, 60, 'bold 28px ' + F, 'center', W - 80);
    T(set.slipT || 'ใบเสร็จรับเงิน', W / 2, 134, '26px ' + F, 'center', W - 60);
    const L = 214, V = 230, fee = Number(r.fee) || 0;
    const row = (y, label, val, bold) => { T(label + ' :', L, y, '23px ' + F, 'right'); T(val, V, y, (bold === false ? '' : 'bold ') + '23px ' + F, 'left', W - V - 16); };
    row(184, 'เลขที่', ensureSlipNo(r));
    T('วันที่ :', L, 230, '23px ' + F, 'right'); T(fmtDMY(r.out), V, 230, 'bold 23px ' + F, 'left'); T('เวลา :', 372, 230, '23px ' + F, 'left'); T(r.out.slice(11, 19), 442, 230, 'bold 23px ' + F, 'left');
    row(276, 'พนักงาน', (CLOUD ? (r.outStaff || staffName()) : set.prep) || '-');
    row(322, 'ทะเบียนรถ', r.plate);
    row(368, 'เวลาเข้า', fmtDMY(r.in) + ' ' + r.in.slice(11, 19));
    row(414, 'เวลาออก', fmtDMY(r.out) + ' ' + r.out.slice(11, 19));
    row(460, 'รวมเวลา', C.fmtDurFull(r.sec));
    row(506, 'หมายเหตุ', fee > 0 ? 'ไม่มีส่วนลด' : 'ฟรี (ไม่เกิน ' + Math.round(r.free) + ' นาที)');
    T('ค่าบริการ :', L, 568, '23px ' + F, 'right'); T(C.fmtMoney(fee), 372, 568, 'bold 46px ' + F, 'right'); T('บาท', 396, 572, '23px ' + F, 'left');
    T(set.slipF || '', W / 2, 640, '24px ' + F, 'center', W - 60);
    return cv;
  }
  function showSlip(r) {
    slipCv = drawSlip(r); slipName = 'สลิป_' + r.plate.replace(/\s+/g, '') + '_' + r.slip + '.png';
    $('slipImg').src = slipCv.toDataURL('image/png');
    $('dPlate').textContent = r.plate; $('dDur').textContent = 'เข้า ' + C.fmtShort(r.in) + ' → ออก ' + C.fmtShort(r.out) + ' • จอด ' + C.fmtDur(r.sec);
    $('dFee').textContent = C.fmtMoney(r.fee); $('dNote').textContent = r.hrs ? 'คิด ' + r.hrs + ' ชม. × ' + C.fmtMoney(r.rate) + ' บาท' : 'ฟรี (ไม่เกิน ' + r.free + ' นาที)';
    $('done').hidden = false; $('done').querySelector('.sheet').scrollTop = 0;
  }
  $('dSave').addEventListener('click', async () => { if (slipCv) { download(await toBlob(slipCv), slipName); toast('บันทึกรูปสลิปแล้ว'); } });
  $('dShare').addEventListener('click', async () => {
    if (!slipCv) return; const f = new File([await toBlob(slipCv)], slipName, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: 'สลิปค่าจอดรถ' }); } catch (e) { /* ยกเลิก */ } }
    else { download(f, slipName); toast('เครื่องนี้แชร์ไฟล์ตรงๆ ไม่ได้ จึงบันทึกรูปให้แทน'); }
  });

  /* ---------- รายการ ---------- */
  function renderList() {
    const f = $('fFilter').value, q = C.plateKey($('fSearch').value);
    let list = recs.map((r, i) => ({ r, i })).filter(({ r }) => (f === 'all' || (f === 'park' ? !r.out : !!r.out)) && (!q || C.plateKey(r.plate).indexOf(q) >= 0));
    list.sort((a, b) => ((b.r.out || b.r.in) < (a.r.out || a.r.in) ? -1 : 1));
    $('listCount').textContent = list.length + ' รายการ' + (list.length > 300 ? ' (แสดง 300 ล่าสุด)' : '');
    $('allList').innerHTML = list.slice(0, 300).map(({ r, i }) => r.out
      ? '<div class="item" data-i="' + i + '"><div><div class="pl">' + esc(r.plate) + '</div><div class="sub">' + C.fmtShort(r.in) + ' → ' + C.fmtShort(r.out) + ' • ' + C.fmtDur(r.sec) + camMark(r) + '</div></div><div class="rt"><div class="amt">' + C.fmtMoney(r.fee) + '<div class="sub">บาท</div></div><button class="go slip" data-slip="' + i + '">สลิป</button></div></div>'
      : '<div class="item park" data-i="' + i + '"><div><div class="pl">' + esc(r.plate) + '</div><div class="sub">เข้า ' + C.fmtShort(r.in) + ' • จอดอยู่' + camMark(r) + '</div></div><button class="go" data-go="' + i + '">ออก</button></div>').join('') || '<div class="muted" style="text-align:center;padding:16px">ไม่พบรายการ</div>';
  }
  $('fFilter').addEventListener('change', renderList); $('fSearch').addEventListener('input', renderList);
  $('allList').addEventListener('click', e => {
    const sl = e.target.closest('[data-slip]'); if (sl) return showSlip(recs[+sl.dataset.slip]);
    const g = e.target.closest('[data-go]');
    if (g) { $('plate').value = recs[+g.dataset.go].plate; clearOcrInfo(); document.querySelector('[data-tab=main]').click(); refreshMain(); return; }
    const it = e.target.closest('.item'); if (it) openEdit(+it.dataset.i);
  });

  /* ---------- แก้ไขรายการ (ใช้ id อ้างอิง เพราะรายการอาจเปลี่ยนลำดับเมื่อซิงก์) ---------- */
  let editId = null;
  const curRec = () => recs.find(x => x.id === editId);
  function openEdit(i) {
    const r = recs[i]; if (!r) return; editId = r.id;
    const full = canFull(), fix = canFixPlate(r);
    $('eP').value = r.plate; $('eIn').value = C.toLocalInput(r.in); $('eOut').value = C.toLocalInput(r.out);
    $('eP').disabled = !fix; $('eIn').disabled = !full; $('eOut').disabled = !full;
    $('eSave').hidden = !fix; $('eDel').hidden = !full; $('eUndo').hidden = !(full && r.out); $('eSlip').hidden = !(r.out && canExit());
    $('ePhIn').hidden = !r.phIn; $('ePhOut').hidden = !r.phOut; $('ePh').hidden = !(r.phIn || r.phOut);
    let info = r.out ? 'ถ้าแก้เวลา ระบบคิดค่าจอดใหม่ด้วยอัตราที่บันทึกไว้ตอนออก (' + r.rate + ' บาท/ชม., ฟรี ' + r.free + ' นาที)' : 'ใส่เวลาออกเพื่อบันทึกออก (คิดตามอัตราปัจจุบันในตั้งค่า)';
    if (!full) info = fix ? 'เครื่องนี้แก้ได้เฉพาะ "ทะเบียน" — ถ้าต้องแก้เวลาให้เรียกผู้ดูแลตู้ (เข้าโหมดผู้ดูแล)' : 'ดูอย่างเดียว — เครื่องนี้แก้รายการนี้ไม่ได้';
    if (CLOUD && (r.inStaff || r.outStaff || r.flag)) info += '\n' + (r.inStaff ? 'เข้าโดย ' + r.inStaff + '  ' : '') + (r.outStaff ? 'ออกโดย ' + r.outStaff + '  ' : '') + (r.flag === 'manual' ? '⚠ บันทึกออกด้วยมือ (ไม่พบรายการขาเข้า)' : r.flag === 'import' ? '(นำเข้าจากข้อมูลเดิม)' : '');
    $('eInfo').style.whiteSpace = 'pre-line'; $('eInfo').textContent = info;
    $('edit').hidden = false;
  }
  $('eCancel').addEventListener('click', () => { $('edit').hidden = true; });
  $('eSave').addEventListener('click', async () => {
    const r = curRec(); if (!r) return;
    const plate = cleanPlate($('eP').value), tin = C.fromLocalInput($('eIn').value), tout = C.fromLocalInput($('eOut').value);
    if (!plate) return toast('ทะเบียนว่าง', true);
    if (!canFull()) {                                   // ขาเข้า/ขาออก: แก้ได้เฉพาะทะเบียน
      if (plate === r.plate) { $('edit').hidden = true; return; }
      if (!r.out && recs.some(x => x.id !== r.id && !x.out && C.plateKey(x.plate) === C.plateKey(plate))) return toast('ทะเบียนนี้มีรถจอดอยู่แล้ว', true);
      r.plate = plate; save(); $('edit').hidden = true; toast('แก้ทะเบียนแล้ว'); renderAll();
      Cloud.enqueue({ fn: 'rec_fix_plate', args: { p_id: r.id, p_plate: plate, p_staff: staffName() } }); syncNow(); return;
    }
    if (!C.validStamp(tin)) return toast('เวลาเข้าไม่ถูกต้อง', true);
    if (tout && !C.validStamp(tout)) return toast('เวลาออกไม่ถูกต้อง', true);
    if (!tout && $('eOut').value) return toast('เวลาออกไม่ถูกต้อง', true);
    if (!tout && recs.some(x => x.id !== r.id && !x.out && C.plateKey(x.plate) === C.plateKey(plate))) return toast('ทะเบียนนี้มีรถจอดอยู่แล้ว', true);
    if (tout && C.diffSec(tin, tout) < 0) return toast('เวลาออกน้อยกว่าเวลาเข้า', true);
    if (CLOUD) {                                        // ผู้ดูแลตู้: ส่งเฉพาะที่เปลี่ยน แล้วให้เซิร์ฟเวอร์คิดเงินใหม่ + บันทึกประวัติ
      const patch = {};
      if (plate !== r.plate) patch.plate = plate;
      if (tin !== r.in) patch.in = tin;
      if (tout !== (r.out || '')) patch.out = tout;
      if (!Object.keys(patch).length) { $('edit').hidden = true; return; }
      if (tout && !r.out) { patch.rate = +set.rate; patch.free = +set.free; patch.ded = set.ded ? 1 : 0; }
      const res = await adminCall('rec_admin_update', { p_id: r.id, p_patch: patch, p_staff: staffName() });
      if (res && res.ok) { if (patch.out === '' && r.phOut) PH.del(r.id + ':out').catch(() => {}); $('edit').hidden = true; toast('แก้ไขแล้ว (บันทึกประวัติไว้)'); }
      else if (res) toast('แก้ไขไม่สำเร็จ: ' + (res.err || ''), true);
      return;
    }
    const old = Object.assign({}, r); r.plate = plate; r.in = tin;
    if (tout) {
      const sec = C.diffSec(tin, tout);
      const rate = r.out ? r.rate : +set.rate, free = r.out ? r.free : +set.free, ded = r.out ? !!r.ded : !!set.ded, f = C.calcFee(sec, rate, free, ded);
      Object.assign(r, { out: tout, sec, hrs: f.hours, rate, free, ded: ded ? 1 : 0, fee: f.fee });
    } else { if (r.phOut) PH.del(r.id + ':out').catch(() => {}); ['out', 'sec', 'hrs', 'rate', 'free', 'ded', 'fee', 'slip', 'phOut'].forEach(k => delete r[k]); r.out = ''; }
    if (!save()) { Object.keys(r).forEach(k => delete r[k]); Object.assign(r, old); return; }
    $('edit').hidden = true; toast('แก้ไขแล้ว'); renderAll();
  });
  $('eSlip').addEventListener('click', () => { const r = curRec(); if (r && r.out) { $('edit').hidden = true; showSlip(r); } });
  $('eUndo').addEventListener('click', async () => {
    const r = curRec(); if (!r || !confirm('ยกเลิกการออกของ ' + r.plate + ' ให้กลับเป็นจอดอยู่?')) return;
    if (CLOUD) { const res = await adminCall('rec_undo_exit', { p_id: r.id, p_staff: staffName() }); if (res && res.ok) { if (r.phOut) PH.del(r.id + ':out').catch(() => {}); $('edit').hidden = true; toast('ยกเลิกการออกแล้ว (บันทึกประวัติไว้)'); } return; }
    if (r.phOut) PH.del(r.id + ':out').catch(() => {});
    ['sec', 'hrs', 'rate', 'free', 'ded', 'fee', 'slip', 'phOut'].forEach(k => delete r[k]); r.out = '';
    save(); $('edit').hidden = true; toast('ยกเลิกการออกแล้ว'); renderAll();
  });
  $('eDel').addEventListener('click', async () => {
    const r = curRec(); if (!r || !confirm('ลบรายการ ' + r.plate + ' ?')) return;
    if (CLOUD) { const res = await adminCall('rec_delete', { p_id: r.id, p_staff: staffName() }); if (res && res.ok) { delPhotos(r); recs = recs.filter(x => x.id !== r.id); save(); $('edit').hidden = true; toast('ลบแล้ว (บันทึกประวัติไว้)'); renderAll(); } return; }
    delPhotos(r); recs.splice(recs.indexOf(r), 1); save(); $('edit').hidden = true; toast('ลบแล้ว'); renderAll();
  });

  /* ---------- รูปประกอบ: ประทับทะเบียน+เวลา แล้วเก็บ / เปิดดู ---------- */
  let pend = null, viewUrl = null, viewBlob = null, viewName = 'photo.jpg';
  function takePend() { const p = pend; pend = null; return p; }
  function evidence(frame, plate, kind, stamp, taken) {
    const W = frame.width, H = frame.height, F = '"Noto Sans Thai","Sarabun",Tahoma,sans-serif', fs = Math.max(16, Math.round(W / 26)), pad = Math.round(fs * 0.45), bd = Math.max(6, Math.round(W / 90)), bh = Math.round(fs * 2.3 + pad * 2);
    const cv = document.createElement('canvas'); cv.width = W + 2 * bd; cv.height = H + bd + bh;     // กรอบทึบรอบรูป + แถบข้อความทึบใต้รูป (ไม่บังภาพ)
    const g = cv.getContext('2d'); g.fillStyle = '#111827'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(frame, bd, bd);
    const y0 = bd + H, x0 = bd + pad, mw = W - 2 * pad; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillStyle = '#fff'; g.font = 'bold ' + fs + 'px ' + F;
    g.fillText(plate + '  •  ' + (kind === 'in' ? 'เข้า ' : 'ออก ') + fmtDMY(stamp) + ' ' + stamp.slice(11, 19), x0, y0 + pad + fs / 2, mw);
    const tk = C.fmtStamp(taken || new Date());
    g.fillStyle = '#fde68a'; g.font = Math.round(fs * 0.8) + 'px ' + F;
    g.fillText('ถ่ายภาพ ' + fmtDMY(tk) + ' ' + tk.slice(11, 19), x0, y0 + bh - pad - fs * 0.45, mw);
    return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.65));
  }
  async function attachPhoto(r, kind, p) {
    if (!p || !r.id) return;
    try {
      const blob = await evidence(p.frame, r.plate, kind, kind === 'in' ? r.in : r.out, p.at);
      await PH.put(r.id + ':' + kind, blob);
      r[kind === 'in' ? 'phIn' : 'phOut'] = 1; save(); renderAll();
    } catch (e) { toast('บันทึกรูปประกอบไม่ได้ (' + (e.name || e.message) + ') แต่รายการบันทึกแล้ว', true); }
  }
  async function viewPhoto(r, kind) {
    let rec = null; try { rec = await PH.get(r.id + ':' + kind); } catch (e) { /* ignore */ }
    if (!rec) return toast('ไม่พบรูป (อาจเกินกำหนดเก็บรูป ' + set.photoDays + ' วัน)', true);
    if (viewUrl) URL.revokeObjectURL(viewUrl);
    viewBlob = rec.blob; viewUrl = URL.createObjectURL(rec.blob); viewName = r.plate.replace(/\s+/g, '') + '_' + kind + '.jpg';
    $('vImg').src = viewUrl; $('vCap').textContent = (kind === 'in' ? 'รูปตอนเข้า' : 'รูปตอนออก') + ' • ' + r.plate;
    $('viewer').hidden = false;
  }
  $('ePhIn').addEventListener('click', () => { const r = curRec(); if (r) viewPhoto(r, 'in'); });
  $('ePhOut').addEventListener('click', () => { const r = curRec(); if (r) viewPhoto(r, 'out'); });
  $('vClose').addEventListener('click', () => { $('viewer').hidden = true; });
  $('vSave').addEventListener('click', () => { if (viewBlob) download(viewBlob, viewName); });

  /* ---------- ใบสรุป ---------- */
  let rep = null;
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function initSumInputs() { const d = new Date(); $('sDay').value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); $('sMonth').value = d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function hdr() { return { proj: cleanPlate($('hProj').value), prep: cleanPlate($('hPrep').value), appr: cleanPlate($('hAppr').value) }; }
  function renderSummary() {
    if (!canFull() && $('sType').value === 'month') $('sType').value = 'day';
    $('sType').hidden = !canFull();
    const month = $('sType').value === 'month';
    $('sDay').hidden = month; $('sMonth').hidden = !month;
    const v = (month ? $('sMonth').value : $('sDay').value).split('-').map(Number);
    if (!v[0] || !v[1]) { rep = null; return; }
    rep = C.buildReport(recs, month ? 'month' : 'day', v[0], v[1], v[2] || 1);
    $('sIn').textContent = rep.rIn; $('sOut').textContent = rep.rOut; $('sPark').textContent = rep.rPark; $('sCash').textContent = C.fmtMoney(rep.rCash);
    const cls = ['c', 'c', '', 'c', 'c', 'c', 'r', ''];
    renderStaffSplit(month ? v[0] + '/' + pad(v[1]) : v[0] + '/' + pad(v[1]) + '/' + pad(v[2]));
    $('sTable').innerHTML = '<thead><tr>' + C.COLS.map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>' +
      (rep.rows.map(r => '<tr>' + C.cells(r).map((x, i) => '<td class="' + cls[i] + '">' + esc(x) + '</td>').join('') + '</tr>').join('') || '<tr><td colspan="8" class="c muted">ไม่มีรายการ</td></tr>') + '</tbody>';
  }
  ['sType', 'sDay', 'sMonth'].forEach(id => $(id).addEventListener('change', renderSummary));
  // ช่องหัวใบสรุป มี 2 ที่ (ใบสรุป/ตั้งค่า) ผูกกับค่าเดียวกัน
  [['hProj', 'sProj', 'proj'], ['hPrep', 'sPrep', 'prep'], ['hAppr', 'sAppr', 'appr']].forEach(([a, b, k]) => [[a, b], [b, a]].forEach(([from, to]) => $(from).addEventListener('input', () => { set[k] = $(from).value; $(to).value = set[k]; saveSet(); if (k !== 'prep') pushSettings(); })));

  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // วาดรูปใบสรุป (กว้าง 1000px, หน้าละ 30 แถว, หัวตารางซ้ำทุกหน้า, สรุปยอด+ลายเซ็นอยู่หน้าสุดท้าย)
  function drawPages(rep, h) {
    const FONT = '"Noto Sans Thai","Sarabun",Tahoma,sans-serif';
    const W = 1000, mx = 30, rowH = 34, yTab = 180, widths = [50, 100, 125, 85, 120, 135, 115, 210], align = ['center', 'center', 'left', 'center', 'center', 'center', 'right', 'left'];
    const nPages = Math.max(1, Math.ceil(rep.rows.length / IMG_ROWS)), pages = [];
    for (let p = 0; p < nPages; p++) {
      const rows = rep.rows.slice(p * IMG_ROWS, (p + 1) * IMG_ROWS), nr = Math.max(1, rows.length), last = p === nPages - 1;
      const ySum = yTab + 40 + nr * rowH + 22, ySig = ySum + 126, H = last ? ySig + 106 : ySum + 40;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.textBaseline = 'middle';
      const T = (s, x, y, w, hh, font, color, al) => { g.font = font; g.fillStyle = color; g.textAlign = al || 'left'; const px = al === 'center' ? x + w / 2 : al === 'right' ? x + w : x; g.fillText(String(s), px, y + hh / 2, w); };
      T('ใบสรุปรายการรถเข้า-ออก', 0, 28, W, 44, 'bold 30px ' + FONT, '#111827', 'center');
      if (nPages > 1) T('หน้า ' + (p + 1) + ' / ' + nPages, 0, 8, W - mx, 24, '14px ' + FONT, '#64748b', 'right');
      T('ชื่อโครงการ / อาคาร / ลานจอดรถ:  ' + C.blank(h.proj), mx, 82, W - 2 * mx, 30, '17px ' + FONT, '#111827');
      T('รอบรายงาน:  ' + rep.typeTH + '          วันที่ / งวด:  ' + rep.period, mx, 112, W - 2 * mx, 30, '17px ' + FONT, '#111827');
      T('ผู้จัดทำ / รปภ. เวร:  ' + C.blank(h.prep) + '          ผู้อนุมัติ:  ' + C.blank(h.appr), mx, 142, W - 2 * mx, 30, '17px ' + FONT, '#111827');
      g.strokeStyle = '#444b5a'; g.lineWidth = 1;
      let x = mx;
      C.COLS.forEach((c, i) => { g.fillStyle = '#e5eaf3'; g.fillRect(x, yTab, widths[i], 40); g.strokeRect(x + .5, yTab + .5, widths[i], 40); T(c, x + 4, yTab, widths[i] - 8, 40, 'bold 15px ' + FONT, '#111827', 'center'); x += widths[i]; });
      if (!rep.rows.length) { g.strokeRect(mx + .5, yTab + 40.5, 940, rowH); T('ไม่มีรายการ', mx, yTab + 40, 940, rowH, '15px ' + FONT, '#111827', 'center'); }
      rows.forEach((r, j) => {
        const y = yTab + 40 + j * rowH; x = mx;
        if ((p * IMG_ROWS + j) % 2 === 1) { g.fillStyle = '#f6f8fc'; g.fillRect(mx, y, 940, rowH); }
        C.cells(r).forEach((v, i) => { g.strokeStyle = '#444b5a'; g.strokeRect(x + .5, y + .5, widths[i], rowH); T(v, x + 6, y, widths[i] - 12, rowH, '15px ' + FONT, '#111827', align[i]); x += widths[i]; });
      });
      if (last) {
        T('รถเข้าทั้งหมด: ' + rep.rIn + ' คัน   |   รถออกแล้ว: ' + rep.rOut + ' คัน   |   รถค้างในลาน: ' + rep.rPark + ' คัน', mx, ySum, W - 2 * mx, 32, 'bold 17px ' + FONT, '#111827');
        T('ยอดเก็บเงินสด: ' + C.fmtMoney(rep.rCash) + ' บาท', mx, ySum + 32, W - 2 * mx, 32, 'bold 17px ' + FONT, '#111827');
        T('รวมค่าจอดสุทธิ: ' + C.fmtMoney(rep.rCash) + ' บาท', mx, ySum + 64, W - 2 * mx, 32, 'bold 17px ' + FONT, '#92400e');
        [[60, h.prep, 'ผู้จัดทำ / รปภ. เวร'], [560, h.appr, 'ผู้อนุมัติ']].forEach(([sx, nm, role]) => {
          T('ลงชื่อ ................................', sx, ySig, 380, 26, '16px ' + FONT, '#111827', 'center');
          T('( ' + (nm || '                              ') + ' )', sx, ySig + 26, 380, 26, '16px ' + FONT, '#111827', 'center');
          T(role, sx, ySig + 52, 380, 24, '16px ' + FONT, '#111827', 'center');
        });
      } else T('(มีต่อหน้าถัดไป)', mx, ySum, W - 2 * mx, 30, '14px ' + FONT, '#64748b', 'right');
      pages.push(cv);
    }
    return pages;
  }
  const toBlob = cv => new Promise(res => cv.toBlob(res, 'image/png'));
  async function pageFiles() {
    if (!rep) renderSummary(); if (!rep) return [];
    const pages = drawPages(rep, hdr()), files = [];
    for (let i = 0; i < pages.length; i++) files.push(new File([await toBlob(pages[i])], 'ใบสรุป_' + rep.key + (pages.length > 1 ? '_p' + (i + 1) : '') + '.png', { type: 'image/png' }));
    return files;
  }
  $('xPng').addEventListener('click', async () => {
    const files = await pageFiles(); if (!files.length) return toast('เลือกวันที่ก่อน', true);
    for (const f of files) { download(f, f.name); await sleep(400); }
    toast('บันทึกรูป ' + files.length + ' ไฟล์ (ดูในโฟลเดอร์ดาวน์โหลด)');
  });
  $('xShare').addEventListener('click', async () => {
    const files = await pageFiles(); if (!files.length) return toast('เลือกวันที่ก่อน', true);
    if (navigator.canShare && navigator.canShare({ files })) { try { await navigator.share({ files, title: 'ใบสรุปรายการรถเข้า-ออก ' + rep.period }); } catch (e) { /* ยกเลิก */ } }
    else { for (const f of files) { download(f, f.name); await sleep(400); } toast('เครื่องนี้แชร์ไฟล์ตรงๆ ไม่ได้ จึงบันทึกรูปให้แทน'); }
  });
  $('xPdf').addEventListener('click', () => {
    if (!rep) renderSummary(); if (!rep) return toast('เลือกวันที่ก่อน', true);
    const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    fr.srcdoc = C.reportHTML(rep, hdr()); document.body.appendChild(fr);
    fr.onload = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { toast('พิมพ์ไม่ได้', true); } setTimeout(() => fr.remove(), 60000); };
    toast('เลือก "บันทึกเป็น PDF" ในหน้าพิมพ์');
  });
  $('xCsv').addEventListener('click', () => {
    if (!rep) renderSummary(); if (!rep) return toast('เลือกวันที่ก่อน', true);
    download(new Blob(['\uFEFF' + C.reportCSV(rep, hdr())], { type: 'text/csv;charset=utf-8' }), 'ใบสรุป_' + rep.key + '.csv');
  });
  $('xCopy').addEventListener('click', async () => {
    if (!rep) renderSummary(); if (!rep) return toast('เลือกวันที่ก่อน', true);
    const t = C.reportText(rep, hdr());
    try { await navigator.clipboard.writeText(t); toast('คัดลอกแล้ว วางใน LINE ได้เลย'); }
    catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); toast('คัดลอกแล้ว'); } catch (e2) { toast('คัดลอกไม่ได้', true); } a.remove(); }
  });

  /* ---------- ตั้งค่า / ข้อมูล ---------- */
  function snapList() { return Object.keys(localStorage).filter(k => k.indexOf(K.snap) === 0).sort().reverse(); }
  function renderSettings() {
    $('sPhDays').value = set.photoDays || 14;
    if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => { $('phInfo').textContent = 'พื้นที่เก็บข้อมูลที่ใช้ตอนนี้ ' + (e.usage / 1048576).toFixed(1) + ' MB จากที่ได้ ~' + Math.round(e.quota / 1048576) + ' MB'; }).catch(() => {});
    $('sSlipT').value = set.slipT || ''; $('sSlipF').value = set.slipF || '';
    $('sRate').value = set.rate; $('sFree').value = set.free; $('sDed').checked = !!set.ded;
    $('dSnap').innerHTML = snapList().map(k => { const d = k.slice(K.snap.length); let n = 0; try { n = JSON.parse(localStorage.getItem(k)).length; } catch (e) { /* ignore */ } return '<option value="' + k + '">' + d.slice(6) + '/' + d.slice(4, 6) + '/' + (+d.slice(0, 4) + 543) + ' (' + n + ' รายการ)</option>'; }).join('') || '<option value="">ยังไม่มีสำรอง</option>';
    renderCloudCard();
    $('about').innerHTML = 'บันทึกรถเข้า-ออก <b>' + VER + '</b> • รูปแบบ CSV เข้ากันได้กับ ParkingCalc.au3<br>OCR: PaddleOCR PP-OCRv5 (ไทย) ทำงานในเครื่อง ไม่ส่งรูปออกไปที่ใด';
  }
  $('sPhDays').addEventListener('input', () => { set.photoDays = Math.max(1, Math.round(Number($('sPhDays').value) || 14)); saveSet(); });
  $('sSlipT').addEventListener('input', () => { set.slipT = $('sSlipT').value; saveSet(); pushSettings(); });
  $('sSlipF').addEventListener('input', () => { set.slipF = $('sSlipF').value; saveSet(); pushSettings(); });
  $('sRate').addEventListener('input', () => { set.rate = Math.max(0, Number($('sRate').value) || 0); saveSet(); refreshMain(); pushSettings(); });
  $('sFree').addEventListener('input', () => { set.free = Math.max(0, Number($('sFree').value) || 0); saveSet(); refreshMain(); pushSettings(); });
  $('sDed').addEventListener('change', () => { set.ded = $('sDed').checked; saveSet(); refreshMain(); pushSettings(); });
  function exportAll() {
    if (!recs.length) return toast('ยังไม่มีข้อมูล', true);
    download(new Blob(['\uFEFF' + C.toCSV(recs)], { type: 'text/csv;charset=utf-8' }), 'ParkingLog_' + todayKey() + '.csv');
    try { localStorage.setItem(K.exp, String(Date.now())); } catch (e) { /* ignore */ }
    $('backupBanner').hidden = true; toast('ส่งออก ParkingLog แล้ว');
  }
  $('dExport').addEventListener('click', exportAll); $('bnExport').addEventListener('click', exportAll);
  $('bnClose').addEventListener('click', () => { $('backupBanner').hidden = true; try { sessionStorage.setItem(K.banner, '1'); } catch (e) { /* ignore */ } });
  $('dImport').addEventListener('click', () => $('dFile').click());
  $('dFile').addEventListener('change', async () => {
    const f = $('dFile').files[0]; $('dFile').value = ''; if (!f) return;
    const list = C.fromCSV(await f.text()); if (!list.length) return toast('ไม่พบรายการในไฟล์ (ต้องเป็น CSV ของโปรแกรมนี้/ParkingCalc)', true);
    const have = new Set(recs.map(r => C.plateKey(r.plate) + '|' + r.in)), add = list.filter(r => !have.has(C.plateKey(r.plate) + '|' + r.in));
    if (!confirm('พบ ' + list.length + ' รายการ (ใหม่ ' + add.length + ' รายการ)\nรวมเข้ากับข้อมูลเดิม?')) return;
    add.forEach(r => { r.id = newId(); }); recs = recs.concat(add); save(); renderAll(); toast('นำเข้า ' + add.length + ' รายการ');
  });
  $('dRestore').addEventListener('click', () => {
    const k = $('dSnap').value; if (!k) return;
    let data; try { data = JSON.parse(localStorage.getItem(k)); } catch (e) { return toast('อ่านสำรองไม่ได้', true); }
    if (!confirm('กู้คืนข้อมูลจากสำรอง ' + $('dSnap').selectedOptions[0].textContent + ' ?\nข้อมูลปัจจุบันจะถูกแทนที่ (ส่งออก CSV เก็บไว้ก่อนจะปลอดภัยกว่า)')) return;
    recs = data; ensureIds(); save(); renderAll(); renderSettings(); toast('กู้คืนแล้ว');
  });
  $('dClear').addEventListener('click', () => {
    if (!recs.length) return toast('ไม่มีข้อมูล');
    if (!confirm('ลบข้อมูลทั้งหมด ' + recs.length + ' รายการ?\nควรส่งออก CSV ไว้ก่อน')) return;
    if (prompt('พิมพ์คำว่า ลบ เพื่อยืนยัน') !== 'ลบ') return;
    recs.forEach(delPhotos); recs = []; save(); renderAll(); toast('ลบแล้ว (ยังกู้คืนจากสำรองรายวันได้ แต่รูปประกอบถูกลบ)');
  });

  /* ---------- กล้อง + OCR ---------- */
  let ocr = null, ocrLoading = null, stream = null, scanning = false, busy = false, lastAuto = '', stable = 0, lastRes = null;
  function loadOcr() {
    if (ocr) return Promise.resolve(ocr);
    if (ocrLoading) return ocrLoading;
    ocrLoading = (async () => {
      ort.env.wasm.wasmPaths = new URL('vendor/', location.href).href; ort.env.wasm.numThreads = 1;
      const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r; });
      const [det, rec, cs] = await Promise.all([get('models/det_model.onnx').then(r => r.arrayBuffer()), get('models/rec_model.onnx').then(r => r.arrayBuffer()), get('models/charset.json').then(r => r.json())]);
      const o = new PlateOCR();
      await o.init(ort, { det: new Uint8Array(det), rec: new Uint8Array(rec), charset: cs, sessionOptions: { executionProviders: ['wasm'] } });
      ocr = o; return o;
    })();
    ocrLoading.catch(() => { ocrLoading = null; });
    return ocrLoading;
  }
  const camStatus = s => { $('camStatus').textContent = s; };
  function guideCrop(video) {
    const box = $('cam').getBoundingClientRect(), gd = $('camGuide').getBoundingClientRect();
    const vw = video.videoWidth, vh = video.videoHeight, s = Math.max(box.width / vw, box.height / vh);
    const ox = (vw * s - box.width) / 2, oy = (vh * s - box.height) / 2;
    return { x: Math.max(0, (gd.left - box.left + ox) / s), y: Math.max(0, (gd.top - box.top + oy) / s), w: Math.min(vw, gd.width / s), h: Math.min(vh, gd.height / s) };
  }
  function toCanvas(src, sx, sy, sw, sh, maxW) {
    const sc = Math.min(1, maxW / sw), cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(sw * sc)); cv.height = Math.max(1, Math.round(sh * sc));
    const g = cv.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, sx, sy, sw, sh, 0, 0, cv.width, cv.height); return cv;
  }
  const imgData = cv => { const g = cv.getContext('2d', { willReadFrequently: true }), d = g.getImageData(0, 0, cv.width, cv.height); return { data: d.data, width: d.width, height: d.height }; };

  async function openCam() {
    $('cam').hidden = false; camStatus('กำลังเปิดกล้อง…'); lastAuto = ''; stable = 0; audioCtx();
    loadOcr().then(() => { if (!$('cam').hidden) camStatus('เล็งป้ายทะเบียนให้อยู่ในกรอบ — อ่านอัตโนมัติ หรือกดปุ่มแดง'); }).catch(e => camStatus('โหลดโมเดล OCR ไม่สำเร็จ: ' + e.message));
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camStatus('เบราว์เซอร์นี้เปิดกล้องไม่ได้ — ใช้ "รูปจากเครื่อง" แทน'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      const v = $('camVideo'); v.srcObject = stream; await v.play().catch(() => {});
      scanning = true; scanLoop();
    } catch (e) { camStatus('เปิดกล้องไม่ได้ (' + (e.name || e.message) + ') — ใช้ "รูปจากเครื่อง" แทน หรืออนุญาตกล้องในเบราว์เซอร์'); }
  }
  /* เสียง + แฟลชวาบ + สั่น ตอนถ่าย/อ่านได้ (สร้างเสียงชัตเตอร์ด้วย WebAudio ไม่ต้องมีไฟล์) */
  let actx = null;
  function audioCtx() { try { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { actx = null; } return actx; }
  function shutterFx() {
    try { if (navigator.vibrate) navigator.vibrate(35); } catch (e) { /* ignore */ }
    const cam = $('cam'), fl = document.createElement('div'); fl.className = 'camflash'; cam.appendChild(fl); setTimeout(() => fl.remove(), 350);
    const a = audioCtx(); if (!a) return;
    const click = (t0, f, dur) => {
      const n = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
      const src = a.createBufferSource(); src.buffer = buf;
      const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 1.2;
      const g = a.createGain(); g.gain.setValueAtTime(0.9, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      src.connect(bp); bp.connect(g); g.connect(a.destination); src.start(t0);
    };
    const t = a.currentTime; click(t, 2600, 0.05); click(t + 0.075, 1500, 0.07);
  }
  function closeCam() {
    scanning = false; if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    $('camVideo').srcObject = null; $('cam').hidden = true;
  }
  async function scanLoop() {
    while (scanning) {
      const v = $('camVideo');
      if (ocr && !busy && v.videoWidth > 0) {
        busy = true;
        try {
          const c = guideCrop(v), cv = toCanvas(v, c.x, c.y, c.w, c.h, 960), r = await ocr.read(imgData(cv));
          lastRes = { r, cv, t: Date.now() };
          if (!scanning) { busy = false; break; }
          if (r.matched && r.conf >= 0.8) {
            camStatus('อ่านได้: ' + r.plate);
            if (r.plate === lastAuto) stable++; else { lastAuto = r.plate; stable = 1; }
            if (stable >= 2) { busy = false; shutterFx(); acceptOcr(r, cv, grabFrame(v)); return; }
          } else { lastAuto = ''; stable = 0; camStatus(r.plate ? 'กำลังอ่าน… ' + r.plate : 'เล็งป้ายทะเบียนให้อยู่ในกรอบ'); }
        } catch (e) { camStatus('OCR ผิดพลาด: ' + e.message); await sleep(1000); }
        busy = false;
      }
      await sleep(150);
    }
  }
  function grabFrame(src, w, h) {
    w = w || src.videoWidth || src.width; h = h || src.videoHeight || src.height;
    const s = Math.min(1, 1024 / Math.max(w, h)), cv = document.createElement('canvas'); cv.width = Math.round(w * s); cv.height = Math.round(h * s);
    cv.getContext('2d').drawImage(src, 0, 0, w, h, 0, 0, cv.width, cv.height); cv.at = new Date(); return cv;
  }
  async function readOnce(cv, frame) {
    camStatus('กำลังอ่านทะเบียน…');
    try { const o = await loadOcr(); while (busy) await sleep(50); busy = true; let r; try { r = await o.read(imgData(cv)); } finally { busy = false; } acceptOcr(r, cv, frame); }
    catch (e) { camStatus('อ่านไม่สำเร็จ: ' + e.message); }
  }
  $('camShot').addEventListener('click', async () => {
    const v = $('camVideo'); if (!v.videoWidth) return toast('กล้องยังไม่พร้อม', true);
    scanning = false; shutterFx(); const fr = grabFrame(v), c = guideCrop(v), cv = toCanvas(v, c.x, c.y, c.w, c.h, 960);
    camStatus('กำลังอ่านทะเบียน…');
    // ถ้าตัวอ่านอัตโนมัติเพิ่งอ่านได้ทะเบียน (ไม่เกิน ~1.5 วิ) ใช้ผลนั้นเลย ไม่ต้องอ่านซ้ำ — กดแล้วขึ้นทันที
    const fresh = () => lastRes && lastRes.r.plate && Date.now() - lastRes.t < 1500;
    while (busy && !fresh()) await sleep(30);
    if (fresh()) { const x = lastRes; lastRes = null; return acceptOcr(x.r, cv, fr); }
    readOnce(cv, fr);
  });
  $('camGallery').addEventListener('click', () => $('camFile').click());
  $('camFile').addEventListener('change', async () => {
    const f = $('camFile').files[0]; $('camFile').value = ''; if (!f) return;
    scanning = false; camStatus('กำลังอ่านรูป…');
    try {
      let src; if (window.createImageBitmap) src = await createImageBitmap(f, { imageOrientation: 'from-image' }); else { src = new Image(); src.src = URL.createObjectURL(f); await src.decode(); }
      const w = src.width, h = src.height, big = toCanvas(src, 0, 0, w, h, 1280); await readOnce(big, grabFrame(big, big.width, big.height));
    } catch (e) { camStatus('เปิดรูปไม่ได้: ' + e.message); }
  });
  $('camClose').addEventListener('click', closeCam);
  $('btnScan').addEventListener('click', openCam);
  setTimeout(() => { if (!ocr && canEnter()) loadOcr().catch(() => {}); }, 3000);   // โหลดโมเดลรอไว้ กดสแกนครั้งแรกจะไม่ต้องรอ

  function clearOcrInfo() { $('ocrInfo').hidden = true; pend = null; }
  function acceptOcr(r, cv, frame) {
    closeCam(); pend = frame ? { frame, at: frame.at || new Date() } : null;
    if (!r.plate) { toast('อ่านทะเบียนไม่ได้ ลองถ่ายใหม่หรือพิมพ์เอง', true); showOcrInfo(r, cv); return; }
    $('plate').value = r.plate; showOcrInfo(r, cv); refreshMain();
    toast('อ่านได้: ' + r.plate);
  }
  function showOcrInfo(r, cv) {
    const th = document.createElement('canvas'), s = Math.min(1, 240 / cv.width); th.width = Math.round(cv.width * s); th.height = Math.round(cv.height * s);
    th.getContext('2d').drawImage(cv, 0, 0, th.width, th.height); $('ocrThumb').src = th.toDataURL('image/jpeg', 0.7);
    $('ocrProv').textContent = r.province ? 'จังหวัด: ' + r.province : '';
    const warn = !r.plate ? 'อ่านไม่ได้ — พิมพ์เอง หรือถ่ายใหม่' : (!r.matched || r.conf < 0.85) ? 'ความมั่นใจต่ำ ตรวจทะเบียนอีกครั้งก่อนบันทึก' : '';
    $('ocrWarn').hidden = !warn; $('ocrWarn').textContent = warn;
    $('ocrChips').innerHTML = r.lines.map(l => '<button class="chip" data-t="' + esc(l.text) + '">' + esc(l.text) + '</button>').join('');
    $('ocrInfo').hidden = false;
  }
  $('ocrChips').addEventListener('click', e => { const c = e.target.closest('[data-t]'); if (!c) return; $('plate').value = PlateOCR.parsePlate(c.dataset.t) || c.dataset.t; refreshMain(); });

  /* =====================================================================
   * โหมดหลายเครื่อง (Supabase): ซิงก์ / บทบาท / PIN ผู้ดูแลตู้ / QR จับคู่เครื่อง
   * ===================================================================== */
  let syncing = false, kickAgain = false, online = true, needFull = false, revoked = false;
  let lastAct = Date.now(), lastTouch = 0, settingsT = null, qrTimer = null, scanStream = null, scanOn = false;
  const nowStamp = () => C.fmtStamp(new Date());
  const roleLabel = r => ({ in: 'ขาเข้า', out: 'ขาออก', both: 'เข้า+ออก', admin: 'ผู้ดูแลตู้', local: 'เครื่องเดียว' })[r] || r;
  const saveCl = () => { if (CLOUD) Cloud.setCfg(Object.assign({}, cl, { admin: false })); };
  const errMsg = e => (e && (e.message || e.code)) || 'ไม่ทราบสาเหตุ';

  /* ---------- หน้าต่างอเนกประสงค์ ---------- */
  function openSheet(html) { const b = $('sheetBody'); b.innerHTML = html; $('sheet').hidden = false; b.scrollTop = 0; return b; }
  function closeSheet() { stopScan(); clearInterval(qrTimer); qrTimer = null; $('sheet').hidden = true; $('sheetBody').innerHTML = ''; }
  const sq = sel => $('sheetBody').querySelector(sel);
  function stopScan() { scanOn = false; if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; } }

  /* ---------- แปลงรายการจากเซิร์ฟเวอร์ ---------- */
  function mapRec(s) {
    const r = { id: s.id, plate: s.plate, in: s.in, out: s.out || '' };
    ['sec', 'hrs', 'rate', 'free', 'fee', 'slip', 'flag', 'inDev', 'inStaff', 'outDev', 'outStaff', 'upd'].forEach(k => { if (s[k] != null) r[k] = s[k]; });
    if (s.ded != null) r.ded = +s.ded;
    return r;
  }
  function mergeServer(s) {
    const i = recs.findIndex(x => x.id === s.id);
    if (s.del) { if (i >= 0) { delPhotos(recs[i]); recs.splice(i, 1); } return; }
    const n = mapRec(s);
    if (i >= 0) { const o = recs[i]; if (o.phIn) n.phIn = o.phIn; if (o.phOut && n.out) n.phOut = o.phOut; recs[i] = n; } else recs.push(n);
  }
  // เครื่องที่ไม่ใช่ผู้ดูแล เห็นเฉพาะช่วงที่เซิร์ฟเวอร์ให้เห็น (ตัดของเก่าออกจากแคช)
  function prune() {
    if (adminOn()) return;
    const cIn = C.fmtStamp(new Date(Date.now() - 86400000)), cOut = C.fmtStamp(new Date(Date.now() - 3 * 86400000));
    recs = recs.filter(r => cl.role === 'in' ? (r.inDev === cl.devId && r.in >= cIn) : (!r.out || r.out >= cOut));
  }
  function applyServerSettings(res) {
    const sig = JSON.stringify([res.settings, res.staff, res.lot_name, res.device]);
    if (sig === lastSig) return; lastSig = sig;
    if (res.settings && !settingsT) {
      const st = res.settings;
      ['rate', 'free'].forEach(k => { if (st[k] != null) set[k] = +st[k]; });
      if (st.ded != null) set.ded = !!st.ded;
      ['proj', 'appr', 'slipT', 'slipF'].forEach(k => { if (st[k] != null) set[k] = st[k]; });
      saveSet();
    }
    if (Array.isArray(res.staff)) cl.staff = res.staff;
    if (res.lot_name) cl.lotName = res.lot_name;
    if (res.device) { if (res.device.role) cl.role = res.device.role; cl.devName = res.device.name || cl.devName; cl.expires = res.device.expires_at || null; }
    saveCl();
  }
  function applyPull(res, full) {
    const pend = Cloud.pendingIds();
    if (full) {
      const old = new Map(recs.map(x => [x.id, x])), keep = recs.filter(x => pend.has(x.id));
      recs = [];
      res.records.forEach(s => { if (s.del || pend.has(s.id)) return; const n = mapRec(s), o = old.get(s.id); if (o) { if (o.phIn) n.phIn = o.phIn; if (o.phOut && n.out) n.phOut = o.phOut; } recs.push(n); });
      recs = recs.concat(keep);
    } else res.records.forEach(s => { if (!pend.has(s.id)) mergeServer(s); });
    prune(); applyServerSettings(res); if (full || res.records.length) { save(); dirty = true; }
  }

  /* ---------- ซิงก์ ---------- */
  function setOnline(v) { online = v; renderCloudUi(); }
  async function syncNow(force) {
    if (!CLOUD || revoked) return;
    if (force !== true && !$('cam').hidden) return;      // ระหว่างสแกนป้าย ไม่รบกวนเครื่อง (กันช้า)
    if (syncing) { kickAgain = true; return; }
    syncing = true;
    try {
      const fl = await Cloud.flush(cl.token, onOpResult, nowStamp);
      if (fl.unauthorized) return handleRevoked();
      if (fl.net) { setOnline(false); return; }
      if (fl.sent) dirty = true;
      const since = needFull ? null : Cloud.getSince(); needFull = false;
      const res = await Cloud.pull(cl.token, since);
      const wasAdm = !!cl.admin; cl.admin = !!res.admin;
      applyPull(res, !since);
      Cloud.setSince(new Date(Date.parse(res.srv) - 10000).toISOString());
      if (wasAdm !== cl.admin) { Cloud.setSince(null); kickAgain = true; }
      online = true;
      if (!cl.staffName) { promptStaffOnce(); }
    } catch (e) {
      if (e.code === '28000') handleRevoked(); else if (e.net) online = false; else { online = false; console.warn('sync', e); }
    } finally {
      syncing = false;
      if (dirty) { dirty = false; renderAll(); if ($('tab-set').classList.contains('active')) renderCloudCard(); } else renderCloudUi();
      if (kickAgain) { kickAgain = false; setTimeout(syncNow, 50); }
    }
  }
  function onOpResult(op, r, err) {
    const id = op.args && op.args.p_id, loc = recs.find(x => x.id === id);
    if (err) {
      needFull = true; Cloud.setSince(null);
      if (err.code === '42501') toast('เครื่องนี้ไม่มีสิทธิ์ทำรายการนั้น — ยกเลิกการเปลี่ยนแปลงในเครื่อง', true);
      else toast('ส่งข้อมูลขึ้นระบบไม่สำเร็จ: ' + errMsg(err), true);
      return;
    }
    if (!r) return;
    if (r.ok && r.rec) mergeServer(r.rec);
    else if (r.err === 'dup') {
      recs = recs.filter(x => x.id !== id); if (r.rec) mergeServer(r.rec);
      toast('ทะเบียน ' + (loc ? loc.plate : '') + ' จอดอยู่ในระบบแล้ว (มีเครื่องอื่นบันทึกเข้าไว้ก่อน) — ตัดรายการซ้ำของเครื่องนี้ออก', true);
    } else if (r.err === 'already_exited') {
      if (r.rec) mergeServer(r.rec);
      toast('รถคันนี้ถูกบันทึกออกไปแล้วโดยเครื่องอื่น' + (r.rec && r.rec.outStaff ? ' (' + r.rec.outStaff + ')' : '') + ' — ใช้ข้อมูลของเครื่องแรก ไม่ออกสลิปซ้ำ', true);
    } else if (r.err === 'not_found' || r.err === 'deleted') { needFull = true; Cloud.setSince(null); toast('ไม่พบรายการนี้ในระบบ (อาจถูกผู้ดูแลลบ)', true); }
    save();
  }
  function handleRevoked() {
    revoked = true;
    openSheet('<h3 class="sec">เครื่องนี้ถูกยกเลิกสิทธิ์หรือหมดอายุแล้ว</h3><div class="muted">ผู้ดูแลตู้อาจถอนเครื่องนี้ หรือเครื่องชั่วคราวหมดเวลา — ขอ QR ใหม่จากผู้ดูแลตู้เพื่อใช้งานต่อ</div>' +
      (Cloud.qlen() ? '<div class="warn">มีรายการที่ยังส่งไม่ขึ้นระบบ ' + Cloud.qlen() + ' รายการ (จะหายถ้าตัดการเชื่อมต่อ)</div>' : '') +
      '<button id="rvOk" class="btn red big wide">ตัดการเชื่อมต่อเครื่องนี้</button>');
    sq('#rvOk').addEventListener('click', () => { disconnect(true); });
  }
  function disconnect(force) {
    if (!force && Cloud.qlen() && !confirm('ยังมี ' + Cloud.qlen() + ' รายการที่ส่งไม่ขึ้นระบบ — ตัดการเชื่อมต่อแล้วจะหาย ต้องการต่อไหม?')) return;
    Cloud.clear(); ['pl.crecs', 'pl.cset', K.slipc].forEach(k => localStorage.removeItem(k)); localStorage.setItem(K.mode, 'local'); location.reload();
  }
  async function adminCall(fn, args) {
    try {
      const res = await Cloud.rpc(fn, Object.assign({ p_token: cl.token }, args));
      if (res && res.ok && res.rec) { mergeServer(res.rec); save(); renderAll(); }
      return res;
    } catch (e) {
      if (e.code === '28000') handleRevoked();
      else if (e.net) toast('ไม่มีอินเทอร์เน็ต — ทำรายการผู้ดูแลตู้ตอนออฟไลน์ไม่ได้', true);
      else if (e.code === '42501') { toast('โหมดผู้ดูแลตู้หมดเวลาแล้ว — ใส่ PIN ใหม่', true); cl.admin = false; Cloud.setSince(null); syncNow(); }
      else toast('ผิดพลาด: ' + errMsg(e), true);
      return null;
    }
  }

  /* ---------- บันทึกออก (โหมดหลายเครื่อง): ยืนยันกับเซิร์ฟเวอร์ก่อนออกสลิป — คนแรกชนะ ---------- */
  async function cloudExit(r, t, extra) {
    const slip = nextSlip(t);
    const base = { p_id: r.id, p_tout: t, p_manual: !!($('chkManual').checked && adminOn()), p_staff: staffName(), p_slip_no: slip };
    if (extra) Object.assign(base, extra);
    const ph = takePend(); $('btnOut').disabled = true;
    let res = null, offline = false;
    try {
      const fl = await Cloud.flush(cl.token, onOpResult, nowStamp);
      if (fl.unauthorized) { handleRevoked(); return false; }
      if (fl.net) offline = true;
      else res = await Cloud.rpc('rec_exit', Object.assign({ p_token: cl.token, p_client_now: nowStamp() }, base));
    } catch (e) {
      if (e.code === '28000') { handleRevoked(); return false; }
      if (e.net) offline = true; else { $('btnOut').disabled = false; pend = ph; toast('บันทึกออกไม่สำเร็จ: ' + errMsg(e), true); return false; }
    }
    $('btnOut').disabled = false;
    let rec = recs.find(x => x.id === r.id) || r;
    if (offline) {                                   // เน็ตหลุด: ทำในเครื่องก่อน เข้าคิวส่งภายหลัง
      const sec = C.diffSec(rec.in, t), f = C.calcFee(sec, +set.rate, +set.free, !!set.ded);
      Object.assign(rec, { out: t, sec, hrs: f.hours, rate: +set.rate, free: +set.free, ded: set.ded ? 1 : 0, fee: f.fee, slip, outStaff: staffName(), outDev: cl.devId });
      if (!recs.includes(rec)) recs.push(rec);
      Cloud.enqueue({ fn: 'rec_exit', now: true, args: base }); save();
      toast('ออฟไลน์ — บันทึกออกในเครื่องแล้ว จะส่งขึ้นระบบเมื่อมีเน็ต', true);
    } else if (res && res.ok) { mergeServer(res.rec); rec = recs.find(x => x.id === r.id); save(); }
    else if (res && res.err === 'already_exited') {
      if (res.rec) mergeServer(res.rec); save(); renderAll();
      const x = res.rec || {};
      openSheet('<h3 class="sec">⚠ รถคันนี้ถูกบันทึกออกไปแล้ว</h3><div class="muted">' + esc(x.plate || r.plate) + ' ออกเมื่อ ' + esc(x.out || '') + (x.outStaff ? ' โดย ' + esc(x.outStaff) : '') + '<br>ค่าจอด ' + C.fmtMoney(x.fee || 0) + ' บาท<br>ระบบไม่ออกสลิปซ้ำ — ถ้าต้องออกใหม่ ให้ผู้ดูแลตู้ "ยกเลิกการออก" ก่อน</div><button id="shOk" class="btn blue big wide">รับทราบ</button>');
      sq('#shOk').addEventListener('click', closeSheet); $('plate').value = ''; clearOcrInfo(); refreshMain(); return false;
    } else { toast('บันทึกออกไม่ได้ (' + ((res && res.err) || 'ไม่ทราบสาเหตุ') + ')', true); pend = ph; return false; }
    showSlip(rec); $('plate').value = ''; clearOcrInfo(); renderAll(); attachPhoto(rec, 'out', ph);
    return true;
  }
  $('btnManualOut').addEventListener('click', () => {
    const plate = cleanPlate($('plate').value); if (!plate) return;
    openSheet('<h3 class="sec">บันทึกออกด้วยมือ — ' + esc(plate) + '</h3><div class="muted small">ไม่พบรถคันนี้ในรายการจอดอยู่ (เช่น ขาเข้าเน็ตหลุด / ลืมบันทึก) ใส่เวลาเข้าเท่าที่ทราบ ระบบจะติดป้ายให้ผู้ดูแลตรวจทีหลัง</div>' +
      '<label class="lbl">เวลาเข้า (ประมาณการ)</label><input id="mxIn" type="datetime-local" step="1">' +
      '<div class="actions"><button id="mxOk" class="btn green big">คิดเงิน + ออกสลิป</button><button id="mxNo" class="btn gray big">ยกเลิก</button></div>');
    sq('#mxIn').value = C.toLocalInput(C.fmtStamp(new Date(Date.now() - 3600000)));
    sq('#mxNo').addEventListener('click', closeSheet);
    sq('#mxOk').addEventListener('click', async () => {
      const tin = C.fromLocalInput(sq('#mxIn').value), t = curTime();
      if (!tin || !C.validStamp(tin)) return toast('เวลาเข้าไม่ถูกต้อง', true);
      if (C.diffSec(tin, t) < 0) return toast('เวลาเข้าต้องไม่เกินเวลาปัจจุบัน', true);
      closeSheet();
      const rec = { id: newId(), plate, in: tin, out: '', flag: 'manual', inStaff: staffName() };
      recs.push(rec);
      const ok = await cloudExit(rec, t, { p_plate: plate, p_tin: tin });
      if (!ok && !Cloud.pendingIds().has(rec.id)) { recs = recs.filter(x => x.id !== rec.id); save(); renderAll(); }
    });
  });

  /* ---------- UI สถานะ / บทบาท ---------- */
  function renderCloudUi() {
    ['in', 'out', 'both', 'admin', 'local'].forEach(x => document.body.classList.toggle('r-' + x, role() === x));
    document.body.classList.toggle('cloud', CLOUD);
    const cb = $('cbar'), ob = $('offBar');
    $('chkManual').closest('label').hidden = !canFull();
    if (!canFull() && $('chkManual').checked) { $('chkManual').checked = false; $('tManual').hidden = true; }
    $('recentWrap').hidden = role() === 'in';
    $('btnScan').hidden = !canEnter();               // เครื่องขาออกไม่ต้องสแกน: เลือกทะเบียนจากรายการที่จอดอยู่
    document.querySelector('.bar [data-tab=sum]').hidden = role() === 'in';
    if (!CLOUD) {
      cb.hidden = true; ob.hidden = true;
      const lk = localLocked(); ['sRate', 'sFree', 'sDed', 'sProj', 'sAppr', 'sSlipT', 'sSlipF', 'hProj', 'hAppr', 'dClear', 'dImport'].forEach(id => { const x = $(id); if (x) x.disabled = lk; });
      return;
    }
    cb.hidden = false;
    $('cLot').innerHTML = esc(cl.lotName || 'ลานจอดรถ') + '<small>' + esc(roleLabel(role()) + ' • ' + cl.code + (cl.expires ? ' • หมดอายุ ' + C.fmtShort(C.fmtStamp(new Date(cl.expires))) : '')) + '</small>';
    $('cStaff').textContent = '👤 ' + (staffName() || 'ตั้งชื่อ');
    $('cAdm').textContent = adminOn() ? '🔓 ผู้ดูแลตู้' : '🔒 ผู้ดูแลตู้';
    $('cAdm').classList.toggle('on', adminOn());
    const n = Cloud.qlen();
    $('cSync').className = 'sdot ' + (!online ? 'bad' : n ? 'warn' : 'ok');
    ob.hidden = online && !n;
    ob.className = 'offbar' + (online ? ' warn' : '');
    ob.textContent = !online ? '⚠ ไม่มีอินเทอร์เน็ต — รายการที่ทำตอนนี้ค้างในเครื่อง ' + n + ' รายการ จะส่งขึ้นระบบอัตโนมัติเมื่อมีเน็ต' : 'กำลังส่งข้อมูล ' + n + ' รายการขึ้นระบบ…';
    const ro = !adminOn(), dis = ['sRate', 'sFree', 'sDed', 'sProj', 'sAppr', 'sSlipT', 'sSlipF', 'hProj', 'hAppr'];
    dis.forEach(id => { $(id).disabled = ro; });
    $('cardData').hidden = role() === 'in'; $('dImport').hidden = $('rowSnap').hidden = $('dClear').hidden = true;
    $('hPrep').value = $('sPrep').value = set.prep = staffName();
    $('hProj').value = $('sProj').value = set.proj || ''; $('hAppr').value = $('sAppr').value = set.appr || '';
  }
  function renderStaffSplit(prefix) {
    const box = $('sStaff');
    if (!CLOUD || !canExit()) { box.hidden = true; return; }
    const m = {};
    recs.forEach(r => { if (r.out && r.out.indexOf(prefix) === 0) { const k = r.outStaff || '(ไม่ระบุ)'; (m[k] = m[k] || { n: 0, t: 0 }); m[k].n++; m[k].t += Number(r.fee) || 0; } });
    const ks = Object.keys(m).sort();
    box.hidden = !ks.length;
    box.innerHTML = '<h3 class="sec">เงินแยกตามพนักงานที่รับเงิน</h3>' + ks.map(k => '<div class="srow"><span>' + esc(k) + '</span><span>' + m[k].n + ' คัน</span><b>' + C.fmtMoney(m[k].t) + ' บาท</b></div>').join('');
  }

  /* ---------- พนักงาน (ชื่อที่ขึ้นบนสลิป/ประวัติ) ---------- */
  let staffAsked = false, lastSig = '', dirty = false;
  function promptStaffOnce() { if (staffAsked) return; staffAsked = true; if ((cl.staff || []).length) pickStaff(true); else { cl.staffName = cl.devName; saveCl(); } }
  function pickStaff(first) {
    const list = cl.staff || [];
    let h = '<h3 class="sec">ใครกำลังใช้เครื่องนี้?</h3><div class="muted small">ชื่อนี้จะขึ้นบนสลิปและบันทึกในประวัติทุกรายการ — เปลี่ยนได้เมื่อมีคนมาเปลี่ยนเวร</div>';
    if (list.length) h += '<div class="stafflist">' + list.map((n, i) => '<button class="btn ' + (n === cl.staffName ? 'blue' : 'ghost') + '" data-n="' + i + '">' + esc(n) + '</button>').join('') + '</div>';
    else h += '<label class="lbl">ชื่อพนักงาน</label><input id="stN" type="text" autocomplete="off" value="' + esc(cl.staffName || '') + '"><button id="stOk" class="btn blue big wide">ตกลง</button>';
    if (!first) h += '<button id="stX" class="btn gray wide">ปิด</button>';
    openSheet(h);
    sq('#stX') && sq('#stX').addEventListener('click', closeSheet);
    $('sheetBody').querySelectorAll('[data-n]').forEach(b => b.addEventListener('click', () => { cl.staffName = list[+b.dataset.n]; saveCl(); closeSheet(); renderAll(); }));
    sq('#stOk') && sq('#stOk').addEventListener('click', () => { const v = cleanPlate(sq('#stN').value).slice(0, 40); if (!v) return; cl.staffName = v; saveCl(); closeSheet(); renderAll(); });
  }
  $('cStaff').addEventListener('click', () => pickStaff(false));

  /* ---------- โหมดผู้ดูแลตู้ (PIN) ---------- */
  $('cAdm').addEventListener('click', () => { if (adminOn()) lockAdmin(); else askPin(); });
  /* ---------- PIN ผู้ดูแลตู้ ของโหมดเครื่องเดียว (เก็บแฮชในเครื่อง) ---------- */
  async function hashPin(pin, salt) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin)); return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join(''); }
  function lockLocal() { if (CLOUD || !lAdm) return; lAdm = false; renderAll(); renderCloudCard(); toast('ล็อกโหมดผู้ดูแลตู้แล้ว'); }
  function localPinSheet(mode, after) {
    const setting = mode === 'set';
    openSheet('<h3 class="sec">' + (setting ? '🔐 ตั้ง PIN ผู้ดูแลตู้' : '🔐 โหมดผู้ดูแลตู้') + '</h3><div class="muted small">' + (setting ? 'PIN ตัวเลข 4-8 หลัก ใช้ปลดล็อกการแก้วันเวลา / ลบ / ตั้งอัตรา / สร้าง QR' : 'ใส่ PIN เพื่อแก้เวลา / ลบ / ตั้งอัตรา / สร้าง QR โหมดนี้ล็อกเองเมื่อไม่ได้ใช้ 5 นาที') + '</div>' +
      '<input id="lpA" class="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="PIN 4-8 หลัก">' + (setting ? '<input id="lpB" class="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="PIN อีกครั้ง">' : '') +
      '<div id="lpE" class="warn" hidden></div><div class="actions"><button id="lpOk" class="btn green big">' + (setting ? 'บันทึก PIN' : 'ปลดล็อก') + '</button><button id="lpNo" class="btn gray big">ยกเลิก</button></div>' +
      (setting ? '' : '<button id="lpForgot" class="btn link">ลืม PIN?</button>'));
    const e = m => { sq('#lpE').hidden = false; sq('#lpE').textContent = m; }, A = sq('#lpA'); setTimeout(() => A.focus(), 50);
    sq('#lpNo').addEventListener('click', closeSheet);
    const fg = sq('#lpForgot'); if (fg) fg.addEventListener('click', () => { if (!confirm('ลืม PIN: ต้องล้างรายการและข้อมูลทั้งหมดของเครื่องนี้ก่อนจึงจะตั้ง PIN ใหม่ได้ ต้องการต่อไหม?')) return; if (prompt('พิมพ์คำว่า ล้าง เพื่อยืนยัน') !== 'ล้าง') return; recs.forEach(delPhotos); recs = []; save(); localStorage.removeItem(LPK); lAdm = false; closeSheet(); toast('ล้างข้อมูลและ PIN แล้ว'); renderAll(); renderCloudCard(); });
    const go = async () => {
      const a = A.value; if (!/^[0-9]{4,8}$/.test(a)) return e('PIN เป็นตัวเลข 4-8 หลัก');
      if (setting) {
        if (a !== sq('#lpB').value) return e('PIN ทั้งสองช่องไม่ตรงกัน');
        const salt = uuid().slice(0, 12); localStorage.setItem(LPK, JSON.stringify({ s: salt, h: await hashPin(a, salt) }));
        lAdm = true; lAct = Date.now(); closeSheet(); toast('ตั้ง PIN แล้ว — อยู่ในโหมดผู้ดูแลตู้'); renderAll(); renderCloudCard(); if (after) after(); return;
      }
      let f = {}; try { f = JSON.parse(localStorage.getItem('pl.lfail') || '{}'); } catch (x) { f = {}; }
      if (f.until && f.until > Date.now()) return e('ใส่ผิดหลายครั้ง — ล็อกไว้ชั่วคราว (ประมาณ ' + Math.ceil((f.until - Date.now()) / 60000) + ' นาที)');
      const lp = lpin(); if (!lp) { closeSheet(); return; }
      if (await hashPin(a, lp.s) === lp.h) { localStorage.removeItem('pl.lfail'); lAdm = true; lAct = Date.now(); closeSheet(); toast('เข้าโหมดผู้ดูแลตู้แล้ว'); renderAll(); renderCloudCard(); if (after) after(); return; }
      f.n = (f.n || 0) + 1; if (f.n >= 5) { f = { n: 0, until: Date.now() + 600000 }; } localStorage.setItem('pl.lfail', JSON.stringify(f)); A.value = '';
      e(f.until ? 'ใส่ผิด 5 ครั้ง — ล็อก 10 นาที' : 'PIN ไม่ถูกต้อง (เหลืออีก ' + (5 - f.n) + ' ครั้ง)');
    };
    sq('#lpOk').addEventListener('click', go); A.addEventListener('keydown', ev => { if (ev.key === 'Enter') go(); });
  }
  document.addEventListener('pointerdown', () => { if (!CLOUD && lAdm) lAct = Date.now(); }, true);
  setInterval(() => { if (!CLOUD && lAdm && Date.now() - lAct > 300000) lockLocal(); }, 15000);
  function askPin() {
    openSheet('<h3 class="sec">🔐 โหมดผู้ดูแลตู้</h3><div class="muted small">ใส่ PIN ของผู้ดูแลตู้ (ผู้รับผิดชอบเรื่องเงิน) เพื่อแก้ไขเวลา / สร้าง QR เครื่องใหม่ / ตั้งอัตรา โหมดนี้ล็อกเองเมื่อไม่ได้ใช้ 5 นาที</div>' +
      '<input id="pinIn" class="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="PIN 4-8 หลัก"><div id="pinErr" class="warn" hidden></div>' +
      '<div class="actions"><button id="pinOk" class="btn green big">ปลดล็อก</button><button id="pinNo" class="btn gray big">ยกเลิก</button></div>' +
      '<button id="pinForgot" class="btn link">ลืม PIN? ใช้รหัสกู้คืน</button>');
    const inp = sq('#pinIn'); setTimeout(() => inp.focus(), 50);
    const go = async () => {
      const pin = inp.value; if (!/^[0-9]{4,8}$/.test(pin)) { sq('#pinErr').hidden = false; sq('#pinErr').textContent = 'PIN เป็นตัวเลข 4-8 หลัก'; return; }
      sq('#pinOk').disabled = true;
      let res; try { res = await Cloud.rpc('admin_unlock', { p_token: cl.token, p_pin: pin }); } catch (e) { sq('#pinOk').disabled = false; if (e.code === '28000') return handleRevoked(); sq('#pinErr').hidden = false; sq('#pinErr').textContent = e.net ? 'ไม่มีอินเทอร์เน็ต' : errMsg(e); return; }
      if (res.ok) { cl.admin = true; lastAct = Date.now(); lastTouch = Date.now(); Cloud.setSince(null); closeSheet(); toast('เข้าโหมดผู้ดูแลตู้แล้ว'); renderAll(); syncNow(); return; }
      sq('#pinOk').disabled = false; inp.value = ''; sq('#pinErr').hidden = false;
      sq('#pinErr').textContent = res.err === 'locked' ? 'ใส่ผิดหลายครั้ง — ล็อกไว้ชั่วคราว (ประมาณ 10 นาที)' : 'PIN ไม่ถูกต้อง (เหลืออีก ' + res.left + ' ครั้ง)';
    };
    sq('#pinOk').addEventListener('click', go); inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    sq('#pinNo').addEventListener('click', closeSheet); sq('#pinForgot').addEventListener('click', resetPinSheet);
  }
  async function lockAdmin() {
    if (!adminOn()) return;
    cl.admin = false; renderAll(); try { await Cloud.rpc('admin_lock', { p_token: cl.token }); } catch (e) { /* หมดเวลาฝั่งเซิร์ฟเวอร์เองอยู่แล้ว */ }
    Cloud.setSince(null); prune(); save(); renderAll(); syncNow(); toast('ออกจากโหมดผู้ดูแลตู้แล้ว');
  }
  function resetPinSheet() {
    openSheet('<h3 class="sec">ตั้ง PIN ใหม่ด้วยรหัสกู้คืน</h3><div class="muted small">รหัสกู้คืน 16 ตัวที่แสดงตอนสร้างลานจอดรถ</div>' +
      '<label class="lbl">รหัสกู้คืน</label><input id="rcIn" type="text" autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX">' +
      '<label class="lbl">PIN ใหม่ (ตัวเลข 4-8 หลัก)</label><input id="rcP1" class="pin" type="password" inputmode="numeric" maxlength="8"><label class="lbl">PIN ใหม่ อีกครั้ง</label><input id="rcP2" class="pin" type="password" inputmode="numeric" maxlength="8"><div id="rcErr" class="warn" hidden></div>' +
      '<div class="actions"><button id="rcOk" class="btn green big">ตั้ง PIN ใหม่</button><button id="rcNo" class="btn gray big">ยกเลิก</button></div>');
    sq('#rcNo').addEventListener('click', closeSheet);
    sq('#rcOk').addEventListener('click', async () => {
      const e = m => { sq('#rcErr').hidden = false; sq('#rcErr').textContent = m; };
      const p1 = sq('#rcP1').value; if (!/^[0-9]{4,8}$/.test(p1)) return e('PIN ต้องเป็นตัวเลข 4-8 หลัก'); if (p1 !== sq('#rcP2').value) return e('PIN ทั้งสองช่องไม่ตรงกัน');
      try { const r = await Cloud.rpc('reset_pin', { p_recovery: sq('#rcIn').value, p_new_pin: p1 }); if (!r.ok) return e('รหัสกู้คืนไม่ถูกต้อง'); closeSheet(); toast('ตั้ง PIN ใหม่แล้ว — ใส่ PIN ใหม่เพื่อเข้าโหมดผู้ดูแล'); }
      catch (x) { e(x.net ? 'ไม่มีอินเทอร์เน็ต' : errMsg(x)); }
    });
  }
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { lastAct = Date.now(); }, { passive: true, capture: true }));

  /* ---------- QR: สร้างเพื่อจับคู่เครื่อง / สแกน ---------- */
  function drawQR(canvas, text) {
    const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(), mg = 4, cell = Math.max(4, Math.floor(300 / (n + 2 * mg))), W = cell * (n + 2 * mg);
    canvas.width = canvas.height = W; const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, W); g.fillStyle = '#000';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + mg) * cell, (y + mg) * cell, cell, cell);
  }
  const joinUrl = code => location.origin + location.pathname + '#join=' + code;
  const parseJoin = t => { const m = String(t || '').match(/join=([0-9a-fA-F]{32})/) || String(t || '').trim().match(/^([0-9a-fA-F]{32})$/); return m ? m[1].toLowerCase() : null; };
  function qrCreateSheet(kind) {
    const title = { in: 'เครื่องขาเข้า (รปภ.)', out: 'เครื่องขาออก (ตู้เก็บเงิน)', temp: 'เครื่องขาออกชั่วคราว (คนมาแทน)' }[kind];
    const nm = { in: 'ขาเข้า', out: 'ตู้เก็บเงิน 2', temp: 'คนแทน (ชั่วคราว)' }[kind];
    openSheet('<h3 class="sec">สร้าง QR — ' + title + '</h3><div class="muted small">QR ใช้ได้ครั้งเดียว หมดอายุใน 5 นาที' + (kind === 'in' ? ' • เครื่องขาเข้าใช้ได้จนกว่าผู้ดูแลจะถอนสิทธิ์' : kind === 'temp' ? ' • เครื่องนี้หมดสิทธิ์เองเมื่อครบเวลา (ต่ออายุได้)' : ' • เครื่องขาออกถาวรจนกว่าจะถอนสิทธิ์') + '</div>' +
      '<label class="lbl">ชื่อเครื่อง (เห็นในรายการเครื่องและประวัติ)</label><input id="qnName" type="text" maxlength="40" value="' + esc(nm) + '">' +
      (kind === 'temp' ? '<label class="lbl">ใช้งานได้นาน</label><select id="qnHrs"><option value="2">2 ชั่วโมง</option><option value="4">4 ชั่วโมง</option><option value="8">8 ชั่วโมง</option></select>' : '') +
      '<div class="actions"><button id="qnOk" class="btn green big">สร้าง QR</button><button id="qnNo" class="btn gray big">ปิด</button></div>');
    sq('#qnNo').addEventListener('click', closeSheet);
    sq('#qnOk').addEventListener('click', async () => {
      const name = cleanPlate(sq('#qnName').value) || nm, hrs = kind === 'temp' ? +sq('#qnHrs').value : null;
      sq('#qnOk').disabled = true;
      const res = await adminCall('create_pairing', { p_role: kind === 'in' ? 'in' : 'out', p_name: name, p_temp_hours: hrs });
      if (!res || !res.ok) { sq('#qnOk') && (sq('#qnOk').disabled = false); return; }
      lastAct = Date.now();
      const url = joinUrl(res.code), exp = Date.now() + 5 * 60000 - 3000;
      openSheet('<h3 class="sec">QR — ' + esc(name) + '</h3><div class="center"><canvas id="qrCv" class="qrcv"></canvas></div>' +
        '<div id="qrLeft" class="qrleft"></div><div class="muted small">ให้อีกเครื่องเปิดแอปนี้ แล้วกด <b>ตั้งค่า → เข้าร่วมลานด้วย QR</b> (หรือหน้าแรกที่ขึ้นให้เลือกตอนเปิดแอปครั้งแรก) แล้วสแกน QR นี้ • ใช้ได้ครั้งเดียว</div>' +
        '<div class="actions"><button id="qrShare" class="btn blue">📤 ส่งลิงก์</button><button id="qrDone" class="btn gray">ปิด</button></div>');
      drawQR(sq('#qrCv'), url);
      const left = () => { const s = Math.max(0, Math.round((exp - Date.now()) / 1000)); sq('#qrLeft') && (sq('#qrLeft').textContent = s ? 'หมดอายุใน ' + Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) : 'QR หมดอายุแล้ว — สร้างใหม่'); if (!s) clearInterval(qrTimer); };
      left(); clearInterval(qrTimer); qrTimer = setInterval(left, 1000);
      sq('#qrDone').addEventListener('click', closeSheet);
      sq('#qrShare').addEventListener('click', async () => { try { if (navigator.share) await navigator.share({ title: 'เข้าร่วมลานจอดรถ', url }); else { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์แล้ว'); } } catch (e) { /* ยกเลิก */ } });
    });
  }
  function scanSheet() {
    openSheet('<h3 class="sec">เข้าร่วมลานจอดรถด้วย QR</h3><div class="muted small">เล็งกล้องไปที่ QR ที่ผู้ดูแลตู้สร้างให้ (ต้องมีอินเทอร์เน็ต)</div>' +
      '<div class="scanbox"><video id="scV" playsinline muted autoplay></video></div><div id="scMsg" class="muted small">กำลังเปิดกล้อง…</div>' +
      '<label class="lbl">หรือวางลิงก์/รหัสที่ได้รับ</label><div class="row"><input id="scTxt" type="text" autocomplete="off"><button id="scGo" class="btn blue">เข้าร่วม</button></div>' +
      '<button id="scNo" class="btn gray wide">ยกเลิก</button>');
    sq('#scNo').addEventListener('click', closeSheet);
    const go = txt => { const c = parseJoin(txt); if (!c) { sq('#scMsg') && (sq('#scMsg').textContent = 'ไม่ใช่ QR/รหัสของแอปนี้'); return false; } stopScan(); redeem(c); return true; };
    sq('#scGo').addEventListener('click', () => go(sq('#scTxt').value));
    (async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { sq('#scMsg').textContent = 'เปิดกล้องไม่ได้ — วางลิงก์ในช่องด้านล่างแทน'; return; }
      try {
        scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        const v = sq('#scV'); if (!v) { stopScan(); return; } v.srcObject = scanStream; await v.play().catch(() => {}); scanOn = true; sq('#scMsg').textContent = 'เล็ง QR ให้อยู่ในภาพ';
        const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true });
        while (scanOn) {
          if (v.videoWidth) {
            const sc = Math.min(1, 640 / v.videoWidth); cv.width = Math.round(v.videoWidth * sc); cv.height = Math.round(v.videoHeight * sc);
            g.drawImage(v, 0, 0, cv.width, cv.height); const d = g.getImageData(0, 0, cv.width, cv.height), code = jsQR(d.data, d.width, d.height);
            if (code && code.data && go(code.data)) return;
          }
          await sleep(180);
        }
      } catch (e) { sq('#scMsg') && (sq('#scMsg').textContent = 'เปิดกล้องไม่ได้ (' + (e.name || e.message) + ') — วางลิงก์ในช่องด้านล่างแทน'); }
    })();
  }
  async function redeem(code) {
    openSheet('<h3 class="sec">กำลังเชื่อมต่อ…</h3>');
    try {
      const r = await Cloud.rpc('redeem_pairing', { p_code: code });
      if (!r.ok) { openSheet('<h3 class="sec">เชื่อมต่อไม่สำเร็จ</h3><div class="muted">QR นี้ถูกใช้ไปแล้วหรือหมดอายุ (ใช้ได้ครั้งเดียว ภายใน 5 นาที) — ขอให้ผู้ดูแลตู้สร้าง QR ใหม่</div><button id="shOk" class="btn blue big wide">ตกลง</button>'); sq('#shOk').addEventListener('click', closeSheet); return; }
      Cloud.setCfg({ token: r.token, devId: r.device_id, code: r.code, role: r.role, devName: r.name, lotId: r.lot_id, lotName: r.lot_name, expires: r.expires_at || null, staff: [], staffName: '' });
      Cloud.setSince(null); localStorage.setItem(K.mode, 'cloud'); location.reload();
    } catch (e) { openSheet('<h3 class="sec">เชื่อมต่อไม่สำเร็จ</h3><div class="muted">' + esc(e.net ? 'ไม่มีอินเทอร์เน็ต' : errMsg(e)) + '</div><button id="shOk" class="btn blue big wide">ตกลง</button>'); sq('#shOk').addEventListener('click', closeSheet); }
  }

  /* ---------- สร้างลานจอดรถใหม่ ---------- */
  function localRecs() { try { const a = JSON.parse(localStorage.getItem('pl.recs') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function createLotSheet() {
    openSheet('<h3 class="sec">สร้างลานจอดรถออนไลน์</h3><div class="muted small">เครื่องนี้จะเป็น <b>เครื่องหลัก (บันทึกเข้า+ออกได้)</b> ของลาน และตั้ง PIN ผู้ดูแลตู้ (ใช้แก้เวลา/สร้าง QR จับคู่เครื่องอื่น) ต้องมีอินเทอร์เน็ต รายการที่จดไว้ในเครื่องนี้นำเข้าได้</div>' +
      '<label class="lbl">ชื่อลานจอดรถ</label><input id="clName" type="text" maxlength="60" placeholder="เช่น ลาน 2 ชั้นล่าง">' +
      '<label class="lbl">ชื่อเครื่องนี้</label><input id="clDev" type="text" maxlength="40" value="ตู้เก็บเงิน">' +
      '<label class="lbl">PIN ผู้ดูแลตู้ (ตัวเลข 4-8 หลัก)</label><input id="clP1" class="pin" type="password" inputmode="numeric" maxlength="8">' +
      '<label class="lbl">PIN อีกครั้ง</label><input id="clP2" class="pin" type="password" inputmode="numeric" maxlength="8"><div id="clErr" class="warn" hidden></div>' +
      '<div class="actions"><button id="clOk" class="btn green big">สร้างลาน</button><button id="clNo" class="btn gray big">ยกเลิก</button></div>');
    sq('#clNo').addEventListener('click', () => { closeSheet(); if (!CLOUD && localStorage.getItem(K.mode) !== 'local' && !recs.length) firstRunSheet(); });
    sq('#clOk').addEventListener('click', async () => {
      const e = m => { sq('#clErr').hidden = false; sq('#clErr').textContent = m; };
      const name = cleanPlate(sq('#clName').value), dev = cleanPlate(sq('#clDev').value) || 'ตู้เก็บเงิน', p1 = sq('#clP1').value;
      if (!name) return e('ใส่ชื่อลานจอดรถ'); if (!/^[0-9]{4,8}$/.test(p1)) return e('PIN ต้องเป็นตัวเลข 4-8 หลัก'); if (p1 !== sq('#clP2').value) return e('PIN ทั้งสองช่องไม่ตรงกัน');
      sq('#clOk').disabled = true;
      let r; try { r = await Cloud.rpc('create_lot', { p_name: name, p_pin: p1, p_device_name: dev }); } catch (x) { sq('#clOk').disabled = false; return e(x.net ? 'ไม่มีอินเทอร์เน็ต' : errMsg(x)); }
      const cfgNew = { token: r.token, devId: r.device_id, code: r.code, role: 'both', devName: dev, lotId: r.lot_id, lotName: r.lot_name, expires: null, staff: [], staffName: '' };
      Cloud.setCfg(cfgNew); Cloud.setSince(null); localStorage.setItem(K.mode, 'cloud');
      try { await Cloud.rpc('admin_unlock', { p_token: r.token, p_pin: p1 }); await Cloud.rpc('set_settings', { p_token: r.token, p_settings: { proj: name } }); } catch (x) { /* ตั้งค่าเริ่มต้นไม่ได้ก็ไม่เป็นไร ทำทีหลังได้ */ }
      recoverySheet(r.recovery, r.token);
    });
  }
  function recoverySheet(code, token) {
    const pretty = code.replace(/(.{4})/g, '$1-').replace(/-$/, '');
    openSheet('<h3 class="sec">✅ สร้างลานจอดรถแล้ว</h3><div class="warn">รหัสกู้คืน — แสดงครั้งเดียวเท่านั้น!<br>ใช้ตั้ง PIN ใหม่เมื่อผู้ดูแลตู้ลืม PIN หรือเปลี่ยนคน จดไว้หรือแคปหน้าจอเก็บไว้ในที่ปลอดภัย (ไม่ต้องบอกใคร)</div>' +
      '<div class="recov" id="rcCode">' + esc(pretty) + '</div><div class="actions"><button id="rcCopy" class="btn violet">📋 คัดลอก</button></div>' +
      '<label class="chk" style="margin-top:12px"><input id="rcSure" type="checkbox"> ฉันจดรหัสกู้คืนเก็บไว้แล้ว</label>' +
      '<button id="rcNext" class="btn green big wide" disabled>ต่อไป</button>');
    sq('#rcSure').addEventListener('change', () => { sq('#rcNext').disabled = !sq('#rcSure').checked; });
    sq('#rcCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(pretty); toast('คัดลอกแล้ว'); } catch (e) { toast('คัดลอกไม่ได้ — จดด้วยมือหรือแคปหน้าจอ', true); } });
    sq('#rcNext').addEventListener('click', () => {
      const lr = localRecs();
      if (!lr.length) return location.reload();
      openSheet('<h3 class="sec">นำเข้าข้อมูลเดิม?</h3><div class="muted">พบรายการที่เคยจดในเครื่องนี้ ' + lr.length + ' รายการ (โหมดเครื่องเดียว) นำเข้าไปรวมในลานออนไลน์ไหม? (ข้อมูลเดิมในเครื่องไม่หาย)</div>' +
        '<div class="actions"><button id="imOk" class="btn green big">นำเข้า</button><button id="imNo" class="btn gray big">ข้าม</button></div>');
      sq('#imNo').addEventListener('click', () => location.reload());
      sq('#imOk').addEventListener('click', async () => { sq('#imOk').disabled = true; await importLocal(token); location.reload(); });
    });
  }
  async function importLocal(token) {
    const lr = localRecs().filter(r => r.plate && r.in); let add = 0, skip = 0;
    for (let i = 0; i < lr.length; i += 400) {
      try { const r = await Cloud.rpc('rec_import', { p_token: token, p_recs: lr.slice(i, i + 400).map(r => ({ plate: r.plate, in: r.in, out: r.out || '', sec: r.sec, hrs: r.hrs, rate: r.rate, free: r.free, ded: r.ded ? 1 : 0, fee: r.fee, slip: r.slip })) }); add += r.added; skip += r.skipped; }
      catch (e) { toast('นำเข้าไม่สำเร็จ: ' + (e.net ? 'ไม่มีอินเทอร์เน็ต' : errMsg(e)), true); return { add, skip, fail: true }; }
    }
    return { add, skip };
  }

  /* ---------- หน้าเริ่มต้นครั้งแรก ---------- */
  function firstRunSheet() {
    openSheet('<h3 class="sec">🚗 บันทึกรถเข้า-ออก — เริ่มใช้งาน</h3><div class="muted small">เลือกวิธีใช้งานเครื่องนี้ (เปลี่ยนทีหลังได้ในหน้าตั้งค่า)</div>' +
      '<button id="frLocal" class="btn blue big wide">📱 ใช้เครื่องเดียว<br><small>ข้อมูลอยู่ในมือถือเครื่องนี้ ไม่ต้องใช้เน็ต</small></button>' +
      '<button id="frNew" class="btn green big wide">☁️ สร้างลานจอดรถออนไลน์ (หลายเครื่อง)<br><small>ตู้เก็บเงินเครื่องแรก • ตั้ง PIN ผู้ดูแลตู้</small></button>' +
      '<button id="frJoin" class="btn violet big wide">📷 เข้าร่วมลานที่มีอยู่ด้วย QR<br><small>เครื่องรปภ. / เครื่องคนแทน</small></button>');
    sq('#frLocal').addEventListener('click', () => { localStorage.setItem(K.mode, 'local'); closeSheet(); });
    sq('#frNew').addEventListener('click', createLotSheet); sq('#frJoin').addEventListener('click', scanSheet);
  }

  /* ---------- การ์ดโหมดหลายเครื่องในหน้าตั้งค่า ---------- */
  function renderCloudCard() {
    const el = $('cloudCard');
    if (!CLOUD) {
      const lp = lpin(); let h0 = '<h3 class="sec">ผู้ดูแลตู้ / ใช้หลายเครื่อง</h3>';
      if (!lp) h0 += '<div class="muted small">ตั้ง PIN ผู้ดูแลตู้ แล้วการแก้วันเวลา ลบรายการ และตั้งอัตรา ต้องใส่ PIN (ยังไม่ตั้ง = ใครก็แก้ได้)</div><button id="lpSet" class="btn amber wide">🔐 ตั้ง PIN ผู้ดูแลตู้</button>';
      else if (localLocked()) h0 += '<button id="lpUn" class="btn amber wide">🔒 เข้าโหมดผู้ดูแลตู้ (ใส่ PIN)</button>';
      else h0 += '<div class="admbox"><b>🔓 โหมดผู้ดูแลตู้</b> <small class="muted">ล็อกเองเมื่อไม่ได้ใช้ 5 นาที</small><div class="row2"><button id="lpChg" class="btn ghost">เปลี่ยน PIN</button><button id="lpLock" class="btn gray">ออกจากโหมดนี้</button></div></div>';
      h0 += '<div class="muted small" style="margin-top:10px">ถ้ามีหลายจุด (เช่น รปภ. ขาเข้า + ตู้เก็บเงินขาออก) ให้สร้าง QR จับคู่เครื่องอื่น ระบบจะสร้างลานออนไลน์ให้ และเครื่องนี้เป็นเครื่องหลัก (เข้า+ออก) รายการที่จดไว้นำเข้าได้</div>' +
        '<button id="ccNew" class="btn green wide">📱 สร้าง QR จับคู่เครื่องอื่น</button><button id="ccJoin" class="btn violet wide">📷 เข้าร่วมลานด้วย QR (เครื่องนี้เป็นเครื่องลูก)</button>';
      el.innerHTML = h0;
      const on0 = (id, fn) => { const b = $(id); if (b) b.addEventListener('click', fn); };
      on0('lpSet', () => localPinSheet('set')); on0('lpUn', () => localPinSheet('unlock')); on0('lpChg', () => localPinSheet('set')); on0('lpLock', lockLocal);
      on0('ccNew', () => { if (localLocked()) localPinSheet('unlock', createLotSheet); else createLotSheet(); }); on0('ccJoin', scanSheet); return;
    }
    const adm = adminOn(), n = Cloud.qlen();
    let h = '<h3 class="sec">ลานจอดรถออนไลน์</h3><div class="muted small">ลาน: <b>' + esc(cl.lotName) + '</b><br>เครื่องนี้: <b>' + esc(cl.devName) + '</b> (' + esc(cl.code) + ') • สิทธิ์: <b>' + esc(roleLabel(cl.role)) + '</b>' + (cl.expires ? '<br>หมดอายุ: ' + esc(C.fmtShort(C.fmtStamp(new Date(cl.expires)))) : '') +
      '<br>สถานะ: ' + (online ? (n ? 'กำลังส่ง ' + n + ' รายการ' : '🟢 ซิงก์แล้ว') : '🔴 ออฟไลน์ (ค้าง ' + n + ' รายการ)') + '</div>' +
      '<button id="ccStaff" class="btn ghost wide">👤 พนักงานตอนนี้: ' + esc(staffName() || '-') + ' (เปลี่ยน)</button>';
    if (!adm) h += '<button id="ccAdm" class="btn amber wide">🔐 เข้าโหมดผู้ดูแลตู้ (ใส่ PIN)</button>';
    else h += '<div class="admbox"><b>🔓 โหมดผู้ดูแลตู้</b> <small class="muted">ล็อกเองเมื่อไม่ได้ใช้ 5 นาที</small>' +
      '<div class="row2"><button id="aqIn" class="btn blue">QR เครื่องขาเข้า</button><button id="aqOut" class="btn green">QR เครื่องขาออก</button></div>' +
      '<button id="aqTemp" class="btn amber wide">QR คนแทนชั่วคราว (ขาออก)</button>' +
      '<div class="row2"><button id="aDevs" class="btn ghost">เครื่องทั้งหมด</button><button id="aAudit" class="btn ghost">ประวัติการแก้ไข</button></div>' +
      '<div class="row2"><button id="aStaff" class="btn ghost">รายชื่อพนักงาน</button><button id="aPin" class="btn ghost">เปลี่ยน PIN</button></div>' +
      (localRecs().length ? '<button id="aImp" class="btn ghost wide">นำเข้าข้อมูลเดิมในเครื่อง (' + localRecs().length + ')</button>' : '') +
      '<button id="aReset" class="btn red wide">🗑 ล้างรายการทั้งหมดของลาน (รีเซ็ต)</button>' +
      '<button id="aLock" class="btn gray wide">ออกจากโหมดผู้ดูแลตู้</button></div>';
    h += '<button id="ccOff" class="btn red wide">ตัดการเชื่อมต่อเครื่องนี้</button>';
    el.innerHTML = h;
    const on = (id, fn) => { const b = $(id); if (b) b.addEventListener('click', fn); };
    on('ccStaff', () => pickStaff(false)); on('ccAdm', askPin); on('ccOff', () => disconnect(false)); on('aLock', lockAdmin);
    on('aqIn', () => qrCreateSheet('in')); on('aqOut', () => qrCreateSheet('out')); on('aqTemp', () => qrCreateSheet('temp'));
    on('aReset', resetLotSheet); on('aDevs', devicesSheet); on('aAudit', auditSheet); on('aStaff', staffListSheet); on('aPin', changePinSheet);
    on('aImp', async () => { if (!confirm('นำเข้ารายการเดิมในเครื่องนี้เข้าลานออนไลน์? (รายการที่ทะเบียน+เวลาเข้าซ้ำจะข้าม)')) return; const r = await importLocal(cl.token); if (!r.fail) { toast('นำเข้า ' + r.add + ' รายการ (ข้ามที่ซ้ำ ' + r.skip + ')'); Cloud.setSince(null); syncNow(); } });
  }
  async function devicesSheet() {
    const res = await adminCall('list_devices', {}); if (!res) return;
    const list = Array.isArray(res) ? res : [];
    openSheet('<h3 class="sec">เครื่องทั้งหมดในลานนี้</h3>' + (list.map(d => {
      const exp = d.expires_at ? Date.parse(d.expires_at) : 0, dead = d.revoked_at || (exp && exp < Date.now());
      return '<div class="item' + (dead ? ' dead' : '') + '"><div><div class="pl" style="font-size:16px">' + esc(d.name) + ' <small>(' + esc(d.code) + ' • ' + esc(roleLabel(d.role)) + (d.me ? ' • เครื่องนี้' : '') + ')</small></div><div class="sub">' +
        (d.revoked_at ? 'ถูกถอนสิทธิ์แล้ว' : exp ? (exp < Date.now() ? 'หมดอายุแล้ว ' : 'หมดอายุ ') + esc(C.fmtShort(C.fmtStamp(new Date(exp)))) : 'ถาวร') + (d.last_seen ? ' • ใช้ล่าสุด ' + esc(C.fmtShort(C.fmtStamp(new Date(d.last_seen)))) : '') + '</div></div>' +
        (!d.revoked_at && !d.me ? '<div class="rt">' + (exp ? '<button class="go" data-ext="' + d.id + '" style="background:#d97706">+2 ชม.</button>' : '') + '<button class="go" data-rev="' + d.id + '" style="background:#dc2626">ถอน</button></div>' : '') + '</div>';
    }).join('') || '<div class="muted">ไม่มีข้อมูล</div>') + '<button id="dvX" class="btn gray big wide">ปิด</button>');
    sq('#dvX').addEventListener('click', closeSheet);
    $('sheetBody').querySelectorAll('[data-rev]').forEach(b => b.addEventListener('click', async () => { if (!confirm('ถอนสิทธิ์เครื่องนี้? เครื่องนั้นจะใช้งานต่อไม่ได้ทันที')) return; const r = await adminCall('revoke_device', { p_id: b.dataset.rev }); if (r && r.ok) { toast('ถอนสิทธิ์แล้ว'); devicesSheet(); } }));
    $('sheetBody').querySelectorAll('[data-ext]').forEach(b => b.addEventListener('click', async () => { const r = await adminCall('extend_device', { p_id: b.dataset.ext, p_hours: 2 }); if (r && r.ok) { toast('ต่ออายุอีก 2 ชั่วโมง'); devicesSheet(); } }));
  }
  const ACT = { edit: 'แก้ไขรายการ', fix_plate: 'แก้ทะเบียน', undo_exit: 'ยกเลิกการออก', delete: 'ลบรายการ', manual_exit: 'ออกด้วยมือ (ไม่มีรายการเข้า)', set_settings: 'แก้ตั้งค่า/อัตรา', import: 'นำเข้าข้อมูล', create_pairing: 'สร้าง QR เครื่องใหม่', change_pin: 'เปลี่ยน PIN', reset_pin: 'ตั้ง PIN ใหม่ด้วยรหัสกู้คืน', revoke_device: 'ถอนสิทธิ์เครื่อง', extend_device: 'ต่ออายุเครื่อง', reset: 'ล้างรายการทั้งหมด' };
  function diffText(a, b) {
    a = a || {}; b = b || {}; const names = { plate: 'ทะเบียน', in: 'เข้า', out: 'ออก', fee: 'ค่าจอด', rate: 'อัตรา', free: 'ฟรี', rec: '', settings: '', staff: 'พนักงาน', name: 'ชื่อลาน' }, out = [];
    ['plate', 'in', 'out', 'fee', 'rate', 'free'].forEach(k => { if (JSON.stringify(a[k]) !== JSON.stringify(b[k]) && (a[k] != null || b[k] != null)) out.push(names[k] + ': ' + (a[k] == null || a[k] === '' ? '—' : a[k]) + ' → ' + (b[k] == null || b[k] === '' ? '—' : b[k])); });
    if (a.settings || b.settings) ['rate', 'free', 'ded', 'proj', 'appr', 'slipT', 'slipF'].forEach(k => { const x = (a.settings || {})[k], y = (b.settings || {})[k]; if (JSON.stringify(x) !== JSON.stringify(y)) out.push(k + ': ' + x + ' → ' + y); });
    if (a.staff || b.staff) { if (JSON.stringify(a.staff) !== JSON.stringify(b.staff)) out.push('รายชื่อพนักงานเปลี่ยน'); }
    if (b.added != null) out.push('เพิ่ม ' + b.added + ' ข้าม ' + b.skipped);
    if (b.role) out.push('ชนิด: ' + roleLabel(b.role) + (b.name ? ' (' + b.name + ')' : '') + (b.temp_hours ? ' ' + b.temp_hours + ' ชม.' : ''));
    return out.join(' • ');
  }
  async function auditSheet() {
    const res = await adminCall('audit_list', { p_limit: 80 }); if (!res) return;
    const list = Array.isArray(res) ? res : [];
    openSheet('<h3 class="sec">ประวัติการแก้ไข <small>(ล่าสุด ' + list.length + ' รายการ — ลบ/แก้ไม่ได้)</small></h3>' + (list.map(a => {
      const t = a.at ? C.fmtStamp(new Date(a.at)) : '';
      return '<div class="audit"><div><b>' + esc(ACT[a.action] || a.action) + '</b>' + (a.plate ? ' • ' + esc(a.plate) : '') + '</div><div class="sub">' + esc(t) + ' • ' + esc(a.staff || '-') + ' (' + esc(a.dev_name || '-') + ')</div>' + (diffText(a.before, a.after) ? '<div class="diff">' + esc(diffText(a.before, a.after)) + '</div>' : '') + '</div>';
    }).join('') || '<div class="muted">ยังไม่มีประวัติ</div>') + '<button id="auX" class="btn gray big wide">ปิด</button>');
    sq('#auX').addEventListener('click', closeSheet);
  }
  function resetLotSheet() {
    openSheet('<h3 class="sec">🗑 ล้างรายการทั้งหมดของลาน</h3><div class="warn">รายการเข้า-ออกทุกคัน ของ<b>ทุกเครื่อง</b> จะถูกลบ (กู้คืนไม่ได้) เหลือไว้: เครื่องที่จับคู่, พนักงาน, ตั้งค่า/อัตรา, PIN และประวัติการแก้ไข (ซึ่งจะบันทึกว่ามีการรีเซ็ต)</div>' +
      '<label class="chk"><input type="checkbox" id="rsLocal" checked> ล้างเสร็จให้เครื่องนี้<b>กลับเป็นโหมดเครื่องเดียว</b> (เก็บอัตรา/ตั้งค่าไว้)</label>'+'<div class="muted small">แนะนำให้กด "ส่งออก CSV" ในหน้าตั้งค่าเก็บไว้ก่อน พิมพ์คำว่า <b>ล้าง</b> เพื่อยืนยัน</div><input id="rsT" type="text" autocomplete="off" placeholder="พิมพ์: ล้าง">' +
      '<div class="actions"><button id="rsOk" class="btn red big">ล้างทั้งหมด</button><button id="rsNo" class="btn gray big">ยกเลิก</button></div>');
    sq('#rsNo').addEventListener('click', closeSheet);
    sq('#rsOk').addEventListener('click', async () => {
      if (sq('#rsT').value.trim() !== 'ล้าง') return toast('พิมพ์คำว่า ล้าง เพื่อยืนยัน', true);
      const r = await adminCall('lot_reset', { p_staff: staffName() });
      if (r && r.ok) { recs.forEach(delPhotos); recs = []; save(); Cloud.saveQ([]); Cloud.setSince(null);
        if (sq('#rsLocal').checked) { try { localStorage.setItem('pl.set', JSON.stringify(set)); localStorage.removeItem('pl.recs'); } catch (e) {} disconnect(true); return; }
        closeSheet(); toast('ล้างแล้ว ' + r.deleted + ' รายการ'); renderAll(); syncNow(); }
    });
  }
  function staffListSheet() {
    openSheet('<h3 class="sec">รายชื่อพนักงาน</h3><div class="muted small">พิมพ์ชื่อบรรทัดละคน — ใช้เลือกว่าใครรับเงินอยู่ (ขึ้นบนสลิปและประวัติ)</div><textarea id="sfT" rows="6"></textarea><div class="actions"><button id="sfOk" class="btn green big">บันทึก</button><button id="sfNo" class="btn gray big">ปิด</button></div>');
    sq('#sfT').value = (cl.staff || []).join('\n'); sq('#sfNo').addEventListener('click', closeSheet);
    sq('#sfOk').addEventListener('click', async () => {
      const list = sq('#sfT').value.split('\n').map(x => cleanPlate(x)).filter(Boolean);
      const r = await adminCall('set_settings', { p_settings: {}, p_staff: list }); if (r && r.ok) { cl.staff = r.staff; if (cl.staffName && list.length && list.indexOf(cl.staffName) < 0) cl.staffName = ''; saveCl(); closeSheet(); toast('บันทึกรายชื่อพนักงานแล้ว'); renderAll(); }
    });
  }
  function changePinSheet() {
    openSheet('<h3 class="sec">เปลี่ยน PIN ผู้ดูแลตู้</h3><label class="lbl">PIN ใหม่ (ตัวเลข 4-8 หลัก)</label><input id="cpA" class="pin" type="password" inputmode="numeric" maxlength="8"><label class="lbl">อีกครั้ง</label><input id="cpB" class="pin" type="password" inputmode="numeric" maxlength="8"><div id="cpE" class="warn" hidden></div><div class="actions"><button id="cpOk" class="btn green big">เปลี่ยน PIN</button><button id="cpNo" class="btn gray big">ยกเลิก</button></div>');
    sq('#cpNo').addEventListener('click', closeSheet);
    sq('#cpOk').addEventListener('click', async () => {
      const e = m => { sq('#cpE').hidden = false; sq('#cpE').textContent = m; }, a = sq('#cpA').value;
      if (!/^[0-9]{4,8}$/.test(a)) return e('PIN ต้องเป็นตัวเลข 4-8 หลัก'); if (a !== sq('#cpB').value) return e('PIN ทั้งสองช่องไม่ตรงกัน');
      const r = await adminCall('change_pin', { p_new_pin: a }); if (r && r.ok) { closeSheet(); toast('เปลี่ยน PIN แล้ว'); }
    });
  }
  function pushSettings() {
    if (!CLOUD || !adminOn()) return;
    clearTimeout(settingsT);
    settingsT = setTimeout(async () => {
      const body = { rate: Math.round(+set.rate || 0), free: Math.round(+set.free || 0), ded: !!set.ded, proj: set.proj || '', appr: set.appr || '', slipT: set.slipT || '', slipF: set.slipF || '' };
      const r = await adminCall('set_settings', { p_settings: body }); settingsT = null;
      if (r && r.ok) toast('บันทึกการตั้งค่าของลานแล้ว (ทุกเครื่องใช้ค่าเดียวกัน)');
    }, 900);
  }

  /* ---------- วนซ้ำ: ซิงก์ / ล็อกผู้ดูแลเมื่อไม่ได้ใช้ ---------- */
  function startCloudLoops() {
    setInterval(() => { if (!document.hidden) syncNow(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
    window.addEventListener('online', syncNow); window.addEventListener('offline', () => setOnline(false));
    setInterval(() => {
      if (!adminOn()) return;
      if (Date.now() - lastAct > 5 * 60000) { lockAdmin(); return; }
      if (lastAct > lastTouch && Date.now() - lastTouch > 60000) { lastTouch = Date.now(); Cloud.rpc('admin_touch', { p_token: cl.token }).catch(() => {}); }
    }, 15000);
    syncNow();
  }

  /* ---------- เริ่มต้น ---------- */
  function renderAll() { renderCloudUi(); renderStats(); renderParkList(); renderRecent(); refreshMain(); if ($('tab-list').classList.contains('active')) renderList(); if ($('tab-sum').classList.contains('active')) renderSummary(); }
  function tick() { $('clock').innerHTML = new Date().toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit' }) + '<br>' + new Date().toLocaleTimeString('th-TH', { hour12: false }); if (!$('chkManual').checked) refreshMain(); }
  $('ver').textContent = VER;
  [['hProj', 'sProj', 'proj'], ['hPrep', 'sPrep', 'prep'], ['hAppr', 'sAppr', 'appr']].forEach(([a, b, k]) => { $(a).value = $(b).value = set[k] || ''; });
  initSumInputs(); renderAll(); tick(); setInterval(tick, 1000); setInterval(() => { if ($('tab-main').classList.contains('active')) renderParkList(); }, 30000);
  (function backupBanner() {
    const last = Number(localStorage.getItem(K.exp) || 0);
    $('backupBanner').hidden = !(recs.length && Date.now() - last > 86400000 && !sessionStorage.getItem(K.banner));
  })();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  PH.cleanup(set.photoDays || 14).catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  /* ---- เริ่มโหมดหลายเครื่อง / เปิดครั้งแรก / ลิงก์เข้าร่วม (#join=รหัส) ---- */
  (function bootCloud() {
    const jc = parseJoin(location.hash);
    if (jc) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ } }
    if (CLOUD) {
      if (jc) toast('เครื่องนี้เชื่อมต่อกับลานอยู่แล้ว — ต้องตัดการเชื่อมต่อ (ตั้งค่า) ก่อนจึงจะเข้าลานใหม่ได้', true);
      startCloudLoops(); return;
    }
    if (jc) {
      openSheet('<h3 class="sec">เข้าร่วมลานจอดรถ?</h3><div class="muted">เครื่องนี้จะเชื่อมต่อกับลานจอดรถที่ผู้ดูแลตู้ส่ง QR/ลิงก์มาให้ (ใช้ได้ครั้งเดียว) ข้อมูลเดิมในเครื่องนี้ไม่หาย</div><div class="actions"><button id="jnOk" class="btn green big">เข้าร่วม</button><button id="jnNo" class="btn gray big">ยกเลิก</button></div>');
      sq('#jnNo').addEventListener('click', closeSheet); sq('#jnOk').addEventListener('click', () => redeem(jc)); return;
    }
    if (!localStorage.getItem(K.mode) && !recs.length) firstRunSheet();
  })();
  window.__app = { evidence, get recs() { return recs; }, get cl() { return cl; }, set, PH, Cloud, loadOcr, doExit, renderSummary, drawPages, hdr, save, renderAll, syncNow, role, askPin, nextSlip };   // สำหรับทดสอบ
})();
