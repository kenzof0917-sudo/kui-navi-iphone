(function () {
  'use strict';
  const C = window.Core;
  const $ = (s) => document.querySelector(s);

  // ---------- 保存 (設定・点は localStorage、記録は IndexedDB) ----------
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 容量超過など */ } }
  };
  const st = {
    pos: null, heading: null, headingTs: 0, gpsHeading: null,
    points: ls.get('kn_points', []), target: ls.get('kn_target', -1),
    zone: ls.get('kn_zone', 7), thresh: ls.get('kn_thresh', 0.3), stamp: ls.get('kn_stamp', true),
    sortNear: false, tab: 'nav', recs: [], photo: null, snap: null
  };
  if (st.target >= st.points.length) st.target = -1;

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('kui-navi-iphone', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('rec', { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function tx(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const t = db.transaction('rec', mode);
      const rq = fn(t.objectStore('rec'));
      t.oncomplete = () => res(rq && rq.result);
      t.onerror = () => rej(t.error);
    });
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 3200);
  }

  // ---------- 位置・方位 ----------
  function onPos(p) {
    const c = p.coords;
    st.pos = { lat: c.latitude, lon: c.longitude, alt: c.altitude, acc: c.accuracy, ts: p.timestamp || Date.now() };
    st.gpsHeading = (c.heading !== null && c.speed > 1) ? c.heading : null;
    schedule();
  }
  function onPosErr(e) {
    const chip = $('#gps');
    chip.className = 'chip bad';
    chip.textContent = e.code === 1 ? '位置情報が許可されていません' : '位置を取得できません';
  }
  function startGPS() {
    if (!navigator.geolocation) { onPosErr({ code: 2 }); return; }
    navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  }
  function onOrient(e) {
    let h = null;
    if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === 'number') h = (360 - e.alpha) % 360;
    if (h !== null) { st.heading = h; st.headingTs = Date.now(); }
  }
  function curHeading() {
    if (st.heading !== null && Date.now() - st.headingTs < 2500) return st.heading;
    return st.gpsHeading;
  }
  let wake = null;
  async function keepAwake() {
    try { if (navigator.wakeLock && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch (e) { /* 非対応 */ }
  }

  // ---------- 描画 ----------
  let pending = false;
  function schedule() { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; render(); }); } }
  setInterval(schedule, 1000);

  function render() {
    renderStatus();
    if (st.tab === 'nav') { renderNav(); renderRadar(); }
    if (st.tab === 'rec') renderRecPos();
    if (st.tab === 'pts') renderPointsList(false);
  }
  function renderStatus() {
    const chip = $('#gps');
    if (!st.pos) { if (!chip.classList.contains('bad')) { chip.className = 'chip'; chip.textContent = 'GPS待機中'; } return; }
    const age = (Date.now() - st.pos.ts) / 1000, a = st.pos.acc;
    const cls = age > 10 ? 'bad' : (a <= 1 ? 'ok' : (a <= 5 ? 'warn' : 'bad'));
    chip.className = 'chip ' + cls;
    chip.textContent = (age > 10 ? '更新停止 ' + Math.round(age) + '秒 ' : '') + '精度 ±' + (a < 10 ? a.toFixed(2) : a.toFixed(0)) + ' m';
  }
  function navInfo() {
    const t = st.points[st.target];
    if (!t || !st.pos) return null;
    return Object.assign({ t }, C.diff(st.pos.lat, st.pos.lon, t.lat, t.lon));
  }
  function renderNav() {
    const card = $('#tcard'), t = st.points[st.target];
    $('#tname').textContent = t ? t.name + '  (' + (st.target + 1) + '/' + st.points.length + ')' : (st.points.length ? '目標の点を選んでください' : '点が未読込です');
    const n = navInfo();
    if (!n) {
      $('#tdist').textContent = '--';
      $('#tbear').textContent = !st.points.length ? '「点・出力」タブで点を読み込みます' : (st.pos ? '「最寄りの点」を押してください' : 'GPSを待っています…');
      $('#toffs').textContent = ''; card.classList.remove('arrived'); return;
    }
    const h = curHeading();
    const rel = h === null ? n.bearing : (n.bearing - h + 360) % 360;
    $('#arrow').style.transform = 'rotate(' + rel.toFixed(1) + 'deg)';
    $('#tdist').textContent = C.fmtDist(n.dist);
    $('#tbear').textContent = '方位 ' + Math.round(n.bearing) + '° ' + C.dirName(n.bearing) + (h === null ? '  (北が画面の上)' : '  (画面の上が正面)');
    $('#toffs').textContent = (n.dN >= 0 ? '北 ' : '南 ') + C.fmtDist(Math.abs(n.dN)) + '  /  ' + (n.dE >= 0 ? '東 ' : '西 ') + C.fmtDist(Math.abs(n.dE));
    card.classList.toggle('arrived', n.dist <= st.thresh);
    $('#hnote').textContent = h === null ? '方位が取れないため、矢印は北基準です。歩き出すか、スマホを水平に持ってください。' : '矢印はスマホを水平に持つと正確です。';
  }
  function renderRadar() {
    const cv = $('#radar'), dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const css = getComputedStyle(document.documentElement);
    const col = (n) => css.getPropertyValue(n).trim();
    const cx = w / 2, cy = h / 2, rad = w / 2 - 14;
    const n = navInfo();
    let R = n ? Math.max(5, n.dist * 1.25) : 30;
    R = Math.min(R, 5000);
    g.strokeStyle = col('--line'); g.fillStyle = col('--muted'); g.lineWidth = 1; g.font = '12px sans-serif';
    for (const f of [0.5, 1]) { g.beginPath(); g.arc(cx, cy, rad * f, 0, 7); g.stroke(); }
    g.textAlign = 'right'; g.fillText('外円 ' + C.fmtDist(R), w - 10, h - 10);
    g.textAlign = 'center'; g.fillText('北', cx, 14);
    if (!st.pos) return;
    const sc = rad / R;
    st.points.forEach((p, i) => {
      const d = C.diff(st.pos.lat, st.pos.lon, p.lat, p.lon);
      if (d.dist > R * 1.05) return;
      const x = cx + d.dE * sc, y = cy - d.dN * sc;
      const isT = i === st.target;
      g.fillStyle = isT ? col('--accent') : col('--muted');
      g.beginPath(); g.arc(x, y, isT ? 7 : 3.5, 0, 7); g.fill();
      if (isT || st.points.length <= 12) { g.fillStyle = col('--ink'); g.textAlign = 'left'; g.fillText(p.name, x + 9, y + 4); }
    });
    if (n) {
      g.strokeStyle = col('--accent'); g.setLineDash([5, 4]); g.beginPath(); g.moveTo(cx, cy);
      g.lineTo(cx + n.dE * sc, cy - n.dN * sc); g.stroke(); g.setLineDash([]);
    }
    g.fillStyle = col('--ink'); g.beginPath(); g.arc(cx, cy, 6, 0, 7); g.fill();
    g.strokeStyle = col('--surface'); g.lineWidth = 2; g.stroke();
  }

  // ---------- 点の操作 ----------
  function savePoints() { ls.set('kn_points', st.points); ls.set('kn_target', st.target); }
  function setTarget(i) { st.target = i; ls.set('kn_target', i); schedule(); }
  function pickNearest() {
    if (!st.pos || !st.points.length) { toast(st.points.length ? 'GPSを待っています' : '点が未読込です'); return; }
    setTarget(C.nearest(st.points, st.pos.lat, st.pos.lon).index);
  }
  function step(d) {
    if (!st.points.length) return;
    setTarget(st.target < 0 ? 0 : (st.target + d + st.points.length) % st.points.length);
  }
  function renderPointsList(force) {
    $('#pcount').textContent = st.points.length ? '(' + st.points.length + '点)' : '';
    $('#pinfo').textContent = st.points.length ? '現在 ' + st.points.length + ' 点を読み込み済み' : '点は未読込です';
    const ul = $('#plist');
    if (!force && ul.dataset.n === String(st.points.length + ':' + st.target + ':' + st.sortNear) && !st.sortNear) return;
    let idx = st.points.map((_, i) => i);
    if (st.sortNear && st.pos) {
      const dd = idx.map(i => C.diff(st.pos.lat, st.pos.lon, st.points[i].lat, st.points[i].lon).dist);
      idx.sort((a, b) => dd[a] - dd[b]);
    }
    ul.dataset.n = st.points.length + ':' + st.target + ':' + st.sortNear;
    ul.textContent = '';
    if (!idx.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = '点がありません'; ul.appendChild(li); return; }
    for (const i of idx.slice(0, 500)) {
      const p = st.points[i], li = document.createElement('li');
      if (i === st.target) li.className = 'sel';
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = p.name;
      const d = document.createElement('span'); d.className = 'd';
      d.textContent = st.pos ? C.fmtDist(C.diff(st.pos.lat, st.pos.lon, p.lat, p.lon).dist) : '';
      const b = document.createElement('button'); b.className = 'btn'; b.type = 'button'; b.textContent = '目標にする';
      b.onclick = () => { setTarget(i); showTab('nav'); };
      li.append(nm, d, b); ul.appendChild(li);
    }
  }
  async function importPoints(file) {
    try {
      const pts = C.parseAny(file.name, await file.arrayBuffer(), st.zone);
      if (!pts.length) { toast('点が見つかりませんでした。形式と座標系を確認してください'); return; }
      st.points = pts; st.target = -1; savePoints();
      if (st.pos) pickNearest();
      renderPointsList(true); fillPointSelect();
      toast(pts.length + '点を読み込みました');
    } catch (e) { toast('読み込めません: ' + e.message); }
  }

  // ---------- 記録 ----------
  function fillPointSelect() {
    const s = $('#rpoint'), cur = s.value;
    s.textContent = '';
    const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); };
    add('auto', '自動(いちばん近い点)'); add('none', '点なし');
    st.points.slice(0, 500).forEach((p, i) => add(String(i), p.name));
    if ([...s.options].some(o => o.value === cur)) s.value = cur;
  }
  function renderRecPos() {
    const p = st.pos;
    $('#recpos').textContent = p ? '位置: ' + p.lat.toFixed(7) + ', ' + p.lon.toFixed(7) + '  ±' + p.acc.toFixed(2) + ' m' : '位置: 取得待ち (屋外で位置情報を許可してください)';
  }
  const loadImg = (file) => new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); res(im); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('画像を開けません')); };
    im.src = u;
  });
  async function stampPhoto(file, lines, burn) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmp = await loadImg(file); }
    const sw = bmp.width, sh = bmp.height, k = Math.min(1, 2000 / Math.max(sw, sh));
    const w = Math.round(sw * k), h = Math.round(sh * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.drawImage(bmp, 0, 0, w, h);
    if (burn) {
      const fs = Math.max(16, Math.round(w / 40)), lh = Math.round(fs * 1.35), bar = lh * lines.length + Math.round(fs * 0.6);
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, h - bar, w, bar);
      g.fillStyle = '#fff'; g.font = fs + 'px sans-serif'; g.textBaseline = 'top';
      lines.forEach((l, i) => g.fillText(l, Math.round(fs * 0.5), h - bar + Math.round(fs * 0.3) + i * lh, w - fs));
    }
    return new Promise(r => cv.toBlob(r, 'image/jpeg', 0.86));
  }
  function takeSnap() {
    return st.pos ? { lat: st.pos.lat, lon: st.pos.lon, alt: st.pos.alt, acc: st.pos.acc, ts: st.pos.ts } : null;
  }
  function onPhoto(e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    st.photo = f; st.snap = takeSnap();
    const pv = $('#preview');
    if (pv.src) URL.revokeObjectURL(pv.src);
    pv.src = URL.createObjectURL(f); pv.style.display = 'block';
  }
  function chosenPoint(snap) {
    const v = $('#rpoint').value;
    if (v === 'none' || !st.points.length) return null;
    if (v === 'auto') {
      if (!snap) return null;
      const n = C.nearest(st.points, snap.lat, snap.lon);
      return n ? { p: st.points[n.index], dist: n.dist } : null;
    }
    const p = st.points[Number(v)];
    if (!p) return null;
    return { p, dist: snap ? C.diff(snap.lat, snap.lon, p.lat, p.lon).dist : null };
  }
  async function saveRecord() {
    const memo = $('#rmemo').value.trim(), cat = $('#rcat').value.trim();
    if (!st.photo && !memo && !cat) { toast('写真かメモを入れてください'); return; }
    const btn = $('#rsave'); btn.disabled = true;
    try {
      const snap = st.snap || takeSnap(), now = new Date(snap && st.photo ? snap.ts : Date.now());
      const cp = chosenPoint(snap);
      const rec = {
        time: now.toISOString(), lat: snap ? snap.lat : null, lon: snap ? snap.lon : null,
        alt: snap && snap.alt !== null ? snap.alt : null, acc: snap ? snap.acc : null,
        point: cp ? cp.p.name : '', dist: cp ? cp.dist : null, category: cat, memo
      };
      if (st.photo) {
        const lines = [C.stampText(now) + (cp ? '  ' + cp.p.name : '')];
        lines.push(snap ? snap.lat.toFixed(7) + ', ' + snap.lon.toFixed(7) + '  ±' + snap.acc.toFixed(2) + 'm' : '位置なし');
        if (cat || memo) lines.push((cat ? cat + ' ' : '') + memo.replace(/\s+/g, ' ').slice(0, 60));
        rec.photo = await stampPhoto(st.photo, lines, st.stamp);
      }
      const id = await tx('readwrite', s => s.add(rec));
      if (rec.photo) { /* ファイル名は出力時に id から決める */ }
      st.photo = null; st.snap = null; $('#photo').value = '';
      const pv = $('#preview'); if (pv.src) URL.revokeObjectURL(pv.src); pv.removeAttribute('src'); pv.style.display = 'none';
      $('#rmemo').value = ''; ls.set('kn_draft', { cat, memo: '' });
      toast('記録 #' + id + ' を保存しました' + (snap ? '' : ' (位置なし)'));
      await loadRecs();
    } catch (e) { toast('保存できません: ' + e.message); }
    btn.disabled = false;
  }
  let thumbUrls = [];
  async function loadRecs() {
    st.recs = (await tx('readonly', s => s.getAll())) || [];
    st.recs.sort((a, b) => a.id - b.id);
    thumbUrls.forEach(u => URL.revokeObjectURL(u)); thumbUrls = [];
    const box = $('#rlist'); box.textContent = '';
    $('#rcount').textContent = st.recs.length ? '(' + st.recs.length + '件)' : '';
    if (!st.recs.length) { const d = document.createElement('div'); d.className = 'empty'; d.textContent = 'まだ記録がありません'; box.appendChild(d); return; }
    for (const r of st.recs.slice().reverse()) {
      const el = document.createElement('div'); el.className = 'rec';
      if (r.photo) { const im = document.createElement('img'); const u = URL.createObjectURL(r.photo); thumbUrls.push(u); im.src = u; im.alt = '記録' + r.id + 'の写真'; el.appendChild(im); }
      const b = document.createElement('div'); b.className = 'body';
      const t = document.createElement('div'); t.className = 't'; t.textContent = '#' + r.id + '  ' + C.stampText(new Date(r.time));
      const s2 = document.createElement('div'); s2.textContent = [r.point && ('点 ' + r.point + (r.dist != null ? ' (' + C.fmtDist(r.dist) + ')' : '')), r.category].filter(Boolean).join(' / ');
      const m = document.createElement('div'); m.className = 'm'; m.textContent = r.memo || '';
      const pos = document.createElement('div'); pos.className = 'note';
      pos.textContent = r.lat != null ? r.lat.toFixed(7) + ', ' + r.lon.toFixed(7) + ' ±' + (r.acc != null ? r.acc.toFixed(2) : '?') + 'm' : '位置なし';
      const del = document.createElement('button'); del.className = 'btn danger'; del.type = 'button'; del.textContent = '削除'; del.style.minHeight = '36px'; del.style.marginTop = '6px';
      del.onclick = async () => { if (del.dataset.ok) { await tx('readwrite', s => s.delete(r.id)); loadRecs(); } else { del.dataset.ok = '1'; del.textContent = 'もう一度押すと削除'; setTimeout(() => { delete del.dataset.ok; del.textContent = '削除'; }, 3000); } };
      b.append(t, s2, m, pos, del); el.appendChild(b); box.appendChild(el);
    }
  }

  // ---------- 出力 ----------
  function withNames(recs) {
    return recs.map(r => Object.assign({}, r, { photoName: r.photo ? String(r.id).padStart(3, '0') + '_' + C.fileStamp(new Date(r.time)) + '.jpg' : '' }));
  }
  function download(name, blob) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  }
  const stampNow = () => C.fileStamp(new Date()).slice(0, 13);
  async function buildFiles(withPhotos) {
    const recs = withNames(st.recs), enc = new TextEncoder(), files = [];
    files.push({ name: 'records.csv', data: enc.encode(C.toCSV(recs)) });
    files.push({ name: 'records.gpx', data: enc.encode(C.toGPX(recs)) });
    if (withPhotos) for (const r of recs) if (r.photo) files.push({ name: 'photos/' + r.photoName, data: new Uint8Array(await r.photo.arrayBuffer()), date: new Date(r.time) });
    return files;
  }
  function needRecs() { if (!st.recs.length) { toast('記録がありません'); return false; } return true; }
  async function exportCSV() { if (!needRecs()) return; download('genchi_' + stampNow() + '.csv', new Blob([C.toCSV(withNames(st.recs))], { type: 'text/csv' })); }
  async function exportGPX() { if (!needRecs()) return; download('genchi_' + stampNow() + '.gpx', new Blob([C.toGPX(withNames(st.recs))], { type: 'application/gpx+xml' })); }
  async function exportZIP() {
    if (!needRecs()) return;
    toast('ZIPを作成中…');
    const zip = C.makeZip(await buildFiles(true));
    download('genchi_' + stampNow() + '.zip', new Blob([zip], { type: 'application/zip' }));
  }
  async function exportShare() {
    if (!needRecs()) return;
    try {
      const zip = new File([C.makeZip(await buildFiles(true))], 'genchi_' + stampNow() + '.zip', { type: 'application/zip' });
      if (navigator.canShare && navigator.canShare({ files: [zip] })) await navigator.share({ files: [zip], title: '現地確認記録' });
      else toast('この端末では共有できません。ZIPで保存してください');
    } catch (e) { if (e.name !== 'AbortError') toast('共有できません: ' + e.message); }
  }

  // ---------- 画面切替・初期化 ----------
  function showTab(name) {
    st.tab = name;
    for (const s of ['nav', 'rec', 'pts']) $('#tab-' + s).hidden = s !== name;
    document.querySelectorAll('nav button').forEach(b => { if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (name === 'pts') renderPointsList(true);
    if (name === 'rec') { fillPointSelect(); loadRecs(); }
    $('main').scrollTop = 0; schedule();
  }

  function init() {
    // 系番号の選択肢
    const z = $('#zone');
    for (let i = 1; i <= 19; i++) { const o = document.createElement('option'); o.value = i; o.textContent = i + '系 (' + ['', '長崎・鹿児島西部', '福岡・佐賀・熊本・大分・宮崎・鹿児島東部', '山口・島根・広島', '香川・愛媛・徳島・高知', '兵庫・鳥取・岡山', '京都・大阪・福井・滋賀・三重・奈良・和歌山', '石川・富山・岐阜・愛知', '新潟・長野・山梨・静岡', '東京・福島・栃木・茨城・埼玉・千葉・群馬・神奈川', '青森・秋田・山形・岩手・宮城', '北海道(小樽・函館・伊達・胆振・日高ほか)', '北海道(札幌・旭川・稚内ほか)', '北海道(網走・釧路・根室ほか)', '東京都(小笠原)', '沖縄(本島ほか)', '沖縄(先島)', '沖縄(大東)', '東京都(沖ノ鳥島)', '東京都(南鳥島)'][i] + ')'; z.appendChild(o); }
    z.value = st.zone; z.onchange = () => { st.zone = Number(z.value); ls.set('kn_zone', st.zone); };
    $('#thresh').value = st.thresh;
    $('#thresh').onchange = (e) => { const v = Number(e.target.value); if (v > 0) { st.thresh = v; ls.set('kn_thresh', v); } };
    $('#stamp').checked = st.stamp; $('#stamp').onchange = (e) => { st.stamp = e.target.checked; ls.set('kn_stamp', st.stamp); };

    document.querySelectorAll('nav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
    $('#prev').onclick = () => step(-1); $('#next').onclick = () => step(1); $('#near').onclick = pickNearest;
    $('#pfile').onchange = (e) => { const f = e.target.files[0]; if (f) importPoints(f); e.target.value = ''; };
    $('#photo').onchange = onPhoto; $('#rsave').onclick = saveRecord;
    $('#xcsv').onclick = exportCSV; $('#xgpx').onclick = exportGPX; $('#xzip').onclick = exportZIP; $('#xshare').onclick = exportShare;
    $('#sortname').onclick = () => { st.sortNear = false; renderPointsList(true); };
    $('#sortnear').onclick = () => { st.sortNear = true; renderPointsList(true); };
    let clr = 0;
    $('#pclear').onclick = () => {
      if (!clr) { clr = setTimeout(() => { clr = 0; $('#pclear').textContent = '点を全て消す'; }, 3000); $('#pclear').textContent = 'もう一度押すと消します'; return; }
      clearTimeout(clr); clr = 0; $('#pclear').textContent = '点を全て消す';
      st.points = []; st.target = -1; savePoints(); renderPointsList(true); fillPointSelect(); schedule();
    };
    $('#addpt').onclick = () => {
      if (!st.pos) { toast('GPSを待っています'); return; }
      const nm = $('#addname').value.trim() || ('現在地' + (st.points.length + 1));
      st.points.push({ name: nm, lat: st.pos.lat, lon: st.pos.lon }); savePoints(); $('#addname').value = '';
      renderPointsList(true); fillPointSelect(); toast('「' + nm + '」を登録しました');
    };
    // 入力途中の区分は残す
    const d = ls.get('kn_draft', null); if (d) $('#rcat').value = d.cat || '';
    $('#rcat').oninput = (e) => ls.set('kn_draft', { cat: e.target.value });

    // iPhone(Safari)は、方位センサーの利用に画面での許可が必要
    const cb = $('#compass');
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOS && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      cb.hidden = false;
      cb.onclick = async () => {
        try {
          const r = await DeviceOrientationEvent.requestPermission();
          if (r === 'granted') { cb.hidden = true; toast('方位センサーを許可しました'); }
          else toast('許可されませんでした。Safariの設定でモーションと方向へのアクセスを許可してください');
        } catch (e) { toast('方位センサーを使えません: ' + e.message); }
      };
    }
    window.addEventListener('deviceorientationabsolute', onOrient, true);
    window.addEventListener('deviceorientation', onOrient, true);
    window.addEventListener('resize', schedule);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
    fillPointSelect(); renderPointsList(true); loadRecs().catch(() => { });
    startGPS(); keepAwake();
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
    schedule();
  }
  init();
})();
