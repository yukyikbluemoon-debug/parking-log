/* core.js – ตรรกะล้วน (ค่าจอด, CSV, รายงาน) ใช้ทั้งในเบราว์เซอร์และ Node (เพื่อทดสอบ)
 * รูปแบบข้อมูลและ CSV ตรงกับโปรแกรม ParkingCalc.au3 (ParkingLog.csv) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CSV_HEAD = 'ทะเบียน,เวลาเข้า,เวลาออก,วินาที,ชั่วโมงที่คิด,ราคา/ชม.,ฟรี(นาที),หักฟรี,ค่าจอด';
  const TH_MONTH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const p2 = n => (n < 10 ? '0' : '') + n;

  // เวลาเก็บเป็นข้อความ "yyyy/MM/dd HH:mm:ss" (เวลาท้องถิ่น) เหมือน ParkingCalc
  function fmtStamp(d) { return d.getFullYear() + '/' + p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); }
  function parseStamp(s) {
    const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
  }
  function validStamp(s) { const d = parseStamp(s); return !!d && fmtStamp(d) === s; }
  function utcSec(s) { const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s); return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000; }
  function diffSec(a, b) { return utcSec(b) - utcSec(a); }
  // <input type=datetime-local> "yyyy-MM-ddTHH:mm[:ss]" <-> stamp
  function fromLocalInput(v) { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(v || ''); return m ? m[1] + '/' + m[2] + '/' + m[3] + ' ' + m[4] + ':' + m[5] + ':' + (m[6] || '00') : ''; }
  function toLocalInput(s) { return s ? s.slice(0, 10).replace(/\//g, '-') + 'T' + s.slice(11, 19) : ''; }

  // ค่าจอด: ไม่เกินเวลาฟรี = 0 บาท, ไม่งั้นปัดชั่วโมงขึ้น (deduct = หักเวลาฟรีก่อนคิด)
  function calcFee(sec, rate, freeMin, deduct) {
    const free = freeMin * 60;
    if (sec <= free) return { hours: 0, fee: 0 };
    const bill = deduct ? sec - free : sec;
    const hours = Math.ceil(bill / 3600);
    return { hours, fee: hours * rate };
  }

  function fmtMoney(n) { n = Number(n) || 0; return Number.isInteger(n) ? String(n).replace(/\B(?=(\d{3})+$)/g, ',') : n.toFixed(2); }
  function fmtDur(sec) { const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60); return d > 0 ? d + ' วัน ' + h + ' ชม. ' + m + ' น.' : h + ' ชม. ' + m + ' น.'; }
  function fmtDurTH(sec) {
    const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
    let s = ''; if (d > 0) s += d + ' วัน '; if (h > 0) s += h + ' ชม. '; if (m > 0 || !s) s += m + ' น.';
    return s.trim();
  }
  // แบบสลิป: "1 ชั่วโมง 47 นาที 51 วินาที" (มีวันถ้าเกิน 24 ชม.)
  function fmtDurFull(sec) {
    const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), s = Math.floor(sec % 60);
    return (d > 0 ? d + ' วัน ' : '') + h + ' ชั่วโมง ' + m + ' นาที ' + s + ' วินาที';
  }
  function fmtBE(s) { return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + (+s.slice(0, 4) + 543); }
  function fmtShort(s) { return s.slice(8, 10) + '/' + s.slice(5, 7) + ' ' + s.slice(11, 16); }
  function plateKey(p) { return String(p || '').replace(/[\s\-.]/g, '').toUpperCase(); }
  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }

  // ---------- CSV (เข้ากันได้กับ ParkingLog.csv) ----------
  function toCSV(recs) {
    const lines = [CSV_HEAD];
    for (const r of recs) lines.push([r.plate, r.in, r.out || '', r.out ? r.sec : '', r.out ? r.hrs : '', r.out ? r.rate : '', r.out ? r.free : '', r.out ? (r.ded ? 1 : 0) : '', r.out ? r.fee : ''].join(','));
    return lines.join('\r\n') + '\r\n';
  }
  function fromCSV(text) {
    const out = [];
    const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const a = lines[i].split(',');
      if (a.length < 9 || !a[0].trim() || !validStamp(a[1])) continue;
      const r = { plate: a[0].trim(), in: a[1], out: '' };
      if (a[2] && validStamp(a[2])) {
        r.out = a[2]; r.sec = Number(a[3]) || diffSec(a[1], a[2]); r.hrs = Number(a[4]) || 0; r.rate = Number(a[5]) || 0;
        r.free = Number(a[6]) || 0; r.ded = Number(a[7]) ? 1 : 0; r.fee = Number(a[8]) || 0;
      }
      out.push(r);
    }
    return out;
  }

  // ---------- ใบสรุป ----------
  // รอบ: type 'day'|'month'. แถว = รถที่อยู่ในลานช่วงรอบนั้น (เข้า<=สิ้นรอบ และ ยังไม่ออก หรือ ออก>=ต้นรอบ)
  // รถที่ออกหลังสิ้นรอบ นับเป็น "ค้างจอด" ณ สิ้นรอบ
  function buildReport(recs, type, y, m, d) {
    let start, end, period, key;
    if (type === 'day') {
      start = y + '/' + p2(m) + '/' + p2(d) + ' 00:00:00'; end = y + '/' + p2(m) + '/' + p2(d) + ' 23:59:59';
      period = p2(d) + '/' + p2(m) + '/' + (y + 543); key = '' + y + p2(m) + p2(d);
    } else {
      const last = new Date(y, m, 0).getDate();
      start = y + '/' + p2(m) + '/01 00:00:00'; end = y + '/' + p2(m) + '/' + p2(last) + ' 23:59:59';
      period = TH_MONTH[m - 1] + ' ' + (y + 543); key = '' + y + p2(m);
    }
    const sel = [];
    let rIn = 0, rOut = 0, rPark = 0, rCash = 0;
    recs.forEach((r, i) => {
      if (r.in > end) return;
      if (r.out && r.out < start) return;
      sel.push({ r, i });
      if (r.in >= start) rIn++;
      if (r.out && r.out <= end) { rOut++; rCash += Number(r.fee) || 0; } else rPark++;
    });
    sel.sort((a, b) => (a.r.in < b.r.in ? -1 : a.r.in > b.r.in ? 1 : a.i - b.i));
    const rows = sel.map(({ r }, j) => {
      const exited = r.out && r.out <= end;
      const row = { no: j + 1, date: fmtBE(r.in.slice(0, 10)), plate: r.plate, tin: r.in.slice(11, 16) };
      if (exited) {
        row.tout = r.out.slice(0, 10) === r.in.slice(0, 10) ? r.out.slice(11, 16) : fmtShort(r.out);
        row.dur = fmtDurTH(r.sec); row.fee = Number(r.fee) || 0;
        row.note = row.fee > 0 ? 'ชำระแล้ว' : 'ฟรี (ไม่เกิน ' + Math.round(r.free) + ' นาที)';
      } else { row.tout = '-'; row.dur = 'ค้างจอด'; row.fee = 0; row.note = 'ค้างจอด'; }
      return row;
    });
    return { type, typeTH: type === 'day' ? 'รายวัน' : 'รายเดือน', period, key, rows, rIn, rOut, rPark, rCash };
  }
  const blank = s => (s ? s : '__________________');
  const COLS = ['ลำดับ', 'วันที่', 'ทะเบียนรถ', 'เวลาเข้า', 'เวลาออก', 'ระยะเวลาจอด', 'ค่าจอด (บาท)', 'สถานะ / หมายเหตุ'];
  const cells = r => [r.no, r.date, r.plate, r.tin, r.tout, r.dur, fmtMoney(r.fee), r.note];

  function reportText(rep, h) {
    let s = 'ใบสรุปรายการรถเข้า-ออก\n';
    s += 'ชื่อโครงการ / อาคาร / ลานจอดรถ: ' + blank(h.proj) + '\n';
    s += 'รอบรายงาน: ' + rep.typeTH + '    วันที่ / งวด: ' + rep.period + '\n';
    s += 'ผู้จัดทำ / รปภ. เวร: ' + blank(h.prep) + '    ผู้อนุมัติ: ' + blank(h.appr) + '\n\n';
    s += COLS.join(' | ') + '\n';
    rep.rows.forEach(r => { s += cells(r).join(' | ') + '\n'; });
    if (!rep.rows.length) s += '(ไม่มีรายการ)\n';
    s += '\nสรุปยอด\nรถเข้าทั้งหมด: ' + rep.rIn + ' คัน | รถออกแล้ว: ' + rep.rOut + ' คัน | รถค้างในลาน: ' + rep.rPark + ' คัน\n';
    s += 'ยอดเก็บเงินสด: ' + fmtMoney(rep.rCash) + ' บาท\nรวมค่าจอดสุทธิ: ' + fmtMoney(rep.rCash) + ' บาท\n';
    return s;
  }
  const q = s => '"' + String(s).replace(/"/g, '""') + '"';
  function reportCSV(rep, h) {
    const L = [];
    L.push(q('ใบสรุปรายการรถเข้า-ออก'));
    L.push(q('ชื่อโครงการ / อาคาร / ลานจอดรถ') + ',' + q(h.proj || ''));
    L.push(q('รอบรายงาน') + ',' + q(rep.typeTH) + ',' + q('วันที่ / งวด') + ',' + q(rep.period));
    L.push(q('ผู้จัดทำ / รปภ. เวร') + ',' + q(h.prep || '') + ',' + q('ผู้อนุมัติ') + ',' + q(h.appr || ''));
    L.push('');
    L.push(COLS.map(q).join(','));
    rep.rows.forEach(r => L.push([r.no, q(r.date), q(r.plate), q(r.tin), q(r.tout), q(r.dur), r.fee, q(r.note)].join(',')));
    L.push('');
    L.push(q('รถเข้าทั้งหมด (คัน)') + ',' + rep.rIn); L.push(q('รถออกแล้ว (คัน)') + ',' + rep.rOut); L.push(q('รถค้างในลาน (คัน)') + ',' + rep.rPark);
    L.push(q('ยอดเก็บเงินสด (บาท)') + ',' + rep.rCash); L.push(q('รวมค่าจอดสุทธิ (บาท)') + ',' + rep.rCash);
    return L.join('\r\n') + '\r\n';
  }
  const he = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function reportHTML(rep, h) {
    const css = '@page{size:A4;margin:12mm}body{font-family:Tahoma,"Noto Sans Thai",Sarabun,sans-serif;color:#111;margin:20px}h1{font-size:22px;text-align:center;margin:0 0 10px}.meta{font-size:14px;line-height:1.9;margin-bottom:10px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #444;padding:5px 7px}th{background:#e5eaf3}thead{display:table-header-group}tr{page-break-inside:avoid}td.c{text-align:center}td.r{text-align:right}tr:nth-child(even) td{background:#f8fafc}.sum{margin-top:14px;font-size:15px;line-height:1.9;page-break-inside:avoid}.sum b{font-size:17px}.sig{display:flex;justify-content:space-around;margin-top:56px;font-size:14px;text-align:center;line-height:1.8;page-break-inside:avoid}';
    let t = '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>ใบสรุปรายการรถเข้า-ออก ' + he(rep.period) + '</title><style>' + css + '</style></head><body><h1>ใบสรุปรายการรถเข้า-ออก</h1><div class="meta">';
    t += 'ชื่อโครงการ / อาคาร / ลานจอดรถ: <b>' + he(blank(h.proj)) + '</b><br>รอบรายงาน: <b>' + he(rep.typeTH) + '</b> &nbsp;&nbsp; วันที่ / งวด: <b>' + he(rep.period) + '</b><br>';
    t += 'ผู้จัดทำ / รปภ. เวร: <b>' + he(blank(h.prep)) + '</b> &nbsp;&nbsp; ผู้อนุมัติ: <b>' + he(blank(h.appr)) + '</b></div><table><thead><tr>' + COLS.map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>';
    const cls = ['c', 'c', '', 'c', 'c', 'c', 'r', ''];
    rep.rows.forEach(r => { t += '<tr>' + cells(r).map((v, i) => '<td class="' + cls[i] + '">' + he(v) + '</td>').join('') + '</tr>'; });
    if (!rep.rows.length) t += '<tr><td colspan="8" class="c">ไม่มีรายการ</td></tr>';
    t += '</tbody></table><div class="sum">รถเข้าทั้งหมด: <b>' + rep.rIn + '</b> คัน | รถออกแล้ว: <b>' + rep.rOut + '</b> คัน | รถค้างในลาน: <b>' + rep.rPark + '</b> คัน<br>ยอดเก็บเงินสด: <b>' + fmtMoney(rep.rCash) + '</b> บาท<br>รวมค่าจอดสุทธิ: <b>' + fmtMoney(rep.rCash) + '</b> บาท</div>';
    t += '<div class="sig"><div>ลงชื่อ ................................<br>( ' + he(h.prep || '') + ' )<br>ผู้จัดทำ / รปภ. เวร</div><div>ลงชื่อ ................................<br>( ' + he(h.appr || '') + ' )<br>ผู้อนุมัติ</div></div></body></html>';
    return t;
  }

  return { CSV_HEAD, TH_MONTH, COLS, fmtStamp, parseStamp, validStamp, diffSec, fromLocalInput, toLocalInput, calcFee, fmtMoney, fmtDur, fmtDurTH, fmtDurFull, fmtBE, fmtShort,
    plateKey, lev, toCSV, fromCSV, buildReport, cells, blank, reportText, reportCSV, reportHTML };
});
