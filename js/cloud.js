/* Cloud – ติดต่อ Supabase (RPC) + คิวส่งข้อมูลค้าง (เน็ตกระตุก) + ดึงข้อมูลซิงก์
 * ไม่มี dependency: ใช้ fetch + localStorage  (UMD: ทดสอบใน Node ได้ถ้ามี fetch/localStorage)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Cloud = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const K = { cfg: 'pl.cloud', q: 'pl.q', since: 'pl.since' };
  let CONF = { url: '', key: '' };
  const ls = () => (typeof localStorage !== 'undefined' ? localStorage : null);

  function init(c) { CONF = Object.assign({ url: '', key: '' }, c || {}); }
  const configured = () => !!(CONF.url && CONF.key);

  function cfg() { try { return JSON.parse(ls().getItem(K.cfg) || 'null'); } catch (e) { return null; } }
  function setCfg(o) { ls().setItem(K.cfg, JSON.stringify(o)); }
  function clear() { [K.cfg, K.q, K.since].forEach(k => ls().removeItem(k)); }

  async function rpc(fn, args, timeout) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), timeout || 15000) : null;
    let res;
    try {
      res = await fetch(CONF.url + '/rest/v1/rpc/' + fn, {
        method: 'POST', headers: { apikey: CONF.key, 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {}), signal: ctl ? ctl.signal : undefined
      });
    } catch (e) { if (t) clearTimeout(t); const er = new Error('network'); er.net = true; throw er; }
    if (t) clearTimeout(t);
    let body = null; try { body = await res.json(); } catch (e) { /* ไม่ใช่ JSON */ }
    if (!res.ok) {
      const er = new Error((body && body.message) || ('HTTP ' + res.status));
      er.status = res.status; er.code = body && body.code; throw er;
    }
    return body;
  }

  /* ---------- คิวส่งข้อมูลค้าง ---------- */
  function loadQ() { try { const q = JSON.parse(ls().getItem(K.q) || '[]'); return Array.isArray(q) ? q : []; } catch (e) { return []; } }
  function saveQ(q) { ls().setItem(K.q, JSON.stringify(q)); }
  function enqueue(op) { op.qid = Math.random().toString(36).slice(2) + Date.now().toString(36); const q = loadQ(); q.push(op); saveQ(q); return q.length; }
  const qlen = () => loadQ().length;
  const pendingIds = () => new Set(loadQ().map(o => o.args && o.args.p_id).filter(Boolean));
  function dropFirst(qid) { const q = loadQ(); if (q.length && q[0].qid === qid) q.shift(); else { const i = q.findIndex(o => o.qid === qid); if (i >= 0) q.splice(i, 1); } saveQ(q); }

  // ส่งทีละรายการตามลำดับ (อ่านคิวใหม่ทุกรอบ เผื่อมีรายการใหม่เข้ามาระหว่างส่ง); หยุดเมื่อเน็ตหลุด
  // op ที่เซิร์ฟเวอร์ปฏิเสธ (ไม่ใช่เน็ตหลุด) จะถูกทิ้งและรายงานผ่าน onResult(op, null, err)
  async function flush(token, onResult, stampNow) {
    let sent = 0;
    for (let guard = 0; guard < 500; guard++) {
      const q = loadQ(); if (!q.length) break;
      const op = q[0];
      const args = Object.assign({ p_token: token }, op.args);
      if (op.now && stampNow) args.p_client_now = stampNow();
      let r;
      try { r = await rpc(op.fn, args); }
      catch (e) {
        if (e.net) return { net: true, left: loadQ().length, sent };
        if (e.code === '28000') return { unauthorized: true, left: loadQ().length, sent };
        dropFirst(op.qid); sent++;
        if (onResult) onResult(op, null, e);
        continue;
      }
      dropFirst(op.qid); sent++;
      if (onResult) onResult(op, r, null);
    }
    return { left: loadQ().length, sent };
  }

  /* ---------- ดึงข้อมูล ---------- */
  async function pull(token, since) {
    let all = [], s = since || null, last = null;
    for (let i = 0; i < 25; i++) {
      last = await rpc('sync', { p_token: token, p_since: s });
      all = all.concat(last.records || []);
      if (!last.more || !last.records.length) break;
      s = last.records[last.records.length - 1].upd;
    }
    last.records = all;
    return last;
  }
  const getSince = () => ls().getItem(K.since) || null;
  const setSince = v => { if (v) ls().setItem(K.since, v); else ls().removeItem(K.since); };

  return { init, configured, cfg, setCfg, clear, rpc, enqueue, qlen, loadQ, saveQ, pendingIds, flush, pull, getSince, setSince, K };
});
