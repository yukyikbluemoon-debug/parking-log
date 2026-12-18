/* บันทึกรถเข้า-ออก (PWA) – แอปจดรถเข้า-ออกแบบไม่มีบัตร สำรองกรณีระบบหลักใช้ไม่ได้
 * ข้อมูลเก็บในเครื่อง (localStorage) • OCR ทะเบียนในเครื่อง (PP-OCRv5 Thai, ONNX) • CSV เข้ากับ ParkingCalc.au3
 *
 * Changelog
 *   R1.4  เก็บรูปที่ถ่าย (สแกน/เลือกรูป) ไว้กับรายการตอนบันทึกเข้า/ออก พร้อมประทับ ทะเบียน+เวลาที่บันทึก+เวลาถ่ายบนรูป (IndexedDB, ลบอัตโนมัติเกิน N วัน)
 *   R1.3  ปุ่ม "สลิป" ดูสลิปย้อนหลังได้ทันที: ในหน้ารายการ (รถที่ออกแล้ว) และหัวข้อ "ออกล่าสุด" ในหน้าหลัก
 *   R1.2  สลิปรถออก (รูปแบบตามสลิปจริง) แสดงหลังยืนยันออก ให้ลูกค้าถ่ายรูป / บันทึกรูป / แชร์ / เปิดดูซ้ำจากหน้าแก้ไข; ตั้งหัว-ท้ายสลิปได้
 *   R1.1  เพิ่มช่อง ชื่อโครงการ/ผู้จัดทำ/ผู้อนุมัติ ในหน้าตั้งค่า (จำไว้ ใช้ร่วมกับหน้าใบสรุป)
 *   R1.0  รุ่นแรก: สแกนป้าย (OCR) / พิมพ์ทะเบียน, บันทึกเข้า-ออก, คิดค่าจอด (ฟรีช่วงแรก, ปัดชั่วโมงขึ้น),
 *         รายการ+ค้นหา+แก้ไข, ใบสรุปปิดกะ (รูปแบ่งหน้าละ 30 แถว/PDF/CSV/ข้อความ), สำรองอัตโนมัติรายวัน, ออฟไลน์
 */
(function () {
  'use strict';
  const VER = 'R1.4';
  const C = window.Core;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const IMG_ROWS = 30;

  /* ---------- ข้อมูล ---------- */
  const K = { recs: 'pl.recs', set: 'pl.set', snap: 'pl.snap.', exp: 'pl.lastExport', banner: 'pl.bannerOff' };
  let recs = [];
  let set = { rate: 20, free: 15, ded: false, proj: '', prep: '', appr: '', slipT: 'ใบเสร็จรับเงิน', slipF: '** ขอบคุณที่ใช้บริการ **', photoDays: 14 };
  try { recs = JSON.parse(localStorage.getItem(K.recs) || '[]'); if (!Array.isArray(recs)) recs = []; } catch (e) { recs = []; }
  try { Object.assign(set, JSON.parse(localStorage.getItem(K.set) || '{}')); } catch (e) { /* ใช้ค่าเริ่มต้น */ }

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function ensureIds() { let ch = false; recs.forEach(r => { if (!r.id) { r.id = newId(); ch = true; } }); return ch; }
  if (ensureIds()) try { localStorage.setItem(K.recs, JSON.stringify(recs)); } catch (e) { /* ignore */ }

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
  function curTime() { return $('chkManual').checked ? C.fromLocalInput($('tManual').value) : C.fmtStamp(new Date()); }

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
    const list = parked().sort((a, b) => (a.in < b.in ? 1 : -1));
    $('parkCount').textContent = list.length ? '(' + list.length + ' คัน)' : '';
    const now = C.fmtStamp(new Date());
    $('parkList').innerHTML = list.length ? list.map(r => {
      const i = recs.indexOf(r), sec = Math.max(0, C.diffSec(r.in, now));
      return '<div class="item park" data-i="' + i + '"><div><div class="pl">' + esc(r.plate) + '</div><div class="sub">เข้า ' + C.fmtShort(r.in) + ' • จอดมา ' + C.fmtDur(sec) + '</div></div><button class="go" data-go="' + i + '">ออก</button></div>';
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
    if (m) {
      box.hidden = false;
      if (!t || !C.validStamp(t)) { box.innerHTML = 'เวลาไม่ถูกต้อง'; $('btnOut').disabled = true; }
      else {
        const sec = C.diffSec(m.in, t), f = C.calcFee(Math.max(0, sec), +set.rate, +set.free, !!set.ded);
        box.innerHTML = '<b>พบรถจอดอยู่</b> • เข้า ' + C.fmtShort(m.in) + '<br>จอดมา ' + C.fmtDur(Math.max(0, sec)) + (f.hours ? ' • คิด ' + f.hours + ' ชม.' : ' • ฟรี') + '<br>ค่าจอด <b class="fee">' + C.fmtMoney(f.fee) + '</b> บาท' + (sec < 0 ? '<br><span style="color:#dc2626">เวลาออกน้อยกว่าเวลาเข้า</span>' : '');
        $('btnOut').disabled = sec < 0;
      }
    } else box.hidden = true;
    $('btnOut').hidden = !m; $('btnInAnyway').hidden = !m; $('btnIn').hidden = !!m;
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
    const rec = { id: newId(), plate, in: t, out: '' }, ph = takePend();
    recs.push(rec);
    if (!save()) { recs.pop(); return; }
    toast('บันทึกเข้า ' + plate + ' เวลา ' + t.slice(11, 19));
    $('plate').value = ''; clearOcrInfo(); renderAll(); attachPhoto(rec, 'in', ph);
  }
  $('btnIn').addEventListener('click', () => doEntry(false));
  $('btnInAnyway').addEventListener('click', () => doEntry(true));

  function doExit(r, t) {
    if (!C.validStamp(t)) return toast('เวลาไม่ถูกต้อง', true);
    const sec = C.diffSec(r.in, t); if (sec < 0) return toast('เวลาออกน้อยกว่าเวลาเข้า', true);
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
    const d = r.out.slice(0, 10).replace(/\//g, ''); let mx = 0;
    recs.forEach(x => { if (x.slip && x.slip.indexOf('B' + d) === 0) mx = Math.max(mx, parseInt(x.slip.slice(-3), 10) || 0); });
    r.slip = 'B' + d + '-' + ('00' + (mx + 1)).slice(-3); save(); return r.slip;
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
    row(276, 'พนักงาน', set.prep || '-');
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

  /* ---------- แก้ไขรายการ ---------- */
  let editIdx = -1;
  function openEdit(i) {
    const r = recs[i]; if (!r) return; editIdx = i;
    $('eP').value = r.plate; $('eIn').value = C.toLocalInput(r.in); $('eOut').value = C.toLocalInput(r.out);
    $('eUndo').hidden = !r.out; $('eSlip').hidden = !r.out;
    $('ePhIn').hidden = !r.phIn; $('ePhOut').hidden = !r.phOut; $('ePh').hidden = !(r.phIn || r.phOut);
    $('eInfo').textContent = r.out ? 'ถ้าแก้เวลา ระบบคิดค่าจอดใหม่ด้วยอัตราที่บันทึกไว้ตอนออก (' + r.rate + ' บาท/ชม., ฟรี ' + r.free + ' นาที)' : 'ใส่เวลาออกเพื่อบันทึกออก (คิดตามอัตราปัจจุบันในตั้งค่า)';
    $('edit').hidden = false;
  }
  $('eCancel').addEventListener('click', () => { $('edit').hidden = true; });
  $('eSave').addEventListener('click', () => {
    const r = recs[editIdx], plate = cleanPlate($('eP').value), tin = C.fromLocalInput($('eIn').value), tout = C.fromLocalInput($('eOut').value);
    if (!plate) return toast('ทะเบียนว่าง', true);
    if (!C.validStamp(tin)) return toast('เวลาเข้าไม่ถูกต้อง', true);
    if (tout && !C.validStamp(tout)) return toast('เวลาออกไม่ถูกต้อง', true);
    if (!tout && $('eOut').value) return toast('เวลาออกไม่ถูกต้อง', true);
    if (!tout && recs.some((x, j) => j !== editIdx && !x.out && C.plateKey(x.plate) === C.plateKey(plate))) return toast('ทะเบียนนี้มีรถจอดอยู่แล้ว', true);
    const old = Object.assign({}, r); r.plate = plate; r.in = tin;
    if (tout) {
      const sec = C.diffSec(tin, tout); if (sec < 0) { Object.assign(r, old); return toast('เวลาออกน้อยกว่าเวลาเข้า', true); }
      const rate = r.out ? r.rate : +set.rate, free = r.out ? r.free : +set.free, ded = r.out ? !!r.ded : !!set.ded, f = C.calcFee(sec, rate, free, ded);
      Object.assign(r, { out: tout, sec, hrs: f.hours, rate, free, ded: ded ? 1 : 0, fee: f.fee });
    } else { if (r.phOut) PH.del(r.id + ':out').catch(() => {}); ['out', 'sec', 'hrs', 'rate', 'free', 'ded', 'fee', 'slip', 'phOut'].forEach(k => delete r[k]); r.out = ''; }
    if (!save()) { Object.keys(r).forEach(k => delete r[k]); Object.assign(r, old); return; }
    $('edit').hidden = true; toast('แก้ไขแล้ว'); renderAll();
  });
  $('eSlip').addEventListener('click', () => { const r = recs[editIdx]; if (r && r.out) { $('edit').hidden = true; showSlip(r); } });
  $('eUndo').addEventListener('click', () => {
    const r = recs[editIdx]; if (!r || !confirm('ยกเลิกการออกของ ' + r.plate + ' ให้กลับเป็นจอดอยู่?')) return;
    if (r.phOut) PH.del(r.id + ':out').catch(() => {});
    ['sec', 'hrs', 'rate', 'free', 'ded', 'fee', 'slip', 'phOut'].forEach(k => delete r[k]); r.out = '';
    save(); $('edit').hidden = true; toast('ยกเลิกการออกแล้ว'); renderAll();
  });
  $('eDel').addEventListener('click', () => {
    const r = recs[editIdx]; if (!r || !confirm('ลบรายการ ' + r.plate + ' ?')) return;
    delPhotos(r); recs.splice(editIdx, 1); save(); $('edit').hidden = true; toast('ลบแล้ว'); renderAll();
  });

  /* ---------- รูปประกอบ: ประทับทะเบียน+เวลา แล้วเก็บ / เปิดดู ---------- */
  let pend = null, viewUrl = null, viewBlob = null, viewName = 'photo.jpg';
  function takePend() { const p = pend; pend = null; return p; }
  function evidence(frame, plate, kind, stamp, taken) {
    const cv = document.createElement('canvas'); cv.width = frame.width; cv.height = frame.height;
    const g = cv.getContext('2d'); g.drawImage(frame, 0, 0);
    const F = '"Noto Sans Thai","Sarabun",Tahoma,sans-serif', fs = Math.max(16, Math.round(cv.width / 26)), pad = Math.round(fs * 0.45), bh = Math.round(fs * 2.3 + pad * 2);
    g.fillStyle = 'rgba(0,0,0,.68)'; g.fillRect(0, cv.height - bh, cv.width, bh); g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillStyle = '#fff'; g.font = 'bold ' + fs + 'px ' + F;
    g.fillText(plate + '  •  ' + (kind === 'in' ? 'เข้า ' : 'ออก ') + fmtDMY(stamp) + ' ' + stamp.slice(11, 19), pad, cv.height - bh + pad + fs / 2, cv.width - 2 * pad);
    const tk = C.fmtStamp(taken || new Date());
    g.fillStyle = '#fde68a'; g.font = Math.round(fs * 0.8) + 'px ' + F;
    g.fillText('ถ่ายภาพ ' + fmtDMY(tk) + ' ' + tk.slice(11, 19), pad, cv.height - pad - fs * 0.45, cv.width - 2 * pad);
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
  $('ePhIn').addEventListener('click', () => { const r = recs[editIdx]; if (r) viewPhoto(r, 'in'); });
  $('ePhOut').addEventListener('click', () => { const r = recs[editIdx]; if (r) viewPhoto(r, 'out'); });
  $('vClose').addEventListener('click', () => { $('viewer').hidden = true; });
  $('vSave').addEventListener('click', () => { if (viewBlob) download(viewBlob, viewName); });

  /* ---------- ใบสรุป ---------- */
  let rep = null;
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function initSumInputs() { const d = new Date(); $('sDay').value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); $('sMonth').value = d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function hdr() { return { proj: cleanPlate($('hProj').value), prep: cleanPlate($('hPrep').value), appr: cleanPlate($('hAppr').value) }; }
  function renderSummary() {
    const month = $('sType').value === 'month';
    $('sDay').hidden = month; $('sMonth').hidden = !month;
    const v = (month ? $('sMonth').value : $('sDay').value).split('-').map(Number);
    if (!v[0] || !v[1]) { rep = null; return; }
    rep = C.buildReport(recs, month ? 'month' : 'day', v[0], v[1], v[2] || 1);
    $('sIn').textContent = rep.rIn; $('sOut').textContent = rep.rOut; $('sPark').textContent = rep.rPark; $('sCash').textContent = C.fmtMoney(rep.rCash);
    const cls = ['c', 'c', '', 'c', 'c', 'c', 'r', ''];
    $('sTable').innerHTML = '<thead><tr>' + C.COLS.map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>' +
      (rep.rows.map(r => '<tr>' + C.cells(r).map((x, i) => '<td class="' + cls[i] + '">' + esc(x) + '</td>').join('') + '</tr>').join('') || '<tr><td colspan="8" class="c muted">ไม่มีรายการ</td></tr>') + '</tbody>';
  }
  ['sType', 'sDay', 'sMonth'].forEach(id => $(id).addEventListener('change', renderSummary));
  // ช่องหัวใบสรุป มี 2 ที่ (ใบสรุป/ตั้งค่า) ผูกกับค่าเดียวกัน
  [['hProj', 'sProj', 'proj'], ['hPrep', 'sPrep', 'prep'], ['hAppr', 'sAppr', 'appr']].forEach(([a, b, k]) => [[a, b], [b, a]].forEach(([from, to]) => $(from).addEventListener('input', () => { set[k] = $(from).value; $(to).value = set[k]; saveSet(); })));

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
    $('about').innerHTML = 'บันทึกรถเข้า-ออก <b>' + VER + '</b> • รูปแบบ CSV เข้ากันได้กับ ParkingCalc.au3<br>OCR: PaddleOCR PP-OCRv5 (ไทย) ทำงานในเครื่อง ไม่ส่งรูปออกไปที่ใด';
  }
  $('sPhDays').addEventListener('input', () => { set.photoDays = Math.max(1, Math.round(Number($('sPhDays').value) || 14)); saveSet(); });
  $('sSlipT').addEventListener('input', () => { set.slipT = $('sSlipT').value; saveSet(); });
  $('sSlipF').addEventListener('input', () => { set.slipF = $('sSlipF').value; saveSet(); });
  $('sRate').addEventListener('input', () => { set.rate = Math.max(0, Number($('sRate').value) || 0); saveSet(); refreshMain(); });
  $('sFree').addEventListener('input', () => { set.free = Math.max(0, Number($('sFree').value) || 0); saveSet(); refreshMain(); });
  $('sDed').addEventListener('change', () => { set.ded = $('sDed').checked; saveSet(); refreshMain(); });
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
  let ocr = null, ocrLoading = null, stream = null, scanning = false, busy = false, lastAuto = '', stable = 0;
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
    $('cam').hidden = false; camStatus('กำลังเปิดกล้อง…'); lastAuto = ''; stable = 0;
    loadOcr().then(() => { if (!$('cam').hidden) camStatus('เล็งป้ายทะเบียนให้อยู่ในกรอบ — อ่านอัตโนมัติ หรือกดปุ่มแดง'); }).catch(e => camStatus('โหลดโมเดล OCR ไม่สำเร็จ: ' + e.message));
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camStatus('เบราว์เซอร์นี้เปิดกล้องไม่ได้ — ใช้ "รูปจากเครื่อง" แทน'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      const v = $('camVideo'); v.srcObject = stream; await v.play().catch(() => {});
      scanning = true; scanLoop();
    } catch (e) { camStatus('เปิดกล้องไม่ได้ (' + (e.name || e.message) + ') — ใช้ "รูปจากเครื่อง" แทน หรืออนุญาตกล้องในเบราว์เซอร์'); }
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
          if (!scanning) { busy = false; break; }
          if (r.matched && r.conf >= 0.8) {
            camStatus('อ่านได้: ' + r.plate);
            if (r.plate === lastAuto) stable++; else { lastAuto = r.plate; stable = 1; }
            if (stable >= 2) { busy = false; acceptOcr(r, cv, grabFrame(v)); return; }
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
  $('camShot').addEventListener('click', () => {
    const v = $('camVideo'); if (!v.videoWidth) return toast('กล้องยังไม่พร้อม', true);
    scanning = false; const fr = grabFrame(v), c = guideCrop(v); readOnce(toCanvas(v, c.x, c.y, c.w, c.h, 960), fr);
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

  /* ---------- เริ่มต้น ---------- */
  function renderAll() { renderStats(); renderParkList(); renderRecent(); refreshMain(); if ($('tab-list').classList.contains('active')) renderList(); if ($('tab-sum').classList.contains('active')) renderSummary(); }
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
  window.__app = { get recs() { return recs; }, set, PH, loadOcr, doExit, renderSummary, drawPages, hdr, save, renderAll };   // สำหรับทดสอบ
})();
