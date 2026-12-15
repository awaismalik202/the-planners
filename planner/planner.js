/* The Planners — Event Planner v2 (2D plan + 3D view). Plain JS, no build step.
   One shared state (S) drives the 2D SVG plan and the optional 3D view (view3d.js). */
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var STORE = 'tp-planner-v3', STATE_V = 3, LEGACY_KEYS = ['tp-planner-v2', 'tp-planner-v1', 'tp-planner'], PREF = 'tp-planner-view';
  /* ONE footprint table (data/footprints.json) read by 2D and 3D. Every size is an estimate until measured. These defaults apply if the file cannot be loaded. */
  var FP = { estimated: true, heights: { hall: 4.0, marquee: 4.5, min_clearance: 2.4 }, stage: { length: 12, depth: 4.8, corporate_length: 7.2, corporate_depth: 2.4, deck_w: 1.2, deck_d: 2.4 }, tables: {}, items: {} };
  var EVENTS = [
    { id: 'mehndi', label: 'Mehndi', dance: 8, style: 'round', form: 'engagement-mehndi-walima' },
    { id: 'barat', label: 'Barat', dance: 0, style: 'round', form: 'wedding' },
    { id: 'walima', label: 'Walima', dance: 0, style: 'round', form: 'engagement-mehndi-walima' },
    { id: 'corporate', label: 'Corporate', dance: 0, style: 'long', form: 'corporate' },
    { id: 'other', label: 'Other', dance: 6, style: 'round', form: 'other' }
  ];
  var VENUES = [
    { id: 'hall-s', label: 'Banquet hall (30 × 20 m)', w: 30, h: 20, type: 'hall' },
    { id: 'hall-m', label: 'Banquet hall (36 × 24 m)', w: 36, h: 24, type: 'hall' },
    { id: 'marquee-l', label: 'Marquee (45 × 30 m)', w: 45, h: 30, type: 'marquee' },
    { id: 'marquee-xl', label: 'Large marquee (60 × 36 m)', w: 60, h: 36, type: 'marquee' }
  ];
  var STYLES = [
    { id: 'round', label: 'Round (10 seats)' },
    { id: 'long', label: 'Long banquet (16 seats)' }
  ];
  var ROUND_R = 0.9, LONG_W = 4.8, LONG_D = 0.9;
  var CAT_COLORS = { 'stage-designs': '#3D4A3A', 'panels-drapery': '#c98b9b', 'chandeliers': '#E8C66A', 'shamadan-glass': '#9ec3cf', 'candle-stands-lanterns': '#d9a441', 'lighting-props': '#e0b34a', 'tables': '#9a7b55', 'racks-stands': '#8a6a45', 'vases-pots': '#6f8fa8', 'candy-jars': '#d7a1b0', 'florals-foliage': '#7ea36b' };
  var REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  var catalog = null, prices = null, bySlug = {}, S = null, activeCat = null;
  var sel = null, snapOn = true, hist = [], hi = -1, listeners = [], uidn = 0, view3 = null, view3Promise = null, viewMode = '2d', cardSig = '';
  var $ = function (id) { return document.getElementById(id); };
  var P = window.Planner = { REDUCED: REDUCED, ROUND_R: ROUND_R, LONG_W: LONG_W, LONG_D: LONG_D };

  function uid(p) { return p + Date.now().toString(36) + (uidn++).toString(36); }
  function rnd(n, s) { s = s || 0.25; return Math.round(n / s) * s; }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function normA(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a <= -Math.PI) a += 2 * Math.PI; return a; }
  function announce(t) { $('announce').textContent = ''; setTimeout(function () { $('announce').textContent = t; }, 30); }
  function venue() { return VENUES.filter(function (v) { return v.id === S.venue; })[0] || VENUES[1]; }
  function evt() { return EVENTS.filter(function (v) { return v.id === S.event; })[0]; }
  function chairCount(type) { return type === 'long' ? 16 : 10; }
  function defaults() { return { v: STATE_V, event: 'mehndi', guests: 250, venue: 'hall-m', style: 'round', stagePos: 'top', dance: 8, stage: null, danceRect: null, tables: [], chairs: [], props: [], stageDesign: null }; }
  function save() { if (P.noSave) return; try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {} }
  /* Saves from older builds (state v1/v2, or the older storage keys) are upgraded in place. The stage is re-placed when its size changed. */
  function migrate(o) {
    if (!o || typeof o !== 'object' || !o.stage || typeof o.stage.x !== 'number' || typeof o.stage.w !== 'number') return null;
    var base = defaults(), r = {}, k; for (k in base) r[k] = o[k] !== undefined ? o[k] : base[k];
    if (!EVENTS.some(function (e) { return e.id === r.event; })) r.event = 'mehndi';
    if (!VENUES.some(function (v) { return v.id === r.venue; })) r.venue = 'hall-m';
    r.guests = clamp(+r.guests || 250, 20, 1000);
    var legacyRect = function (q) { return q && q.rot === undefined && q.cx === undefined; };
    function rect(q) { if (!q) return null; return { x: +q.x || 0, y: +q.y || 0, w: +q.w || 1, h: +q.h || 1, rot: +q.rot || 0 }; }
    r.stage = rect(o.stage); r.danceRect = rect(o.danceRect);
    if (legacyRect(o.stage)) { r.stage.x += r.stage.w / 2; r.stage.y += r.stage.h / 2; r._restage = true; }
    if (legacyRect(o.danceRect) && r.danceRect) { r.danceRect.x += r.danceRect.w / 2; r.danceRect.y += r.danceRect.h / 2; }
    var d = dimsFor(r.event); if (Math.abs(r.stage.h - d.D) > 0.01 || Math.abs(r.stage.w - d.L) > 0.01) r._restage = true;
    r.tables = (o.tables || []).map(function (t) { return { id: t.id || uid('t'), type: t.type === 'long' ? 'long' : 'round', x: +t.x || 0, y: +t.y || 0, rot: +t.rot || 0, gone: Array.isArray(t.gone) ? t.gone : [] }; });
    r.chairs = (o.chairs || []).map(function (c) { return { id: c.id || uid('c'), x: +c.x || 0, y: +c.y || 0, rot: +c.rot || 0 }; });
    r.props = (o.props || []).map(function (p) { return { id: p.id || uid('p'), slug: p.slug || p.code, x: +p.x || 0, y: +p.y || 0, rot: +p.rot || 0 }; }).filter(function (p) { return p.slug; });
    r.v = STATE_V; return r;
  }
  function load() {
    if (P.noSave) return null;
    var keys = [STORE].concat(LEGACY_KEYS);
    for (var i = 0; i < keys.length; i++) {
      try { var raw = localStorage.getItem(keys[i]); if (!raw) continue; var o = JSON.parse(raw); if (o && o.v === STATE_V && keys[i] === STORE && o.stage) return o; var m = migrate(o); if (m) return m; } catch (e) {}
    }
    return null;
  }

  // ---------- events / history ----------
  P.on = function (fn) { listeners.push(fn); };
  function emit(kind) { listeners.forEach(function (fn) { try { fn(kind); } catch (e) { console.error(e); } }); }
  function pushHist() {
    var snap = JSON.stringify(S); if (hist[hi] === snap) return;
    hist = hist.slice(0, hi + 1); hist.push(snap); if (hist.length > 60) hist.shift(); hi = hist.length - 1; updateUndo();
  }
  function updateUndo() { $('undo').disabled = hi <= 0; $('redo').disabled = hi >= hist.length - 1; }
  function restore(i) {
    hi = i; clashDirty = true; S = JSON.parse(hist[hi]); sel = null; save(); syncControls(); renderAll(); emit('restore'); updateUndo();
  }
  P.undo = function () { if (hi > 0) { restore(hi - 1); announce('Undone'); } };
  P.redo = function () { if (hi < hist.length - 1) { restore(hi + 1); announce('Redone'); } };
  function is2D() { return viewMode === '2d'; }
  var clashRaf = 0;
  function refresh(live) {
    clashDirty = true;
    if (!live) { save(); pushHist(); }
    if (is2D()) render2D(); else updateSel2D();
    renderStats(); if (live) { if (!clashRaf) clashRaf = requestAnimationFrame(function () { clashRaf = 0; updateClashWarn(); }); } else updateClashWarn(); updateSelbar();
    if (!live) { renderSummary(); var sig = cardSignature(); if (sig !== cardSig) { renderCards(); } }
    emit(live ? 'live' : 'change');
  }
  P.commit = function () { refresh(false); };
  P.live = function () { refresh(true); };
  function cardSignature() { var c = {}; S.props.forEach(function (p) { c[p.slug] = (c[p.slug] || 0) + 1; }); return JSON.stringify(c) + '|' + S.stageDesign; }

  // ---------- geometry ----------
  function dimsFor(ev) { var st = FP.stage; return ev === 'corporate' ? { L: st.corporate_length, D: st.corporate_depth } : { L: st.length, D: st.depth }; }
  function stageDims() { return dimsFor(S.event); }
  var FP_DEFAULT = { w: 0.5, d: 0.5, h: 0.8, mount: 'floor' };
  P.footprint = function (slug) { return FP.items[slug] || FP_DEFAULT; };
  P.trussHeight = function (type) { return (FP.heights && FP.heights[type === 'marquee' ? 'marquee' : 'hall']) || (type === 'marquee' ? 4.5 : 4.0); };
  P.config = function () { return FP; };
  P.sizeNote = function (s) { var o = ent(s); if (!o || s.kind !== 'prop') return ''; var f = P.footprint(o.slug), n = function (v) { return (Math.round(v * 100) / 100).toString(); }; return 'About ' + n(f.w) + ' × ' + n(f.d) + ' m' + (f.mount === 'hanging' || f.mount === 'ceiling-truss' ? ', hangs ' + n(f.h) + ' m' : ', ' + n(f.h) + ' m high') + ' (estimated).'; };
  function front(rot) { return { x: -Math.sin(rot), y: Math.cos(rot) }; }
  function placeStage() {
    var v = venue(), d = stageDims(), m = 0.5;
    if (S.stagePos === 'left') S.stage = { x: m + d.D / 2, y: v.h / 2, w: d.L, h: d.D, rot: -Math.PI / 2 };
    else if (S.stagePos === 'right') S.stage = { x: v.w - m - d.D / 2, y: v.h / 2, w: d.L, h: d.D, rot: Math.PI / 2 };
    else S.stage = { x: v.w / 2, y: m + d.D / 2, w: d.L, h: d.D, rot: 0 };
  }
  function placeDance() {
    if (!+S.dance) { S.danceRect = null; return; }
    var d = +S.dance, st = S.stage, f = front(st.rot), off = st.h / 2 + 1.5 + d / 2;
    S.danceRect = { x: st.x + f.x * off, y: st.y + f.y * off, w: d, h: d, rot: 0 };
  }
  function halfExt(kind, o) {
    var hw, hh, c, s;
    if (kind === 'stage' || kind === 'dance') { hw = o.w / 2; hh = o.h / 2; }
    else if (kind === 'table') { if (o.type === 'long') { hw = LONG_W / 2 + 0.6; hh = LONG_D / 2 + 0.7; } else { hw = hh = ROUND_R + 0.6; } }
    else if (kind === 'chair' || kind === 'tchair') { hw = hh = 0.3; }
    else { var f = P.footprint(o.slug); hw = Math.max(f.w, 0.3) / 2; hh = Math.max(f.d, 0.3) / 2; }
    c = Math.abs(Math.cos(o.rot || 0)); s = Math.abs(Math.sin(o.rot || 0));
    return { x: c * hw + s * hh, y: s * hw + c * hh, hw: hw, hh: hh };
  }
  function obb(kind, o) {
    if (kind === 'table') return o.type === 'long' ? { cx: o.x, cy: o.y, hw: LONG_W / 2 + 0.6, hh: LONG_D / 2 + 0.7, rot: o.rot || 0 } : { cx: o.x, cy: o.y, hw: ROUND_R + 0.5, hh: ROUND_R + 0.5, rot: 0 };
    return { cx: o.x, cy: o.y, hw: o.w / 2, hh: o.h / 2, rot: o.rot || 0 };
  }
  function satOverlap(a, b, shrink) {
    function corners(o) { var c = Math.cos(o.rot), s = Math.sin(o.rot), hw = o.hw - shrink, hh = o.hh - shrink, r = []; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) { var lx = q[0] * hw, ly = q[1] * hh; r.push([o.cx + lx * c - ly * s, o.cy + lx * s + ly * c]); }); return r; }
    var ca = corners(a), cb = corners(b), axes = [[Math.cos(a.rot), Math.sin(a.rot)], [-Math.sin(a.rot), Math.cos(a.rot)], [Math.cos(b.rot), Math.sin(b.rot)], [-Math.sin(b.rot), Math.cos(b.rot)]];
    for (var i = 0; i < 4; i++) {
      var ax = axes[i], mn1 = 1e9, mx1 = -1e9, mn2 = 1e9, mx2 = -1e9;
      ca.forEach(function (p) { var d = p[0] * ax[0] + p[1] * ax[1]; mn1 = Math.min(mn1, d); mx1 = Math.max(mx1, d); });
      cb.forEach(function (p) { var d = p[0] * ax[0] + p[1] * ax[1]; mn2 = Math.min(mn2, d); mx2 = Math.max(mx2, d); });
      if (mx1 <= mn2 || mx2 <= mn1) return false;
    }
    return true;
  }
  var clashDirty = true, clashCache = { ids: {}, count: 0 };
  P.clashes = function () {
    if (!clashDirty) return clashCache; clashDirty = false;
    var ids = {}, n = 0, st = obb('stage', S.stage), dn = S.danceRect ? obb('dance', S.danceRect) : null, CELL = 6, grid = {}, tb = S.tables.map(function (t) { return obb('table', t); });
    S.tables.forEach(function (t, i) { var k = Math.floor(t.x / CELL) + ',' + Math.floor(t.y / CELL); (grid[k] = grid[k] || []).push(i); });
    S.tables.forEach(function (t, i) {
      var bad = satOverlap(tb[i], st, 0.2) || (dn && satOverlap(tb[i], dn, 0.2)), cx = Math.floor(t.x / CELL), cy = Math.floor(t.y / CELL);
      for (var dx = -1; dx <= 1 && !bad; dx++) for (var dy = -1; dy <= 1 && !bad; dy++) { var cell = grid[(cx + dx) + ',' + (cy + dy)]; if (!cell) continue; for (var q = 0; q < cell.length; q++) { var j = cell[q]; if (j !== i && satOverlap(tb[i], tb[j], 0.25)) { bad = true; break; } } }
      if (bad) { ids[t.id] = true; n++; }
    });
    clashCache = { ids: ids, count: n }; return clashCache;
  };
  P.boxes = function () {
    var b = S.tables.map(function (t) { var o = obb('table', t); o.kind = 'table'; return o; });
    var s = obb('stage', S.stage); s.kind = 'stage'; b.push(s); return b;
  };
  function updateClashWarn() {
    var w = $('fit-warn'), c = P.clashes();
    if (c.count) { w.hidden = false; w.textContent = c.count + ' table' + (c.count > 1 ? 's overlap' : ' overlaps') + ' the stage, dance floor or another table (shown in red). Move ' + (c.count > 1 ? 'them' : 'it') + ' apart.'; }
    else if (!w.getAttribute('data-fit')) w.hidden = true;
    else { w.hidden = false; w.textContent = w.getAttribute('data-fit'); }
  }
  function setFitWarn(text) { var w = $('fit-warn'); if (text) { w.setAttribute('data-fit', text); } else w.removeAttribute('data-fit'); }

  function autoArrange() {
    var v = venue(), seats = chairCount(S.style), need = Math.ceil(S.guests / seats);
    var px = S.style === 'long' ? 6.4 : 3.3, py = S.style === 'long' ? 3.4 : 3.3, cand = [], m = 1.2;
    function aabb(kind, o) { var e = halfExt(kind, o); return { x: o.x - e.x, y: o.y - e.y, w: 2 * e.x, h: 2 * e.y }; }
    var blocks = [aabb('stage', S.stage), S.danceRect ? aabb('dance', S.danceRect) : null, { x: v.w / 2 - 2.5, y: v.h - 2.5, w: 5, h: 2.5 }].filter(Boolean);
    function ov(a, b, pad) { return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y; }
    for (var y = m + py / 2; y <= v.h - m - py / 2 + 0.01; y += py) for (var x = m + px / 2; x <= v.w - m - px / 2 + 0.01; x += px) {
      var t = { type: S.style, x: x, y: y, rot: 0 }, e = halfExt('table', t), b = { x: x - e.x, y: y - e.y, w: 2 * e.x, h: 2 * e.y }, ok = true;
      for (var i = 0; i < blocks.length; i++) if (ov(b, blocks[i], 0.6)) { ok = false; break; }
      if (ok) cand.push(t);
    }
    cand.sort(function (a, b) { return Math.hypot(a.x - S.stage.x, a.y - S.stage.y) - Math.hypot(b.x - S.stage.x, b.y - S.stage.y); });
    S.tables = cand.slice(0, need).map(function (t) { return { id: uid('t'), type: t.type, x: rnd(t.x), y: rnd(t.y), rot: 0, gone: [] }; });
    setFitWarn(cand.length < need ? 'This venue fits about ' + cand.length + ' ' + (S.style === 'long' ? 'long' : 'round') + ' tables (' + cand.length * seats + ' seats) with this layout. Try a larger venue, a smaller dance floor or ' + (S.style === 'long' ? 'round' : 'long') + ' tables.' : '');
  }

  // chairs
  function chairLocal(t, i) {
    if (t.type === 'long') { var k = i % 8, side = i < 8 ? -1 : 1; return { x: -LONG_W / 2 + 0.3 + k * 0.6, y: side * (LONG_D / 2 + 0.32), rot: side < 0 ? 0 : Math.PI }; }
    var a = i / 10 * Math.PI * 2; return { x: Math.cos(a) * (ROUND_R + 0.32), y: Math.sin(a) * (ROUND_R + 0.32), rot: a + Math.PI / 2 };
  }
  function chairWorld(t, i) {
    var l = chairLocal(t, i), c = Math.cos(t.rot || 0), s = Math.sin(t.rot || 0);
    return { x: t.x + l.x * c - l.y * s, y: t.y + l.x * s + l.y * c, rot: l.rot + (t.rot || 0) };
  }
  P.chairLocal = chairLocal; P.chairWorld = chairWorld; P.chairCount = chairCount;
  function seatsTotal() { return S.tables.reduce(function (n, t) { return n + chairCount(t.type) - t.gone.length; }, 0) + S.chairs.length; }

  // ---------- selection & entity ops ----------
  function findTable(id) { for (var i = 0; i < S.tables.length; i++) if (S.tables[i].id === id) return S.tables[i]; return null; }
  function ent(s) {
    if (!s) return null;
    if (s.kind === 'stage') return S.stage;
    if (s.kind === 'dance') return S.danceRect;
    if (s.kind === 'table') return findTable(s.id);
    if (s.kind === 'prop') return S.props.filter(function (p) { return p.id === s.id; })[0] || null;
    if (s.kind === 'chair') return S.chairs.filter(function (p) { return p.id === s.id; })[0] || null;
    if (s.kind === 'tchair') { var q = s.id.split(':'), t = findTable(q[0]); if (!t || t.gone.indexOf(+q[1]) >= 0) return null; return chairWorld(t, +q[1]); }
    return null;
  }
  P.ent = ent;
  P.getSel = function () { return sel; };
  P.setSel = function (s) { sel = s && ent(s) ? { kind: s.kind, id: s.id } : null; updateSel2D(); updateSelbar(); emit('select'); };
  P.label = function (s) {
    if (!s) return '';
    if (s.kind === 'stage') return 'Stage'; if (s.kind === 'dance') return 'Dance floor';
    if (s.kind === 'table') { var t = findTable(s.id); return (t && t.type === 'long' ? 'Long table ' : 'Round table ') + (S.tables.indexOf(t) + 1); }
    if (s.kind === 'prop') { var p = ent(s); return p ? bySlug[p.slug].name : ''; }
    return 'Chair';
  };
  P.info = function (s) {
    var o = ent(s); if (!o) return null;
    var k = s.kind === 'tchair' ? 'chair' : s.kind, e = halfExt(k, o);
    return { x: o.x, y: o.y, rot: o.rot || 0, hw: e.hw, hh: e.hh, ex: e.x, ey: e.y, kind: s.kind, canDup: s.kind !== 'stage' && s.kind !== 'dance', canDel: s.kind !== 'stage' };
  };
  P.detachChair = function (s) {
    var q = s.id.split(':'), t = findTable(q[0]); if (!t) return s;
    var w = chairWorld(t, +q[1]), c = { id: uid('c'), x: w.x, y: w.y, rot: w.rot };
    t.gone.push(+q[1]); S.chairs.push(c); sel = { kind: 'chair', id: c.id }; refresh(true); emit('select'); return sel;
  };
  function limits(kind, o) { var v = venue(), e = halfExt(kind === 'tchair' ? 'chair' : kind, o); return { x0: Math.min(e.x, v.w / 2), x1: Math.max(v.w - e.x, v.w / 2), y0: Math.min(e.y, v.h / 2), y1: Math.max(v.h - e.y, v.h / 2) }; }
  P.setPos = function (s, x, y, live) {
    if (s.kind === 'tchair') s = P.detachChair(s);
    var o = ent(s); if (!o) return s;
    if (snapOn) { x = rnd(x); y = rnd(y); }
    var l = limits(s.kind, o); o.x = clamp(x, l.x0, l.x1); o.y = clamp(y, l.y0, l.y1);
    if (s.kind === 'dance' || s.kind === 'stage') { /* stage moved by hand: dance floor stays where the client put it */ }
    refresh(true); if (live === false) refresh(false); return s;
  };
  /* opts.noSnap: fine rotation bypasses the 15-degree snap (snap toggle otherwise honoured, as before). */
  P.setRot = function (s, rot, live, opts) {
    if (s.kind === 'tchair') s = P.detachChair(s);
    var o = ent(s); if (!o) return s;
    if (snapOn && !(opts && opts.noSnap)) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12);
    o.rot = normA(rot); var l = limits(s.kind, o); o.x = clamp(o.x, l.x0, l.x1); o.y = clamp(o.y, l.y0, l.y1);
    refresh(true); if (live === false) refresh(false); return s;
  };
  P.rotateBy = function (s, d) {
    if (!s) return; if (s.kind === 'tchair') s = P.detachChair(s);
    var o = ent(s); if (!o) return; var was = snapOn; snapOn = false; P.setRot(s, (o.rot || 0) + d, false); snapOn = was; announce(P.label(s) + ' rotated');
  };
  P.nudge = function (s, dx, dy) { var o = ent(s); if (!o) return; var was = snapOn; snapOn = false; P.setPos(s, o.x + dx, o.y + dy, false); snapOn = was; };
  P.duplicate = function (s) {
    var o = ent(s); if (!o || s.kind === 'stage' || s.kind === 'dance') return null; var n;
    if (s.kind === 'table') { n = { id: uid('t'), type: o.type, x: o.x + 1.5, y: o.y + 1.5, rot: o.rot, gone: [] }; S.tables.push(n); sel = { kind: 'table', id: n.id }; }
    else if (s.kind === 'prop') { n = { id: uid('p'), slug: o.slug, x: o.x + Math.max(0.8, P.footprint(o.slug).w + 0.3), y: o.y + 0.8, rot: o.rot }; S.props.push(n); sel = { kind: 'prop', id: n.id }; }
    else { n = { id: uid('c'), x: o.x + 0.6, y: o.y + 0.6, rot: o.rot }; S.chairs.push(n); sel = { kind: 'chair', id: n.id }; }
    var l = limits(sel.kind, n); n.x = clamp(n.x, l.x0, l.x1); n.y = clamp(n.y, l.y0, l.y1);
    refresh(false); emit('select'); announce('Duplicated'); return sel;
  };
  P.remove = function (s) {
    if (!s) return; var o = ent(s); if (!o) return; var name = P.label(s);
    if (s.kind === 'stage') { announce('The stage can be moved but not removed'); return; }
    if (s.kind === 'dance') { S.dance = 0; S.danceRect = null; $('dance').value = '0'; }
    else if (s.kind === 'table') S.tables = S.tables.filter(function (t) { return t.id !== s.id; });
    else if (s.kind === 'prop') S.props = S.props.filter(function (t) { return t.id !== s.id; });
    else if (s.kind === 'chair') S.chairs = S.chairs.filter(function (t) { return t.id !== s.id; });
    else if (s.kind === 'tchair') { var q = s.id.split(':'); findTable(q[0]).gone.push(+q[1]); }
    sel = null; refresh(false); emit('select'); announce(name + ' removed');
  };
  P.addProp = function (code, x, y) {
    var it = bySlug[code]; if (!it) return null;
    if (x == null) { var sp = P.spawnPoint ? P.spawnPoint() : null, v = venue(); var n = S.props.length; x = sp ? sp.x : v.w / 2 + (n % 5 - 2) * 1.2; y = sp ? sp.y : v.h * 0.62 + Math.floor(n / 5) * 1.2; }
    var p = { id: uid('p'), slug: code, x: 0, y: 0, rot: 0 }; S.props.push(p);
    var l = limits('prop', p); p.x = clamp(snapOn ? rnd(x) : x, l.x0, l.x1); p.y = clamp(snapOn ? rnd(y) : y, l.y0, l.y1);
    sel = { kind: 'prop', id: p.id }; refresh(false); emit('select'); announce(it.name + ' added to the plan'); return sel;
  };
  P.addTable = function (type, x, y) {
    var v = venue(), t = { id: uid('t'), type: type || S.style, x: x == null ? v.w / 2 : x, y: y == null ? v.h - 4 : y, rot: 0, gone: [] };
    var l = limits('table', t); t.x = clamp(rnd(t.x), l.x0, l.x1); t.y = clamp(rnd(t.y), l.y0, l.y1);
    S.tables.push(t); sel = { kind: 'table', id: t.id }; refresh(false); emit('select'); announce('Table added. Drag it into place.'); return sel;
  };
  P.addChair = function (x, y) {
    var v = venue(), c = { id: uid('c'), x: x == null ? v.w / 2 : x, y: y == null ? v.h - 3 : y, rot: Math.PI };
    S.chairs.push(c); sel = { kind: 'chair', id: c.id }; refresh(false); emit('select'); announce('Chair added'); return sel;
  };
  P.state = function () { return S; };
  P.announce = announce; // live-region announcement for interact.js (select, rotate-to-angle, camera presets)
  P.venue = venue; P.evt = evt; P.catalog = function () { return catalog; }; P.bySlug = bySlug; P.snap = function () { return snapOn; };
  P.guestBand = guestBand;

  // ---------- 2D SVG ----------
  var svg, gObjs, gSel;
  function el(name, attrs, parent) { var n = document.createElementNS(SVGNS, name); for (var k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.appendChild(n); return n; }
  function deg(r) { return (r || 0) * 180 / Math.PI; }
  function render2D() {
    var v = venue(), pad = 1.5, host = $('plan'); host.innerHTML = '';
    svg = el('svg', { viewBox: (-pad) + ' ' + (-pad) + ' ' + (v.w + 2 * pad) + ' ' + (v.h + 2 * pad + 1.2), role: 'group', 'aria-label': 'Floor plan of ' + v.label + '. Tab to an item, then use arrow keys to move it, Q and E to rotate it, Delete to remove it.', 'font-family': 'Inter, Arial, sans-serif' }, host);
    el('rect', { x: -pad, y: -pad, width: v.w + 2 * pad, height: v.h + 2 * pad + 1.2, fill: '#FFFCFA' }, svg);
    var defs = el('defs', {}, svg), pat = el('pattern', { id: 'grid', width: 2, height: 2, patternUnits: 'userSpaceOnUse' }, defs);
    el('path', { d: 'M2 0H0V2', fill: 'none', stroke: '#E5DDD0', 'stroke-width': 0.04 }, pat);
    el('rect', { x: 0, y: 0, width: v.w, height: v.h, fill: '#F7F3ED' }, svg);
    el('rect', { x: 0, y: 0, width: v.w, height: v.h, fill: 'url(#grid)', stroke: '#6B6560', 'stroke-width': 0.2 }, svg);
    el('rect', { x: v.w / 2 - 2.5, y: v.h - 0.15, width: 5, height: 0.3, fill: '#6B6560' }, svg);
    el('text', { x: v.w / 2, y: v.h + 0.9, 'text-anchor': 'middle', 'font-size': 0.7, fill: '#6B6560' }, svg).textContent = 'Entrance';
    el('text', { x: 0, y: v.h + 0.9, 'font-size': 0.6, fill: '#6B6560' }, svg).textContent = v.w + ' m × ' + v.h + ' m';
    var clash = P.clashes().ids;
    if (S.danceRect) {
      var d = S.danceRect, gd = dragG('dance', null, 'Dance floor, ' + S.dance + ' by ' + S.dance + ' metres');
      var gr = el('g', { transform: 'rotate(' + deg(d.rot) + ' ' + d.x + ' ' + d.y + ')' }, gd);
      el('rect', { class: 'hit', x: d.x - d.w / 2, y: d.y - d.h / 2, width: d.w, height: d.h, fill: '#C4A574', 'fill-opacity': 0.55, stroke: '#B8A584', 'stroke-width': 0.08 }, gr);
      for (var i = 1; i < d.w; i++) el('line', { x1: d.x - d.w / 2 + i, y1: d.y - d.h / 2, x2: d.x - d.w / 2 + i, y2: d.y + d.h / 2, stroke: '#FFFCFA', 'stroke-width': 0.03, 'pointer-events': 'none' }, gr);
      el('text', { x: d.x, y: d.y + 0.25, 'text-anchor': 'middle', 'font-size': 0.7, fill: '#1C1917', 'pointer-events': 'none' }, gd).textContent = 'Dance floor';
    }
    var s = S.stage, gs = dragG('stage', null, 'Stage' + (S.stageDesign ? ', ' + bySlug[S.stageDesign].name : ''));
    var gsr = el('g', { transform: 'rotate(' + deg(s.rot) + ' ' + s.x + ' ' + s.y + ')' }, gs);
    el('rect', { class: 'hit', x: s.x - s.w / 2, y: s.y - s.h / 2, width: s.w, height: s.h, rx: 0.2, fill: '#3D4A3A', stroke: '#2f392d', 'stroke-width': 0.08 }, gsr);
    el('rect', { x: s.x - s.w / 2, y: s.y + s.h / 2 - 0.2, width: s.w, height: 0.2, fill: '#C4A574', 'pointer-events': 'none' }, gsr);
    el('text', { x: s.x, y: s.y + 0.1, 'text-anchor': 'middle', 'font-size': 0.75, fill: '#FFFCFA', 'pointer-events': 'none' }, gs).textContent = 'Stage';
    if (S.stageDesign) el('text', { x: s.x, y: s.y + 0.95, 'text-anchor': 'middle', 'font-size': 0.5, fill: '#E8DDD0', 'pointer-events': 'none' }, gs).textContent = bySlug[S.stageDesign].name;
    gObjs = el('g', {}, svg);
    S.tables.forEach(function (t, i) { drawTable(t, i, clash[t.id]); });
    S.chairs.forEach(function (c) {
      var g = dragG('chair', c.id, 'Chair. Arrow keys move it, Delete removes it.', gObjs);
      var gr2 = el('g', { transform: 'rotate(' + deg(c.rot) + ' ' + c.x + ' ' + c.y + ')' }, g);
      el('circle', { class: 'hit', cx: c.x, cy: c.y, r: 0.26, fill: '#D4C4A8', stroke: '#B8A584', 'stroke-width': 0.06 }, gr2);
      el('line', { x1: c.x - 0.2, y1: c.y - 0.26, x2: c.x + 0.2, y2: c.y - 0.26, stroke: '#8a7650', 'stroke-width': 0.08, 'pointer-events': 'none' }, gr2);
    });
    S.props.forEach(function (p) {
      var it = bySlug[p.slug], g = dragG('prop', p.id, it.name + '. Arrow keys move it, Q and E rotate it, Delete removes it.', gObjs), col = CAT_COLORS[it.category] || '#C4A574';
      var fp = P.footprint(p.slug), pw = Math.max(fp.w, 0.3), pd = Math.max(fp.d, 0.3), rt = 'rotate(' + deg(p.rot) + ' ' + p.x + ' ' + p.y + ')', hang = fp.mount === 'hanging' || fp.mount === 'ceiling-truss', boxy = it.category === 'panels-drapery' || it.category === 'racks-stands' || it.category === 'tables' || fp.w / fp.d > 1.6 || fp.d / fp.w > 1.6;
      el('rect', { class: 'hit', x: p.x - Math.max(pw, 0.7) / 2, y: p.y - Math.max(pd, 0.7) / 2, width: Math.max(pw, 0.7), height: Math.max(pd, 0.7), fill: 'transparent', transform: rt }, g);
      el('rect', { x: p.x - pw / 2, y: p.y - pd / 2, width: pw, height: pd, rx: boxy ? 0.05 : Math.min(pw, pd) / 2, fill: col, 'fill-opacity': hang ? 0.55 : 1, stroke: hang ? '#a8862e' : '#1C1917', 'stroke-opacity': hang ? 1 : 0.5, 'stroke-width': 0.05, 'stroke-dasharray': hang ? '0.18 0.12' : null, transform: rt, 'pointer-events': 'none' }, g);
      el('line', { x1: p.x, y1: p.y, x2: p.x, y2: p.y + pd / 2, stroke: '#1C1917', 'stroke-opacity': 0.6, 'stroke-width': 0.06, transform: rt, 'pointer-events': 'none' }, g);
    });
    gSel = el('g', { 'pointer-events': 'none', class: 'sel-ring' }, svg);
    updateSel2D();
  }
  function dragG(kind, id, label, parent) {
    var g = el('g', { 'data-drag': kind, tabindex: 0, role: 'button', 'aria-label': label + (kind === 'stage' || kind === 'dance' ? ' Arrow keys move it, Q and E rotate it.' : '') }, parent || svg);
    if (id) g.setAttribute('data-id', id); return g;
  }
  function drawTable(t, i, bad) {
    var g = dragG('table', t.id, (t.type === 'long' ? 'Long table ' : 'Round table ') + (i + 1) + ', ' + (chairCount(t.type) - t.gone.length) + ' seats. Arrow keys move it, Q and E rotate it, Delete removes it.', gObjs);
    var gr = el('g', { transform: 'rotate(' + deg(t.rot) + ' ' + t.x + ' ' + t.y + ')' }, g);
    var chair = { fill: '#D4C4A8', stroke: '#B8A584', 'stroke-width': 0.04, 'pointer-events': 'none' };
    for (var k = 0; k < chairCount(t.type); k++) {
      if (t.gone.indexOf(k) >= 0) continue; var l = chairLocal(t, k);
      el('circle', Object.assign({ cx: t.x + l.x, cy: t.y + l.y, r: 0.22 }, chair), gr);
    }
    var stroke = bad ? '#b3261e' : '#B8A584', sw = bad ? 0.15 : 0.08;
    if (t.type === 'long') el('rect', { class: 'hit', x: t.x - LONG_W / 2, y: t.y - LONG_D / 2, width: LONG_W, height: LONG_D, rx: 0.1, fill: '#FFFFFF', stroke: stroke, 'stroke-width': sw }, gr);
    else el('circle', { class: 'hit', cx: t.x, cy: t.y, r: ROUND_R, fill: '#FFFFFF', stroke: stroke, 'stroke-width': sw }, gr);
    el('text', { x: t.x, y: t.y + 0.2, 'text-anchor': 'middle', 'font-size': 0.55, fill: '#6B6560', 'pointer-events': 'none' }, g).textContent = String(i + 1);
  }
  function updateSel2D() {
    if (!gSel) return; gSel.innerHTML = ''; var i = sel && P.info(sel); if (!i || !is2D()) return;
    el('rect', { x: i.x - i.ex - 0.1, y: i.y - i.ey - 0.1, width: 2 * i.ex + 0.2, height: 2 * i.ey + 0.2, rx: 0.3, fill: 'none', stroke: '#3D4A3A', 'stroke-width': 0.14, 'stroke-dasharray': '0.5 0.3' }, gSel);
  }
  function svgPoint(e) { var p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); }
  var drag2 = null;
  function on2DDown(e) {
    var g = e.target.closest && e.target.closest('[data-drag]'); if (!g) { if (e.target.closest('svg')) { P.setSel(null); } return; }
    e.preventDefault(); var s = { kind: g.getAttribute('data-drag'), id: g.getAttribute('data-id') || g.getAttribute('data-drag') }; P.setSel(s);
    var o = ent(s), p = svgPoint(e); if (!o) return;
    drag2 = { s: s, dx: p.x - o.x, dy: p.y - o.y, moved: false }; try { $('plan').setPointerCapture(e.pointerId); } catch (er) {}
  }
  function on2DMove(e) { if (!drag2) return; var p = svgPoint(e); drag2.moved = true; P.setPos(drag2.s, p.x - drag2.dx, p.y - drag2.dy, true); }
  function on2DUp() { if (!drag2) return; var m = drag2.moved, s = drag2.s; drag2 = null; if (m) { refresh(false); var n = $('plan').querySelector('[data-drag="' + s.kind + '"]' + (s.kind === 'stage' || s.kind === 'dance' ? '' : '[data-id="' + s.id + '"]')); } }

  // ---------- keyboard (shared by 2D and 3D) ----------
  function inField(t) { return t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable || (t.closest && t.closest('dialog'))); }
  document.addEventListener('keydown', function (e) {
    if (inField(e.target) || e.altKey) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); e.shiftKey ? P.redo() : P.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); P.redo(); return; }
    if (e.ctrlKey || e.metaKey || P.keysCaptured) return;
    var wrap = $('plan-wrap'), a = document.activeElement, inPlan = a === document.body || (wrap && wrap.contains(a)); if (!inPlan || !sel) return;
    var k = e.key.toLowerCase(), step = e.shiftKey ? 2 : 0.5;
    if (k === 'q') { e.preventDefault(); P.rotateBy(sel, -Math.PI / 12); }
    else if (k === 'e') { e.preventDefault(); P.rotateBy(sel, Math.PI / 12); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { if (a.closest && a.closest('button') && a.tagName === 'BUTTON' && e.key === 'Backspace') return; e.preventDefault(); P.remove(sel); }
    else if (e.key.indexOf('Arrow') === 0 && (a === document.body || a.closest('[data-drag]') || a.id === 'scene-canvas')) {
      e.preventDefault(); var d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      P.nudge(sel, d[0], d[1]); if (is2D()) { var n = $('plan').querySelector(sel.kind === 'stage' || sel.kind === 'dance' ? '[data-drag="' + sel.kind + '"]' : '[data-drag="' + sel.kind + '"][data-id="' + sel.id + '"]'); if (n) n.focus(); }
      clearTimeout(P._kt); P._kt = setTimeout(function () { refresh(false); }, 400);
    }
  });

  // ---------- controls ----------
  function chips(host, name, list, val, onchange) {
    list.forEach(function (o) {
      var l = document.createElement('label'); l.className = 'chip', i = document.createElement('input');
      i.type = 'radio'; i.name = name; i.value = o.id; i.checked = o.id === val; i.addEventListener('change', function () { onchange(o.id); });
      var s = document.createElement('span'); s.textContent = o.label; l.appendChild(i); l.appendChild(s); host.appendChild(l);
    }); var i;
  }
  function syncControls() {
    document.querySelectorAll('input[name=evt]').forEach(function (i) { i.checked = i.value === S.event; });
    document.querySelectorAll('input[name=tstyle]').forEach(function (i) { i.checked = i.value === S.style; });
    $('guests').value = S.guests; $('guests-num').value = S.guests; $('guests-out').textContent = S.guests;
    $('venue').value = S.venue; $('stage-pos').value = S.stagePos; $('dance').value = String(S.dance);
  }
  function relayout() {
    placeStage(); placeDance(); autoArrange(); S.chairs = []; var v = venue();
    S.props.forEach(function (p) { var l = limits('prop', p); p.x = clamp(p.x, l.x0, l.x1); p.y = clamp(p.y, l.y0, l.y1); });
    sel = null; refresh(false); emit('select'); emit('venue');
  }
  function setupControls() {
    chips($('event-type'), 'evt', EVENTS, S.event, function (id) { S.event = id; var e = evt(); S.dance = e.dance; S.style = e.style; syncControls(); relayout(); announce(e.label + ' selected. Layout updated.'); });
    chips($('table-style'), 'tstyle', STYLES, S.style, function (id) { S.style = id; relayout(); });
    VENUES.forEach(function (v) { var o = document.createElement('option'); o.value = v.id; o.textContent = v.label; $('venue').appendChild(o); });
    var gt;
    function setGuests(n) { S.guests = clamp(Math.round(+n / 10) * 10 || 20, 20, 800); $('guests-out').textContent = S.guests; clearTimeout(gt); gt = setTimeout(function () { $('guests').value = S.guests; $('guests-num').value = S.guests; autoArrange(); S.chairs = []; sel = null; refresh(false); emit('select'); }, 150); }
    $('guests').addEventListener('input', function () { setGuests(this.value); });
    $('guests-num').addEventListener('change', function () { setGuests(this.value); });
    $('venue').addEventListener('change', function () { S.venue = this.value; relayout(); });
    $('stage-pos').addEventListener('change', function () { S.stagePos = this.value; relayout(); });
    $('dance').addEventListener('change', function () { S.dance = +this.value; placeDance(); autoArrange(); S.chairs = []; sel = null; refresh(false); emit('select'); });
    $('auto-arrange').addEventListener('click', function () { autoArrange(); S.chairs = []; sel = null; refresh(false); emit('select'); announce('Tables arranged: ' + S.tables.length); });
    $('add-table').addEventListener('click', function () { P.addTable(S.style); });
    $('add-chair').addEventListener('click', function () { P.addChair(); });
    $('undo').addEventListener('click', P.undo); $('redo').addEventListener('click', P.redo);
    $('snap').addEventListener('change', function () { snapOn = this.checked; try { localStorage.setItem('tp-planner-snap', snapOn ? '1' : '0'); } catch (e) {} });
    $('reset').addEventListener('click', function () { if (!confirm('Clear your plan and start over?')) return; S = defaults(); sel = null; syncControls(); relayout(); renderCards(); });
    $('sb-left').addEventListener('click', function () { P.rotateBy(sel, -Math.PI / 12); });
    $('sb-right').addEventListener('click', function () { P.rotateBy(sel, Math.PI / 12); });
    $('sb-dup').addEventListener('click', function () { P.duplicate(sel); });
    $('sb-del').addEventListener('click', function () { P.remove(sel); });
    syncControls();
  }
  function updateSelbar() {
    var i = sel && P.info(sel), bar = $('selbar');
    $('sb-name').textContent = i ? P.label(sel) : 'Nothing selected. Click or tap an item on the plan.'; $('sb-size').textContent = i ? P.sizeNote(sel) : '';
    ['sb-left', 'sb-right', 'sb-dup', 'sb-del'].forEach(function (id) { $(id).disabled = !i; });
    if (i) { $('sb-dup').disabled = !i.canDup; $('sb-del').disabled = !i.canDel; }
    bar.classList.toggle('on', !!i);
  }

  // ---------- décor panel ----------
  function propCount(code) { return S.props.filter(function (p) { return p.slug === code; }).length; }
  function renderTabs() {
    var host = $('cat-tabs'); host.innerHTML = '';
    catalog.categories.forEach(function (c, i) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'tab'; b.setAttribute('role', 'tab'); b.id = 'tab-' + c.id;
      b.setAttribute('aria-selected', String(c.id === activeCat)); b.tabIndex = c.id === activeCat ? 0 : -1; b.appendChild(document.createTextNode(c.name));
      var n = document.createElement('span'); n.className = 'n'; n.textContent = c.count; b.appendChild(n);
      b.addEventListener('click', function () { activeCat = c.id; renderTabs(); renderCards(); });
      b.addEventListener('keydown', function (e) { var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; var cs = catalog.categories, k = (i + d + cs.length) % cs.length; activeCat = cs[k].id; renderTabs(); renderCards(); $('tab-' + activeCat).focus(); });
      host.appendChild(b);
    });
    $('cards').setAttribute('aria-labelledby', 'tab-' + activeCat);
  }
  function renderCards() {
    cardSig = cardSignature(); var host = $('cards'); host.innerHTML = '';
    catalog.items.filter(function (it) { return it.category === activeCat; }).forEach(function (it) {
      var q = propCount(it.slug), isStage = it.category === 'stage-designs', on = isStage ? S.stageDesign === it.slug : q > 0;
      var c = document.createElement('article'); c.className = 'card' + (on ? ' on' : '');
      var img = document.createElement(it.image ? 'img' : 'div'); if (it.image) { img.src = it.image; img.alt = it.name; img.loading = 'lazy'; img.decoding = 'async'; img.width = 256; img.height = 192; } else { img.className = 'ph'; img.textContent = 'Photo coming soon'; } c.appendChild(img);
      if (!isStage) { c.draggable = true; c.addEventListener('dragstart', function (e) { e.dataTransfer.setData('text/plain', 'tp-decor:' + it.slug); e.dataTransfer.effectAllowed = 'copy'; try { if (it.image) e.dataTransfer.setDragImage(img, 40, 30); } catch (er) {} }); }
      var b = document.createElement('div'); b.className = 'body'; var h = document.createElement('h3'); h.textContent = it.name; b.appendChild(h);
      if (isStage) {
        var p = document.createElement('button'); p.type = 'button'; p.className = 'pick'; p.setAttribute('aria-pressed', String(on)); p.textContent = on ? 'Selected stage' : 'Choose this stage';
        p.addEventListener('click', function () { S.stageDesign = on ? null : it.slug; refresh(false); renderCards(); announce(S.stageDesign ? it.name + ' chosen for the stage' : 'Stage design cleared'); });
        b.appendChild(p);
      } else {
        var qd = document.createElement('div'); qd.className = 'qty';
        var minus = document.createElement('button'); minus.type = 'button'; minus.textContent = '−'; minus.setAttribute('aria-label', 'Remove one ' + it.name); minus.disabled = q === 0;
        var out = document.createElement('output'); out.textContent = q; out.setAttribute('aria-label', 'Quantity of ' + it.name);
        var plus = document.createElement('button'); plus.type = 'button'; plus.textContent = '+'; plus.setAttribute('aria-label', 'Add one ' + it.name + ' to the plan');
        minus.addEventListener('click', function () { var l = S.props.filter(function (p) { return p.slug === it.slug; }); if (l.length) P.remove({ kind: 'prop', id: l[l.length - 1].id }); refocus(it, '−'); });
        plus.addEventListener('click', function () { P.addProp(it.slug); refocus(it, '+'); });
        qd.appendChild(minus); qd.appendChild(out); qd.appendChild(plus); b.appendChild(qd);
      }
      c.appendChild(b); host.appendChild(c);
    });
  }
  function refocus(it, sign) { var btns = $('cards').querySelectorAll('button[aria-label*="' + it.name + '"]'); for (var i = 0; i < btns.length; i++) if (btns[i].textContent === sign && !btns[i].disabled) { btns[i].focus(); break; } }

  // ---------- summary / estimate ----------
  function selectedItems() {
    var list = [], m = {};
    if (S.stageDesign) list.push({ it: bySlug[S.stageDesign], qty: 1 });
    S.props.forEach(function (p) { m[p.slug] = (m[p.slug] || 0) + 1; });
    catalog.items.forEach(function (it) { if (m[it.slug]) list.push({ it: it, qty: m[it.slug] }); });
    return list;
  }
  function catName(id) { return catalog.categories.filter(function (c) { return c.id === id; })[0].name; }
  function guestBand(n) { return n < 50 ? 'lt50' : n <= 100 ? '50-100' : n <= 200 ? '100-200' : '200plus'; }
  function counts() { var r = S.tables.filter(function (t) { return t.type === 'round'; }).length; return { round: r, long: S.tables.length - r, seats: seatsTotal() }; }
  function summaryRows() {
    var c = counts(), tb = [];
    if (c.round) tb.push(c.round + ' round'); if (c.long) tb.push(c.long + ' long');
    var rows = [['Event', evt().label], ['Guests', String(S.guests)], ['Venue', venue().label],
      ['Tables', (tb.length ? tb.join(' + ') : 'none') + ' (' + c.seats + ' seats)'],
      ['Stage', (S.stagePos === 'top' ? 'Far wall' : S.stagePos === 'left' ? 'Left wall' : 'Right wall') + (S.stageDesign ? ', ' + bySlug[S.stageDesign].name : '')],
      ['Dance floor', +S.dance ? S.dance + ' × ' + S.dance + ' m' : 'None']];
    if (S.chairs.length) rows.push(['Extra chairs', String(S.chairs.length)]);
    return rows;
  }
  function renderSummary() {
    var dl = $('sum'); dl.innerHTML = '';
    summaryRows().forEach(function (r) { var dt = document.createElement('dt'); dt.textContent = r[0]; var dd = document.createElement('dd'); dd.textContent = r[1]; dl.appendChild(dt); dl.appendChild(dd); });
    var ul = $('picked'); ul.innerHTML = ''; var items = selectedItems();
    if (!items.length) { var li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Nothing yet. Add décor below.'; ul.appendChild(li); }
    items.forEach(function (x) { var li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span'); a.textContent = x.it.name; b.textContent = '× ' + x.qty; li.appendChild(a); li.appendChild(b); ul.appendChild(li); });
    renderEstimate();
  }
  function renderStats() {
    var c = seatsTotal(), msg = S.tables.length + ' tables · ' + c + ' seats for ' + S.guests + ' guests'; if (c < S.guests) msg += ' · ' + (S.guests - c) + ' short'; $('plan-stats').textContent = msg;
  }
  function num(v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? v : null; }
  function pricesReady() { if (!prices) return false; var any = false; ['base', 'categories', 'items'].forEach(function (k) { var o = prices[k] || {}; for (var x in o) if (num(o[x]) !== null) any = true; }); return any; }
  function estimateLines() {
    if (!pricesReady()) return null; var b = prices.base || {}, c = counts(), lines = [];
    function add(label, unit, qty) { lines.push({ label: label, unit: num(unit), total: num(unit) === null ? null : num(unit) * qty }); }
    add('Setup', b.setup_base, 1); add('Stage', b.stage_base, 1);
    if (+S.dance) add('Dance floor (' + S.dance * S.dance + ' m²)', b.dance_floor_per_sqm, S.dance * S.dance);
    if (c.round) add('Round tables with chairs × ' + c.round, b.round_table_with_10_chairs, c.round);
    if (c.long) add('Long tables, seats × ' + c.long * 16, b.long_table_with_chairs_per_seat, c.long * 16);
    if (num(b.per_guest_charge) !== null) add('Per-guest charge × ' + S.guests, b.per_guest_charge, S.guests);
    if (num(b.labour_setup_teardown) !== null) add('Labour, setup & teardown', b.labour_setup_teardown, 1);
    if (num(b.transport) !== null) add('Transport', b.transport, 1);
    selectedItems().forEach(function (x) { var p = num((prices.items || {})[x.it.slug]); if (p === null) p = num((prices.categories || {})[x.it.category]); add(x.it.name + (x.qty > 1 ? ' × ' + x.qty : ''), p, x.qty); });
    return lines;
  }
  function fmt(n) { return (prices.currency || 'PKR') + ' ' + Math.round(n).toLocaleString('en-PK'); }
  function renderEstimate() {
    var box = $('estimate'), lines = estimateLines(); if (!lines) { box.hidden = true; return; } box.hidden = false;
    var t = $('est-table'); t.innerHTML = ''; var total = 0, missing = 0;
    lines.forEach(function (l) { var tr = t.insertRow(); tr.insertCell().textContent = l.label; tr.insertCell().textContent = l.total === null ? 'On request' : fmt(l.total); if (l.total === null) missing++; else total += l.total; });
    var tr = t.insertRow(); tr.className = 'total'; tr.insertCell().textContent = missing ? 'Total (excl. items on request)' : 'Total'; tr.insertCell().textContent = fmt(total);
  }

  // ---------- exports ----------
  function planPNG(cb) {
    if (!svg) { render2D(); }
    var v = venue(), clone = svg.cloneNode(true), scale = 40;
    clone.querySelectorAll('.sel-ring').forEach(function (n) { n.remove(); });
    clone.setAttribute('width', (v.w + 3) * scale); clone.setAttribute('height', (v.h + 4.2) * scale); clone.setAttribute('xmlns', SVGNS);
    var img = new Image();
    img.onload = function () {
      var head = 90, cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height + head; var ctx = cv.getContext('2d');
      ctx.fillStyle = '#FFFCFA'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.fillStyle = '#3D4A3A'; ctx.font = '600 34px "Playfair Display", Georgia, serif'; ctx.fillText('The Planners', 40, 52);
      ctx.fillStyle = '#6B6560'; ctx.font = '22px Inter, Arial, sans-serif'; ctx.fillText(evt().label + ' · ' + S.guests + ' guests · ' + venue().label, 280, 52); ctx.drawImage(img, 0, head); cb(cv);
    };
    img.onerror = function () { cb(null); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  }
  function download(name, blob) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function proposalHTML(planURL, shotURL) {
    var base = location.href.replace(/[^/]*$/, '');
    var rows = summaryRows().map(function (r) { return '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>'; }).join('');
    var items = selectedItems().map(function (x) { return '<li>' + (x.it.image ? '<img src="' + esc(base + x.it.image) + '" alt="">' : '<span class="ph"></span>') + '<div><strong>' + esc(x.it.name) + '</strong><br><span>' + esc(catName(x.it.category)) + ' · qty ' + x.qty + '</span></div></li>'; }).join('') || '<li class="none">No décor selected yet.</li>';
    var est = '', lines = estimateLines();
    if (lines) { var tot = 0; est = '<h2>Indicative estimate</h2><table>' + lines.map(function (l) { if (l.total !== null) tot += l.total; return '<tr><td>' + esc(l.label) + '</td><td class="r">' + (l.total === null ? 'On request' : esc(fmt(l.total))) + '</td></tr>'; }).join('') + '<tr><th>Total</th><th class="r">' + esc(fmt(tot)) + '</th></tr></table><p class="muted">Rental only. Final quote after consultation.</p>'; }
    var d = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Event proposal | The Planners</title>' +
      '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500&family=Playfair+Display:wght@600&display=swap" rel="stylesheet">' +
      '<style>body{font-family:Inter,Arial,sans-serif;color:#1C1917;background:#F7F3ED;margin:0}main{max-width:900px;margin:0 auto;background:#FFFCFA;padding:40px}h1,h2{font-family:"Playfair Display",Georgia,serif;color:#3D4A3A}h1{margin:0 0 4px;font-size:34px}h2{margin-top:32px;font-size:22px;border-bottom:1px solid #E5DDD0;padding-bottom:6px;break-after:avoid}.muted{color:#6B6560;font-size:14px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #E5DDD0;font-size:15px}th{width:30%;color:#6B6560;font-weight:500}.r{text-align:right}img.plan{width:100%;border:1px solid #E5DDD0;break-inside:avoid}ul{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}li{display:flex;gap:10px;align-items:center;border:1px solid #E5DDD0;padding:8px;break-inside:avoid}li img{width:72px;height:54px;object-fit:cover}li span{color:#6B6560;font-size:13px}.bar{height:6px;background:#D4C4A8;margin:-40px -40px 32px}@media print{body{background:#fff}main{padding:0}.bar{margin:0 0 24px}}.ph{width:72px;height:54px;background:#e8e2d6;border-radius:6px;flex:none;display:inline-block}</style></head><body><main><div class="bar"></div>' +
      '<h1>Your event plan</h1><p class="muted">Prepared with The Planners event planner · ' + esc(d) + ' · Islamabad</p>' +
      '<h2>Event details</h2><table>' + rows + '</table>' +
      (shotURL ? '<h2>3D view</h2><img class="plan" src="' + shotURL + '" alt="3D view of the planned venue">' : '') +
      '<h2>Floor plan</h2>' + (planURL ? '<img class="plan" src="' + planURL + '" alt="Floor plan">' : '<p class="muted">Floor plan unavailable.</p>') +
      '<h2>Selected décor</h2><ul>' + items + '</ul>' + est +
      '<h2>Next steps</h2><p>Send this plan to The Planners and we will reply within 1 business day to book a consultation. Layouts are indicative and are confirmed after a venue visit.</p></main></body></html>';
  }
  function get3DShot(cb) { ensure3D().then(function (v) { cb(v ? v.snapshot({ w: 1400, h: 875 }) : null); }); }
  function withProposal(cb) { planPNG(function (cv) { get3DShot(function (shot) { cb(proposalHTML(cv ? cv.toDataURL('image/png') : '', shot)); }); }); }

  // ---------- inquiry ----------
  function layoutSummary() {
    var lines = ['Plan from the online event planner (preview):']; summaryRows().forEach(function (r) { lines.push(r[0] + ': ' + r[1]); });
    lines.push('Stage position (m): x ' + S.stage.x + ', y ' + S.stage.y + ', rotation ' + Math.round(deg(S.stage.rot)) + ' deg');
    if (S.danceRect) lines.push('Dance floor position (m): x ' + S.danceRect.x + ', y ' + S.danceRect.y);
    lines.push('Décor:'); var items = selectedItems(); if (!items.length) lines.push('- none selected');
    items.forEach(function (x) { lines.push('- ' + x.it.name + ' (' + catName(x.it.category) + ') × ' + x.qty); });
    if (S.props.length) { lines.push('Décor positions (m from the top-left corner of the room):'); S.props.forEach(function (p) { lines.push('- ' + bySlug[p.slug].name + ' at ' + p.x + ', ' + p.y); }); }
    return lines.join('\n');
  }
  P.layoutSummary = layoutSummary;
  function setupSend() {
    var dlg = $('send-dlg'), form = $('send-form'), err = $('send-error');
    function open() { $('send-done').hidden = true; $('send-fallback').hidden = true; err.classList.remove('on'); form.querySelectorAll('.field, .dlg-actions').forEach(function (n) { n.hidden = false; }); if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); $('f-name').focus(); }
    $('send-open').addEventListener('click', open); $('send-cancel').addEventListener('click', function () { dlg.close(); });
    $('f-tbd').addEventListener('change', function () { $('f-date').disabled = this.checked; if (this.checked) $('f-date').value = ''; });
    $('copy-summary').addEventListener('click', function () { var t = layoutSummary(); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { announce('Plan summary copied'); $('copy-summary').textContent = 'Copied'; }, function () { prompt('Copy your plan summary:', t); }); });
    form.addEventListener('submit', function (e) {
      e.preventDefault(); var problems = [];
      if (!$('f-name').value.trim()) problems.push('your name'); var em = $('f-email').value.trim(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) problems.push('a valid email');
      if (!$('f-date').value && !$('f-tbd').checked) problems.push('an event date or TBD');
      if (problems.length) { err.textContent = 'Please add ' + problems.join(', ') + '.'; err.classList.add('on'); err.focus(); return; }
      err.classList.remove('on'); var notes = $('f-notes').value.trim();
      var payload = { 'form-name': 'inquiry', 'bot-field': '', name: $('f-name').value.trim(), email: em, phone: $('f-phone').value.trim(), event_type: evt().form, event_date: $('f-date').value, date_flexible: $('f-tbd').checked ? 'TBD / flexible' : '', venue: venue().label, guest_count: guestBand(S.guests), budget_range: $('f-budget').value, theme_style: 'Event planner: ' + evt().label + ', ' + S.guests + ' guests', free_text: (notes ? notes + '\n\n' : '') + layoutSummary() };
      var btn = $('send-submit'); btn.disabled = true; btn.textContent = 'Sending…';
      fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(payload).toString() }).then(function (r) { if (!r.ok) throw new Error(r.status); done(true); }).catch(function () { done(false); });
      function done(ok) { btn.disabled = false; btn.textContent = 'Send plan'; form.querySelectorAll('.field, .dlg-actions').forEach(function (n) { n.hidden = ok; }); var box = ok ? $('send-done') : $('send-fallback'); box.hidden = false; box.focus(); if (!ok) $('send-cancel').parentNode.hidden = false; }
    });
  }
  function setupExport() {
    $('png-dl').addEventListener('click', function () { planPNG(function (cv) { if (!cv) return alert('Sorry, the image could not be created in this browser.'); cv.toBlob(function (b) { download('the-planners-floor-plan.png', b); }); }); });
    $('shot-dl').addEventListener('click', function () { ensure3D().then(function (v) { if (!v) return alert('The 3D view is not available in this browser.'); var u = v.snapshot({ w: 1600, h: 1000 }); fetch(u).then(function (r) { return r.blob(); }).then(function (b) { download('the-planners-3d-view.png', b); }); }); });
    $('proposal-dl').addEventListener('click', function () { withProposal(function (h) { download('the-planners-event-proposal.html', new Blob([h], { type: 'text/html' })); }); });
    $('proposal-print').addEventListener('click', function () { var w = window.open('', '_blank'); withProposal(function (h) { if (!w) return download('the-planners-event-proposal.html', new Blob([h], { type: 'text/html' })); w.document.open(); w.document.write(h); w.document.close(); setTimeout(function () { w.focus(); w.print(); }, 900); }); });
  }

  // ---------- 2D / 3D switching ----------
  function webgl() { try { var c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))); } catch (e) { return false; } }
  function ensure3D() {
    if (view3) return Promise.resolve(view3);
    if (view3Promise) return view3Promise;
    if (!webgl()) return Promise.resolve(null);
    view3Promise = import('./view3d.js').then(function (m) { view3 = m.createView(P, $('scene')); P.view = view3; return view3; }).catch(function (e) { console.error('3D failed to load', e); return null; });
    return view3Promise;
  }
  function autoMode() {
    var q = (location.search.match(/[?&]view=(2d|3d)/) || [])[1]; if (q) return q;
    var pref = null; try { pref = localStorage.getItem(PREF); } catch (e) {} if (pref === '2d' || pref === '3d') return pref;
    var touch = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || (navigator.maxTouchPoints > 0 && window.matchMedia && !matchMedia('(hover: hover)').matches);
    if (touch) return '2d'; /* phones default to 2D until measured on a real Android device; 3D stays available via the toggle */
    var lowPower = (navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) || (navigator.connection && navigator.connection.saveData);
    return (!webgl() || REDUCED || lowPower) ? '2d' : '3d';
  }
  function setView(m, remember) {
    if (remember) { try { localStorage.setItem(PREF, m); } catch (e) {} }
    var note = $('view-note');
    if (m === '3d') {
      ensure3D().then(function (v) {
        if (!v) { note.hidden = false; note.textContent = webgl() ? 'The 3D view could not load on this browser, so you are seeing the 2D plan.' : '3D is not available on this device, so you are seeing the 2D plan.'; setView('2d'); return; }
        note.hidden = true; viewMode = '3d'; $('scene-wrap').hidden = false; $('plan').hidden = true; v.show(); document.querySelector('input[name=view][value="3d"]').checked = true; updateSelbar(); renderStats(); announce('3D view. For keyboard and screen reader use, switch to the 2D plan.');
      });
    } else {
      viewMode = '2d'; if (view3) view3.hide(); $('scene-wrap').hidden = true; $('plan').hidden = false; document.querySelector('input[name=view][value="2d"]').checked = true; render2D(); updateSelbar();
    }
  }


  /* Fixed QA / perf layouts: ?preset=A|B|C (never saved, so a real plan in localStorage is untouched).
     A = default hall (Mehndi, 250 guests, hall 36 x 24)
     B = corporate, long tables, stage left, rotated items (incl. exactly pi/2), props close to every wall
     C = worst case: 800 guests, 60 x 36 marquee, about 80 round tables, 60+ props across all 10 prop categories, 10 chandeliers, candle tunnel at a wall. ?fixture=stress is an alias for C. */
  function presetState(id) {
    S = defaults(); var v, n = 0, i, k;
    function addProp(slug, x, y, rot) { if (!bySlug[slug]) return; var l = limits('prop', { slug: slug, x: x, y: y, rot: rot }); S.props.push({ id: 'sp' + (n++), slug: slug, x: clamp(x, l.x0, l.x1), y: clamp(y, l.y0, l.y1), rot: rot || 0 }); }
    function byName(re) { var f = catalog.items.filter(function (it) { return re.test(it.name.toLowerCase()); })[0]; return f && f.slug; }
    if (id === 'A') { placeStage(); placeDance(); autoArrange(); return S; }
    if (id === 'B') {
      S.event = 'corporate'; S.guests = 200; S.venue = 'hall-m'; S.style = 'long'; S.stagePos = 'left'; S.dance = 0; v = venue(); placeStage(); placeDance(); autoArrange();
      var pool = catalog.items.filter(function (it) { return it.category !== 'stage-designs'; });
      var spots = [[0, v.h / 2, Math.PI / 2], [v.w, v.h / 2, -Math.PI / 2], [v.w / 2, 0, 0], [v.w / 2, v.h, Math.PI], [0, 0, Math.PI / 4], [v.w, 0, 2.5], [0, v.h, -0.7], [v.w, v.h, 1.2], [v.w / 3, 0, Math.PI / 2], [2 * v.w / 3, v.h, 3.9]];
      spots.forEach(function (p, j) { addProp(pool[(j * 9) % pool.length].slug, p[0] === 0 ? 0 : p[0], p[1], p[2]); });
      var tun = byName(/candle tunnel/); if (tun) addProp(tun, v.w - 1, v.h / 2 + 5, Math.PI / 2);
      for (i = 0; i < 5; i++) S.chairs.push({ id: 'sc' + i, x: v.w / 2 + i * 0.8, y: v.h - 2, rot: i * Math.PI / 2 });
      return S;
    }
    S.venue = 'marquee-xl'; S.guests = 800; S.event = 'mehndi'; S.dance = 10; S.style = 'round'; S.stagePos = 'top';
    S.stageDesign = bySlug['mughal-pearl-palace'] ? 'mughal-pearl-palace' : null; v = venue(); placeStage(); placeDance(); autoArrange();
    var cats = catalog.categories.map(function (c) { return c.id; }).filter(function (c) { return c !== 'stage-designs'; }), chand = catalog.items.filter(function (it) { return it.category === 'chandeliers'; });
    for (i = 0; i < 10; i++) addProp(chand[i % chand.length].slug, 8 + (i % 5) * 11, 12 + Math.floor(i / 5) * 12, 0);
    var spots2 = []; for (var x = 3; x <= v.w - 3; x += 4) { spots2.push([x, 2]); spots2.push([x, v.h - 2]); } for (var y = 6; y <= v.h - 6; y += 4) { spots2.push([2, y]); spots2.push([v.w - 2, y]); } for (var x2 = 7; x2 <= v.w - 7; x2 += 6) spots2.push([x2, 5]);
    spots2.slice(0, 64).forEach(function (p, j) { var list = catalog.items.filter(function (it) { return it.category === cats[j % cats.length]; }); addProp(list[Math.floor(j / cats.length) % list.length].slug, p[0], p[1], (j % 4) * Math.PI / 2); });
    var tn = byName(/candle tunnel/); if (tn) addProp(tn, 2, v.h / 2, Math.PI / 2);
    for (k = 0; k < 10; k++) S.chairs.push({ id: 'sc' + k, x: 6 + k * 1.2, y: v.h - 5, rot: Math.PI });
    return S;
  }

  // ---------- boot ----------
  function renderAll() { if (is2D()) render2D(); renderStats(); renderSummary(); renderCards(); updateClashWarn(); updateSelbar(); }
  Promise.all([
    fetch('data/catalog.json').then(function (r) { return r.json(); }),
    fetch('data/prices.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
    fetch('data/footprints.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
  ]).then(function (res) {
    if (res[2]) { FP = res[2]; if (FP.tables) { ROUND_R = FP.tables.round_r || ROUND_R; LONG_W = FP.tables.long_w || LONG_W; LONG_D = FP.tables.long_d || LONG_D; P.ROUND_R = ROUND_R; P.LONG_W = LONG_W; P.LONG_D = LONG_D; } }
    catalog = res[0]; prices = res[1]; catalog.items.forEach(function (it) { bySlug[it.slug] = it; }); activeCat = catalog.categories[0].id;
    try { snapOn = localStorage.getItem('tp-planner-snap') !== '0'; } catch (e) {} $('snap').checked = snapOn;
    var pm = location.search.match(/[?&]preset=([A-Ca-c])\b/), pid = pm ? pm[1].toUpperCase() : (/[?&]fixture=stress\b/.test(location.search) ? 'C' : null);
    if (pid) { P.noSave = true; P.preset = pid; S = presetState(pid); document.title = '[Preset ' + pid + '] ' + document.title; } else S = load() || defaults();
    if (S.stageDesign && !bySlug[S.stageDesign]) S.stageDesign = null;
    if (S._restage) { delete S._restage; placeStage(); placeDance(); }
    S.props = S.props.filter(function (p) { return bySlug[p.slug]; });
    setupControls(); if (!S.tables.length || !S.stage) { placeStage(); placeDance(); autoArrange(); }
    renderTabs(); renderAll(); setupSend(); setupExport(); pushHist(); save();
    var plan = $('plan'); plan.addEventListener('pointerdown', on2DDown); plan.addEventListener('pointermove', on2DMove); plan.addEventListener('pointerup', on2DUp); plan.addEventListener('pointercancel', on2DUp);
    plan.addEventListener('focusin', function (e) { var g = e.target.closest && e.target.closest('[data-drag]'); if (g) { var s = { kind: g.getAttribute('data-drag'), id: g.getAttribute('data-id') || g.getAttribute('data-drag') }; if (!sel || sel.kind !== s.kind || sel.id !== s.id) P.setSel(s); } });
    document.querySelectorAll('input[name=view]').forEach(function (i) { i.addEventListener('change', function () { setView(i.value, true); }); });
    $('to-2d').addEventListener('click', function () { setView('2d', true); $('plan').querySelector('[data-drag]') && $('plan').querySelector('[data-drag]').focus(); });
    setView(autoMode(), false);
    window.__planner = { preset: P.preset || null, state: function () { return S; }, summary: layoutSummary, pricesReady: pricesReady, mode: function () { return viewMode; } };
  }).catch(function (e) { $('plan').textContent = 'Sorry, the planner could not load. Please refresh or use our inquiry form.'; console.error(e); });
})();
