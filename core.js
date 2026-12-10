/* core.js - 座標変換・ファイル解析・出力の共通処理 (画面に依存しない) */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180;

  // ---------- 平面直角座標系 (JGD2011, GRS80) ----------
  // 各系の原点 [緯度, 経度]
  const ZONES = {
    1: [33, 129.5], 2: [33, 131], 3: [36, 132 + 10 / 60], 4: [33, 133.5],
    5: [36, 134 + 20 / 60], 6: [36, 136], 7: [36, 137 + 10 / 60], 8: [36, 138.5],
    9: [36, 139 + 50 / 60], 10: [40, 140 + 50 / 60], 11: [44, 140.25], 12: [44, 142.25],
    13: [44, 144.25], 14: [26, 142], 15: [26, 127.5], 16: [26, 124],
    17: [26, 131], 18: [20, 136], 19: [26, 154]
  };
  const AX = 6378137, F = 1 / 298.257222101, K0 = 0.9999;
  const n = F / (2 - F), n2 = n * n, n3 = n2 * n, n4 = n3 * n;
  const E = Math.sqrt(F * (2 - F));
  const A = AX / (1 + n) * (1 + n2 / 4 + n4 / 64);
  const ALPHA = [0,
    n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180,
    13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440,
    61 * n3 / 240 - 103 * n4 / 140,
    49561 * n4 / 161280];
  const BETA = [0,
    n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360,
    n2 / 48 + n3 / 15 - 437 * n4 / 1440,
    17 * n3 / 480 - 37 * n4 / 840,
    4397 * n4 / 161280];
  const DELTA = [0,
    2 * n - 2 * n2 / 3 - 2 * n3 + 116 * n4 / 45,
    7 * n2 / 3 - 8 * n3 / 5 - 227 * n4 / 45,
    56 * n3 / 15 - 136 * n4 / 35,
    4279 * n4 / 630];

  function confLat(phi) {
    const psi = Math.asinh(Math.tan(phi)) - E * Math.atanh(E * Math.sin(phi));
    return Math.atan(Math.sinh(psi));
  }
  function originS(zone) {
    const chi = confLat(ZONES[zone][0] * D2R);
    let xi = chi;
    for (let j = 1; j <= 4; j++) xi += ALPHA[j] * Math.sin(2 * j * chi);
    return K0 * A * xi;
  }
  // X=北(m), Y=東(m) -> {lat, lon}
  function planeToLatLon(X, Y, zone) {
    if (!ZONES[zone]) throw new Error('系番号が不正です: ' + zone);
    const xi = (X + originS(zone)) / (K0 * A), eta = Y / (K0 * A);
    let xi1 = xi, eta1 = eta;
    for (let j = 1; j <= 4; j++) {
      xi1 -= BETA[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
      eta1 -= BETA[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    }
    const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
    let phi = chi;
    for (let j = 1; j <= 4; j++) phi += DELTA[j] * Math.sin(2 * j * chi);
    const lam = ZONES[zone][1] * D2R + Math.atan2(Math.sinh(eta1), Math.cos(xi1));
    return { lat: phi / D2R, lon: lam / D2R };
  }
  function latLonToPlane(lat, lon, zone) {
    if (!ZONES[zone]) throw new Error('系番号が不正です: ' + zone);
    const dl = (lon - ZONES[zone][1]) * D2R;
    const chi = confLat(lat * D2R);
    const xi1 = Math.atan2(Math.tan(chi), Math.cos(dl));
    const eta1 = Math.atanh(Math.cos(chi) * Math.sin(dl));
    let xi = xi1, eta = eta1;
    for (let j = 1; j <= 4; j++) {
      xi += ALPHA[j] * Math.sin(2 * j * xi1) * Math.cosh(2 * j * eta1);
      eta += ALPHA[j] * Math.cos(2 * j * xi1) * Math.sinh(2 * j * eta1);
    }
    return { X: K0 * A * xi - originS(zone), Y: K0 * A * eta };
  }

  // ---------- 距離・方位 ----------
  function mPerDeg(latDeg) {
    const p = latDeg * D2R;
    return {
      lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
      lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p)
    };
  }
  // 1点目から2点目への 北方向dN / 東方向dE (m), 距離, 方位(度, 北=0 時計回り)
  function diff(lat1, lon1, lat2, lon2) {
    const m = mPerDeg((lat1 + lat2) / 2);
    const dN = (lat2 - lat1) * m.lat, dE = (lon2 - lon1) * m.lon;
    return { dN, dE, dist: Math.hypot(dN, dE), bearing: (Math.atan2(dE, dN) / D2R + 360) % 360 };
  }
  function nearest(points, lat, lon) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < points.length; i++) {
      const d = diff(lat, lon, points[i].lat, points[i].lon).dist;
      if (d < bd) { bd = d; best = i; }
    }
    return best < 0 ? null : { index: best, dist: bd };
  }
  const DIRS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
  function dirName(b) { return DIRS[Math.round(b / 45) % 8]; }
  function fmtDist(m) {
    if (!isFinite(m)) return '--';
    if (m < 1) return (m * 100).toFixed(0) + ' cm';
    if (m < 100) return m.toFixed(2) + ' m';
    if (m < 1000) return m.toFixed(1) + ' m';
    return (m / 1000).toFixed(2) + ' km';
  }

  // ---------- 文字コード ----------
  function decodeText(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8).replace(/^﻿/, ''); }
    catch (e) { return new TextDecoder('shift_jis').decode(u8); }
  }

  // ---------- 点ファイルの読込 ----------
  function validLL(lat, lon) {
    return isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  }
  const NAME_KEYS = ['name', 'Name', 'NAME', '点名', '名称', '名前', 'label', 'Label', 'id', 'ID', 'Id', '番号', 'no', 'No', 'NO', 'fid'];
  function pickName(props, i) {
    if (props) for (const k of NAME_KEYS) {
      if (props[k] !== undefined && props[k] !== null && String(props[k]).trim() !== '') return String(props[k]).trim();
    }
    return String(i + 1);
  }
  function parseGeoJSON(text) {
    const j = JSON.parse(text);
    if (j.crs && j.crs.properties && j.crs.properties.name) {
      const nm = String(j.crs.properties.name);
      if (!/4326|CRS84/i.test(nm)) throw new Error('GeoJSONはEPSG:4326(緯度経度)で書き出してください。現在: ' + nm);
    }
    const out = [];
    const addGeom = (g, props) => {
      if (!g) return;
      if (g.type === 'Point') push(g.coordinates, props);
      else if (g.type === 'MultiPoint') g.coordinates.forEach(c => push(c, props));
      else if (g.type === 'GeometryCollection') g.geometries.forEach(x => addGeom(x, props));
    };
    const push = (c, props) => {
      const lon = Number(c[0]), lat = Number(c[1]);
      if (validLL(lat, lon)) out.push({ name: pickName(props, out.length), lat, lon });
    };
    if (j.type === 'FeatureCollection') j.features.forEach(f => addGeom(f.geometry, f.properties));
    else if (j.type === 'Feature') addGeom(j.geometry, j.properties);
    else addGeom(j, null);
    return out;
  }
  function splitCSVLine(line) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',' || ch === '\t') { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.trim());
  }
  function parseCSV(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) return [];
    const first = splitCSVLine(lines[0]);
    const isNum = s => s !== '' && isFinite(Number(s));
    const hasHeader = first.some(s => !isNum(s)) && !(first.length >= 3 && isNum(first[1]) && isNum(first[2]));
    let iName = -1, iLat, iLon, start = 0;
    if (hasHeader) {
      const low = first.map(s => s.toLowerCase());
      iLat = low.findIndex(s => ['lat', 'latitude', '緯度'].includes(s));
      iLon = low.findIndex(s => ['lon', 'lng', 'long', 'longitude', '経度'].includes(s));
      iName = low.findIndex(s => ['name', '点名', '名称', '名前', '番号', 'id', 'label', 'no'].includes(s));
      if (iLat < 0 || iLon < 0) throw new Error('緯度・経度の列が見つかりません。列名を lat, lon (または 緯度, 経度) にしてください。');
      start = 1;
    } else if (first.length >= 3) { iName = 0; iLat = 1; iLon = 2; }
    else { iLat = 0; iLon = 1; }
    const out = [];
    for (let i = start; i < lines.length; i++) {
      const f = splitCSVLine(lines[i]);
      const lat = Number(f[iLat]), lon = Number(f[iLon]);
      if (!validLL(lat, lon)) continue;
      const nm = iName >= 0 ? (f[iName] || '') : '';
      out.push({ name: nm || String(out.length + 1), lat, lon });
    }
    return out;
  }
  function xmlUnescape(s) {
    return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
  }
  function parseGPX(text) {
    const out = [];
    const re = /<wpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/wpt>)/gi;
    let m;
    while ((m = re.exec(text))) {
      const la = /lat\s*=\s*["']([^"']+)["']/i.exec(m[1]), lo = /lon\s*=\s*["']([^"']+)["']/i.exec(m[1]);
      if (!la || !lo) continue;
      const lat = Number(la[1]), lon = Number(lo[1]);
      if (!validLL(lat, lon)) continue;
      const nm = m[2] ? /<name>([\s\S]*?)<\/name>/i.exec(m[2]) : null;
      out.push({ name: nm ? xmlUnescape(nm[1]) || String(out.length + 1) : String(out.length + 1), lat, lon });
    }
    return out;
  }
  function parseKML(text) {
    const out = [];
    const re = /<Placemark\b[\s\S]*?<\/Placemark>/gi;
    let m;
    while ((m = re.exec(text))) {
      const co = /<Point\b[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/i.exec(m[0]);
      if (!co) continue;
      const p = co[1].trim().split(/[,\s]+/).map(Number);
      if (!validLL(p[1], p[0])) continue;
      const nm = /<name>([\s\S]*?)<\/name>/i.exec(m[0]);
      out.push({ name: nm ? xmlUnescape(nm[1]) || String(out.length + 1) : String(out.length + 1), lat: p[1], lon: p[0] });
    }
    return out;
  }
  // SIMA: A01,番号,点名,X(北),Y(東),Z,...
  function parseSIMA(text, zone) {
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const f = line.split(',');
      if (f[0].trim() !== 'A01') continue;
      const X = Number(f[3]), Y = Number(f[4]);
      if (!isFinite(X) || !isFinite(Y) || f[3].trim() === '' || f[4].trim() === '') continue;
      const ll = planeToLatLon(X, Y, zone);
      out.push({ name: (f[2] || '').trim() || (f[1] || '').trim() || String(out.length + 1), lat: ll.lat, lon: ll.lon });
    }
    return out;
  }
  function parseAny(fileName, buf, zone) {
    const text = decodeText(buf);
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    let pts;
    if (ext === 'geojson' || ext === 'json') pts = parseGeoJSON(text);
    else if (ext === 'gpx') pts = parseGPX(text);
    else if (ext === 'kml') pts = parseKML(text);
    else if (ext === 'sim' || /^A01,/m.test(text)) pts = parseSIMA(text, zone);
    else if (ext === 'csv' || ext === 'txt' || ext === 'tsv') pts = parseCSV(text);
    else throw new Error('未対応の形式です (.geojson .csv .gpx .kml .sim)');
    return pts;
  }

  // ---------- 出力 ----------
  const pad = (v, w = 2) => String(v).padStart(w, '0');
  function stampText(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function fileStamp(d) {
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }
  function csvCell(v) {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(recs) {
    const head = ['番号', '日時', '緯度', '経度', '標高m', '精度m', '対象点', '対象点までm', '区分', 'メモ', '写真'];
    const rows = [head].concat(recs.map(r => [
      r.id, stampText(new Date(r.time)),
      r.lat === null ? '' : r.lat.toFixed(8), r.lon === null ? '' : r.lon.toFixed(8),
      r.alt === null || r.alt === undefined ? '' : r.alt.toFixed(2),
      r.acc === null || r.acc === undefined ? '' : r.acc.toFixed(3),
      r.point || '', r.dist === null || r.dist === undefined ? '' : r.dist.toFixed(3),
      r.category || '', r.memo || '', r.photoName || '']));
    return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function xmlEscape(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function toGPX(recs) {
    const w = recs.filter(r => r.lat !== null && r.lon !== null).map(r =>
      '  <wpt lat="' + r.lat.toFixed(8) + '" lon="' + r.lon.toFixed(8) + '">\n' +
      (r.alt !== null && r.alt !== undefined ? '    <ele>' + r.alt.toFixed(2) + '</ele>\n' : '') +
      '    <time>' + new Date(r.time).toISOString() + '</time>\n' +
      '    <name>' + xmlEscape(String(r.id).padStart(3, '0') + (r.point ? ' ' + r.point : '')) + '</name>\n' +
      '    <desc>' + xmlEscape([r.category, r.memo].filter(Boolean).join(' / ')) + '</desc>\n  </wpt>').join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="kui-navi" xmlns="http://www.topografix.com/GPX/1/1">\n' + w + '\n</gpx>\n';
  }

  // ---------- ZIP (無圧縮) ----------
  const CRC_T = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; }
    return t;
  })();
  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  // files: [{name, data: Uint8Array, date?: Date}] -> Uint8Array
  function makeZip(files) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const nameB = enc.encode(f.name), size = f.data.length, crc = crc32(f.data);
      const d = f.date || new Date();
      const tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
      const dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const lh = new Uint8Array(30 + nameB.length), v = new DataView(lh.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true);
      v.setUint16(8, 0, true); v.setUint16(10, tm, true); v.setUint16(12, dt, true);
      v.setUint32(14, crc, true); v.setUint32(18, size, true); v.setUint32(22, size, true);
      v.setUint16(26, nameB.length, true); v.setUint16(28, 0, true); lh.set(nameB, 30);
      const ch = new Uint8Array(46 + nameB.length), c = new DataView(ch.buffer);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(10, 0, true); c.setUint16(12, tm, true); c.setUint16(14, dt, true);
      c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
      c.setUint16(28, nameB.length, true); c.setUint32(42, offset, true); ch.set(nameB, 46);
      parts.push(lh, f.data); central.push(ch);
      offset += lh.length + size;
    }
    const cdSize = central.reduce((s, x) => s + x.length, 0);
    const end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    const all = parts.concat(central, [end]);
    const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
    let p = 0;
    for (const x of all) { out.set(x, p); p += x.length; }
    return out;
  }

  const api = {
    ZONES, planeToLatLon, latLonToPlane, mPerDeg, diff, nearest, dirName, fmtDist, decodeText,
    parseGeoJSON, parseCSV, parseGPX, parseKML, parseSIMA, parseAny,
    stampText, fileStamp, toCSV, toGPX, crc32, makeZip
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
