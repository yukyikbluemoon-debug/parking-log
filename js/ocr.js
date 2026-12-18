/* PlateOCR – อ่านทะเบียนรถไทยด้วย PP-OCRv5 (ONNX) ทำงานในเบราว์เซอร์และ Node
 * โมเดล: detector/det_model.onnx + thai/rec_model.onnx (PaddleOCR, Apache-2.0, แปลงโดย mxaln/docscanner-ocr)
 * รับภาพแบบ {data:Uint8ClampedArray RGBA, width, height} */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlateOCR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DET_MEAN = [0.485, 0.456, 0.406], DET_STD = [0.229, 0.224, 0.225];

  // สุ่มภาพบริเวณ (rx,ry,rw,rh) ให้เป็น tensor CHW ลำดับสี BGR (ตรงกับ PaddleOCR/OpenCV)
  function toTensorData(img, rx, ry, rw, rh, dw, dh, mode) {
    const out = new Float32Array(3 * dw * dh), d = img.data, W = img.width;
    const sx = rw / dw, sy = rh / dh, plane = dw * dh;
    for (let y = 0; y < dh; y++) {
      let fy = (y + 0.5) * sy - 0.5; if (fy < 0) fy = 0; if (fy > rh - 1) fy = rh - 1;
      const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, rh - 1), wy = fy - y0;
      for (let x = 0; x < dw; x++) {
        let fx = (x + 0.5) * sx - 0.5; if (fx < 0) fx = 0; if (fx > rw - 1) fx = rw - 1;
        const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, rw - 1), wx = fx - x0;
        const i00 = ((ry + y0) * W + rx + x0) * 4, i01 = ((ry + y0) * W + rx + x1) * 4;
        const i10 = ((ry + y1) * W + rx + x0) * 4, i11 = ((ry + y1) * W + rx + x1) * 4;
        const o = y * dw + x;
        for (let c = 0; c < 3; c++) {           // c=0:B 1:G 2:R
          const k = 2 - c;
          const v = (d[i00 + k] * (1 - wx) + d[i01 + k] * wx) * (1 - wy) + (d[i10 + k] * (1 - wx) + d[i11 + k] * wx) * wy;
          out[c * plane + o] = mode === 'det' ? (v / 255 - DET_MEAN[c]) / DET_STD[c] : (v / 255 - 0.5) / 0.5;
        }
      }
    }
    return out;
  }

  // หา component ที่ติดกัน (8 ทิศ) จากแผนที่ความน่าจะเป็น
  function components(prob, w, h, thr) {
    const lab = new Int32Array(w * h), stack = new Int32Array(w * h), res = [];
    let n = 0;
    for (let s = 0; s < w * h; s++) {
      if (lab[s] || prob[s] <= thr) continue;
      n++; let sp = 0; stack[sp++] = s; lab[s] = n;
      let minx = w, miny = h, maxx = 0, maxy = 0, area = 0, sum = 0;
      while (sp) {
        const p = stack[--sp], px = p % w, py = (p - px) / w;
        area++; sum += prob[p];
        if (px < minx) minx = px; if (px > maxx) maxx = px; if (py < miny) miny = py; if (py > maxy) maxy = py;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy; if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx; if (nx < 0 || nx >= w) continue;
            const q = ny * w + nx;
            if (!lab[q] && prob[q] > thr) { lab[q] = n; stack[sp++] = q; }
          }
        }
      }
      res.push({ x: minx, y: miny, w: maxx - minx + 1, h: maxy - miny + 1, area, score: sum / area });
    }
    return res;
  }

  function mergeLines(boxes) {
    let b = boxes.map(o => Object.assign({}, o)), changed = true;
    while (changed) {
      changed = false;
      outer: for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
        const A = b[i], B = b[j];
        const ov = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
        const minH = Math.min(A.h, B.h), maxH = Math.max(A.h, B.h);
        const gap = Math.max(A.x, B.x) - Math.min(A.x + A.w, B.x + B.w);
        if (ov > 0.5 * minH && minH > 0.55 * maxH && gap < 1.3 * maxH) {
          const x0 = Math.min(A.x, B.x), y0 = Math.min(A.y, B.y);
          const x1 = Math.max(A.x + A.w, B.x + B.w), y1 = Math.max(A.y + A.h, B.y + B.h);
          b[i] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, score: Math.max(A.score, B.score) };
          b.splice(j, 1); changed = true; break outer;
        }
      }
    }
    return b;
  }

  const TH_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
  function normDigits(s) { return s.replace(/[๐-๙]/g, c => String(TH_DIGITS.indexOf(c))); }
  // ทะเบียนไทย: [เลข 0-2 ตัว] + พยัญชนะ 1-3 ตัว + เลข 1-4 ตัว
  function parsePlate(text) {
    const t = normDigits(text).replace(/[\s\-.·_,]/g, '');
    const m = t.match(/^(\d{0,2})([ก-ฮ]{1,3})(\d{1,4})$/);
    return m ? m[1] + m[2] + ' ' + m[3] : null;
  }
  function cleanLoose(text) {
    return normDigits(text).replace(/[^ก-ฮ0-9]/g, '').replace(/^([0-9]{0,2}[ก-ฮ]{1,3})([0-9]+)$/, '$1 $2');
  }
  function pickPlate(lines) {
    // 1) บรรทัดเดียวที่เข้ารูปแบบ 2) ต่อสองบรรทัดติดกัน (ตัวอักษร + ตัวเลข) 3) บรรทัดใหญ่สุดที่มีตัวเลข
    const order = lines.map((l, i) => i).sort((a, b) => lines[b].h - lines[a].h);
    for (const i of order) { const p = parsePlate(lines[i].text); if (p) return { text: p, idx: [i], matched: true }; }
    for (let i = 0; i + 1 < lines.length; i++) {
      const p = parsePlate(lines[i].text + lines[i + 1].text);
      if (p) return { text: p, idx: [i, i + 1], matched: true };
    }
    for (const i of order) {
      const c = cleanLoose(lines[i].text);
      if (/[0-9]/.test(c) && c.length >= 3) return { text: c, idx: [i], matched: false };
    }
    return null;
  }

  class PlateOCR {
    constructor(opts) { this.o = Object.assign({ detSide: 960, detThr: 0.3, boxThr: 0.5, unclip: 1.6, minConf: 0.3 }, opts || {}); }
    async init(ort, models) {
      this.ort = ort;
      const so = models.sessionOptions || {};
      this.det = await ort.InferenceSession.create(models.det, so);
      this.rec = await ort.InferenceSession.create(models.rec, so);
      this.chars = [''].concat(models.charset, [' ']);   // 0 = blank, สุดท้าย = เว้นวรรค
    }
    async detect(img) {
      const { width: w, height: h } = img, o = this.o;
      const r = Math.min(1, o.detSide / Math.max(w, h));
      const nh = Math.max(32, Math.round(h * r / 32) * 32), nw = Math.max(32, Math.round(w * r / 32) * 32);
      const x = toTensorData(img, 0, 0, w, h, nw, nh, 'det');
      const out = await this.det.run({ x: new this.ort.Tensor('float32', x, [1, 3, nh, nw]) });
      const prob = out[Object.keys(out)[0]].data;
      const boxes = [];
      for (const c of components(prob, nw, nh, o.detThr)) {
        if (c.area < 20 || c.w < 4 || c.h < 4 || c.score < o.boxThr) continue;
        const d = c.area * o.unclip / (2 * (c.w + c.h));
        const x0 = Math.max(0, c.x - d), y0 = Math.max(0, c.y - d), x1 = Math.min(nw, c.x + c.w + d), y1 = Math.min(nh, c.y + c.h + d);
        boxes.push({ x: x0 * w / nw, y: y0 * h / nh, w: (x1 - x0) * w / nw, h: (y1 - y0) * h / nh, score: c.score });
      }
      return boxes;
    }
    async recognize(img, box) {
      const rx = Math.max(0, Math.floor(box.x)), ry = Math.max(0, Math.floor(box.y));
      const rw = Math.min(img.width - rx, Math.floor(box.x + box.w) - rx), rh = Math.min(img.height - ry, Math.floor(box.y + box.h) - ry);
      if (rw < 4 || rh < 4) return { text: '', conf: 0 };
      const nw = Math.max(16, Math.ceil(48 * rw / rh));
      const x = toTensorData(img, rx, ry, rw, rh, nw, 48, 'rec');
      const out = await this.rec.run({ x: new this.ort.Tensor('float32', x, [1, 3, 48, nw]) });
      const t = out[Object.keys(out)[0]], T = t.dims[1], C = t.dims[2], d = t.data;
      let s = '', last = 0, sum = 0, n = 0;
      for (let i = 0; i < T; i++) {
        let bi = 0, bv = -1; const base = i * C;
        for (let k = 0; k < C; k++) if (d[base + k] > bv) { bv = d[base + k]; bi = k; }
        if (bi !== 0 && bi !== last) { s += this.chars[bi] || ''; sum += bv; n++; }
        last = bi;
      }
      return { text: s, conf: n ? sum / n : 0 };
    }
    async read(img) {
      const boxes = mergeLines(await this.detect(img));
      boxes.sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
      const lines = [];
      for (const b of boxes) {
        const r = await this.recognize(img, b);
        if (r.text.trim() && r.conf >= this.o.minConf) lines.push({ text: r.text.trim(), conf: r.conf, h: b.h, box: { x: b.x, y: b.y, w: b.w, h: b.h } });
      }
      const pick = pickPlate(lines);
      let province = '';
      if (pick) {
        const last = Math.max.apply(null, pick.idx);
        for (let i = last + 1; i < lines.length; i++) if (/^[ก-๙\s]{2,}$/.test(lines[i].text) && !/[0-9๐-๙]/.test(lines[i].text)) { province = lines[i].text; break; }
      }
      return { lines, plate: pick ? pick.text : '', matched: pick ? pick.matched : false, province,
        conf: pick ? Math.min.apply(null, pick.idx.map(i => lines[i].conf)) : 0 };
    }
  }
  PlateOCR.parsePlate = parsePlate;
  return PlateOCR;
});
