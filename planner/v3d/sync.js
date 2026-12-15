/* Pure view of the shared state: S (via window.Planner) -> instance matrices. No state is owned here.
   Entities are addressed by ids ({kind, id}); displayed poses ease toward the logical state (frame-rate independent). */
import * as THREE from 'three';
import { chairGeometry, tableGeometry, cordGeometry, genGeometry, genSize, modelFor, tintDefaults } from './props.js';
import { getBlobTex } from './room.js';

function Pool(scene, geo, mat, withColor, withTint) {
  this.scene = scene; this.geo = geo; this.mat = mat; this.withColor = withColor; this.withTint = withTint; this.cap = 0; this.n = 0; this.refs = []; this.mesh = null; this.alloc(64);
}
Pool.prototype.alloc = function (cap) {
  if (this.mesh) { this.scene.remove(this.mesh); this.mesh.dispose(); }
  this.cap = cap; var m = new THREE.InstancedMesh(this.geo, this.mat, cap); m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (this.withColor) { m.setColorAt(0, new THREE.Color(1, 1, 1)); }
  if (this.withTint) { this.tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); this.tint.setUsage(THREE.DynamicDrawUsage); m.geometry = this.geo; m.geometry.setAttribute('instanceTint', this.tint); }
  this.scene.add(m); this.mesh = m;
};
Pool.prototype.begin = function (need) { if (need > this.cap) this.alloc(Math.max(need, this.cap * 2)); this.n = 0; this.refs.length = 0; };
Pool.prototype.push = function (mx, ref, col, tint) { var i = this.n++; this.mesh.setMatrixAt(i, mx); if (this.withColor) this.mesh.setColorAt(i, col || WHITE); if (this.withTint) { var t = tint || WHITE; this.tint.setXYZ(i, t.r, t.g, t.b); } this.refs[i] = ref; };
Pool.prototype.end = function () { var m = this.mesh; m.count = this.n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; if (this.withTint) this.tint.needsUpdate = true; m.boundingSphere = null; m.boundingBox = null; };
var WHITE = new THREE.Color(1, 1, 1), RED = new THREE.Color(1, 0.45, 0.4);

export function createSync(ctx, P, room, stage, dance) {
  var scene = ctx.scene, tier = ctx.tier, S, byId = {};
  /* ONE shared material for every prop generator (and tables/chairs). Item tint, clash and selection tints arrive per instance (setColorAt);
     the tintMask vertex attribute limits the item tint to the parts that used to be tinted in the geometry. */
  var matProp = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  matProp.onBeforeCompile = function (sh) {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float tintMask;')
      .replace('#include <common>', '#include <common>\nattribute vec3 instanceTint;')
      .replace('#ifdef USE_INSTANCING_COLOR\n\tvColor.xyz *= instanceColor.xyz;\n#endif', 'vColor.xyz *= mix( vec3( 1.0 ), instanceTint, tintMask );\n#ifdef USE_INSTANCING_COLOR\n\tvColor.xyz *= instanceColor.xyz;\n#endif');
  };
  matProp.customProgramCacheKey = function () { return 'tp-tintmask'; };
  var roundPool = new Pool(scene, tableGeometry('round', P.ROUND_R, P.LONG_W, P.LONG_D), matProp, true);
  var longPool = new Pool(scene, tableGeometry('long', P.ROUND_R, P.LONG_W, P.LONG_D), matProp, true);
  var chairPool = new Pool(scene, chairGeometry(tier.name === 'mobile'), matProp, false);
  var cordPool = new Pool(scene, cordGeometry(), new THREE.MeshLambertMaterial({ color: 0xc9a24b }), false);
  var shGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  var shadowPool = new Pool(scene, shGeo, new THREE.MeshBasicMaterial({ map: getBlobTex(), transparent: true, depthWrite: false }), false);
  shadowPool.mesh.renderOrder = 1; var propPools = {};
  /* Cut-out sprites: all of Rachel's cut-outs are packed into ONE atlas texture and drawn as ONE InstancedMesh of
     camera-facing quads (billboards), instead of one Sprite (= one draw call) per item. */
  var atlas = { tex: null, rect: {}, ready: false, started: false, W: 1, H: 1 };
  function buildAtlas() {
    if (atlas.started) return; atlas.started = true;
    var urls = []; (P.catalog().items || []).forEach(function (it) { if (it.cutout && urls.indexOf(it.cutout) < 0) urls.push(it.cutout); });
    var imgs = [], left = urls.length;
    if (!left) return;
    urls.forEach(function (u, i) { var im = new Image(); im.onload = im.onerror = function () { imgs[i] = im; if (--left === 0) pack(); }; im.src = u; });
    function pack() {
      var pad = 2, AW = 1024, x = pad, y = pad, rowH = 0, place = [];
      urls.forEach(function (u, i) { var im = imgs[i], w = im.naturalWidth || 1, h = im.naturalHeight || 1; if (x + w + pad > AW) { x = pad; y += rowH + pad; rowH = 0; } place.push([x, y, w, h]); x += w + pad; rowH = Math.max(rowH, h); });
      var AH = 1; while (AH < y + rowH + pad) AH *= 2;
      var c = document.createElement('canvas'); c.width = AW; c.height = AH; var g = c.getContext('2d');
      urls.forEach(function (u, i) { var p = place[i]; if (imgs[i].naturalWidth) g.drawImage(imgs[i], p[0], p[1]); atlas.rect[u] = [p[0] / AW, 1 - (p[1] + p[3]) / AH, p[2] / AW, p[3] / AH, p[2] / p[3]]; });
      var t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; atlas.tex = t; atlas.ready = true;
      bbMat.map = t; bbMat.needsUpdate = true; ctx.requestRender();
    }
  }
  var bbGeo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  var bbRect = new THREE.InstancedBufferAttribute(new Float32Array(4 * 64), 4); bbRect.setUsage(THREE.DynamicDrawUsage); bbGeo.setAttribute('atlasRect', bbRect);
  var bbMat = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.04, depthWrite: true, side: THREE.DoubleSide, forceSinglePass: true }); // transparent + DoubleSide drew in 2 passes; quads face the camera, so one pass is enough
  bbMat.onBeforeCompile = function (sh) {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 atlasRect;').replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n\tvMapUv = atlasRect.xy + uv * atlasRect.zw;\n#endif');
  };
  var bbMesh = new THREE.InstancedMesh(bbGeo, bbMat, 64); bbMesh.frustumCulled = false; bbMesh.count = 0; bbMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(bbMesh);
  var bbRefs = [], bbData = [], bbN = 0, bbKey = '';
  function bbPush(x, y, z, w, h, rect, ref) {
    if (bbN >= bbMesh.instanceMatrix.count) { // grow
      var cap = bbMesh.instanceMatrix.count * 2, nm = new THREE.InstancedMesh(bbGeo, bbMat, cap); nm.frustumCulled = false; nm.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.remove(bbMesh); bbMesh.dispose(); scene.add(nm); bbMesh = nm;
      var nr = new THREE.InstancedBufferAttribute(new Float32Array(4 * cap), 4); nr.setUsage(THREE.DynamicDrawUsage); nr.array.set(bbRect.array.subarray(0, bbN * 4)); bbRect = nr; bbGeo.setAttribute('atlasRect', bbRect);
    }
    bbData[bbN] = { x: x, y: y, z: z, w: w, h: h }; bbRefs[bbN] = ref;
    var r = rect || [0, 0, 0, 0]; bbRect.setXYZW(bbN, r[0], r[1], r[2], r[3]); bbN++;
  }
  var bbQ = new THREE.Quaternion(), bbP = new THREE.Vector3(), bbS = new THREE.Vector3(), bbM = new THREE.Matrix4(), bbCamQ = new THREE.Quaternion();
  function bbOrient(force) {
    var cam = ctx.camera; cam.getWorldQuaternion(bbCamQ);
    var key = bbCamQ.x.toFixed(4) + ',' + bbCamQ.y.toFixed(4) + ',' + bbCamQ.z.toFixed(4) + ',' + bbCamQ.w.toFixed(4) + ',' + bbN;
    if (!force && key === bbKey) return; bbKey = key;
    for (var i = 0; i < bbN; i++) { var d = bbData[i]; bbP.set(d.x, d.y, d.z); bbS.set(d.w, d.h, 1); bbM.compose(bbP, bbCamQ, bbS); bbMesh.setMatrixAt(i, bbM); }
    bbMesh.count = bbN; bbMesh.instanceMatrix.needsUpdate = true; bbRect.needsUpdate = true;
  }
  bbMesh.onBeforeRender = function () { bbOrient(false); };
  var disp = {}, seen = {}, first = true, mx = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), ax = new THREE.Vector3(0, 1, 0);
  var ring = null, ringKey = '';
  function compose(x, y, z, rot, s, sy) { q.setFromAxisAngle(ax, -rot); pv.set(x, y, z); sv.set(s, sy == null ? s : sy, s); return mx.compose(pv, q, sv); }

  function pose(key, x, y, rot, dt) {
    var d = disp[key], snap = P.REDUCED || dt <= 0;
    if (!d) { d = disp[key] = { x: x, y: y, rot: rot, s: first || snap ? 1 : 0.05 }; }
    seen[key] = true;
    var k = snap ? 1 : 1 - Math.exp(-dt * 22), ks = snap ? 1 : 1 - Math.exp(-dt * 14), dr = rot - d.rot; dr = Math.atan2(Math.sin(dr), Math.cos(dr));
    d.x += (x - d.x) * k; d.y += (y - d.y) * k; d.rot += dr * k; d.s += (1 - d.s) * ks;
    var moving = Math.abs(x - d.x) > 0.004 || Math.abs(y - d.y) > 0.004 || Math.abs(dr) > 0.003 || Math.abs(1 - d.s) > 0.004;
    if (!moving) { d.x = x; d.y = y; d.rot = rot; d.s = 1; }
    d.moving = moving; return d;
  }
  function propPool(gen) { var p = propPools[gen]; if (!p) { p = propPools[gen] = new Pool(scene, genGeometry(gen), matProp, true, true); } return p; }
  var tintCol = new THREE.Color(), WHITE_T = new THREE.Color(1, 1, 1);

  function update(dt) {
    S = P.state(); var v = P.venue(), anim = false; room.build(v); stage.update(S); dance.update(S);
    seen = {}; var clash = P.clashes().ids;
    var st = pose('stage', S.stage.x, S.stage.y, S.stage.rot, dt); stage.group.position.set(st.x, 0, st.y); stage.group.rotation.y = -st.rot; anim = anim || st.moving;
    if (S.danceRect) { var dd = pose('dance', S.danceRect.x, S.danceRect.y, S.danceRect.rot, dt); dance.mesh.position.set(dd.x, 0.04, dd.y); dance.mesh.rotation.y = -dd.rot; anim = anim || dd.moving; }
    var nR = 0, nL = 0, nC = S.chairs.length, nTot = S.tables.length + S.chairs.length + S.props.length;
    S.tables.forEach(function (t) { if (t.type === 'long') nL++; else nR++; nC += P.chairCount(t.type) - t.gone.length; });
    roundPool.begin(nR); longPool.begin(nL); chairPool.begin(nC); cordPool.begin(S.props.length); shadowPool.begin(nTot);
    for (var key in propPools) propPools[key].begin(S.props.length);
    S.tables.forEach(function (t) {
      var d = pose('t:' + t.id, t.x, t.y, t.rot || 0, dt); anim = anim || d.moving; var pool = t.type === 'long' ? longPool : roundPool;
      pool.push(compose(d.x, 0, d.y, d.rot, d.s), { kind: 'table', id: t.id }, clash[t.id] ? RED : WHITE);
      shadowPool.push(compose(d.x, 0.02, d.y, d.rot, 1).scale(sv.set(t.type === 'long' ? 6.4 : 3.6, 1, t.type === 'long' ? 3.2 : 3.6)), null);
      var tmp = { type: t.type, x: d.x, y: d.y, rot: d.rot };
      for (var i = 0, n = P.chairCount(t.type); i < n; i++) { if (t.gone.indexOf(i) >= 0) continue; var w = P.chairWorld(tmp, i); chairPool.push(compose(w.x, 0, w.y, w.rot, d.s), { kind: 'tchair', id: t.id + ':' + i }); }
    });
    S.chairs.forEach(function (c) { var d = pose('c:' + c.id, c.x, c.y, c.rot || 0, dt); anim = anim || d.moving; chairPool.push(compose(d.x, 0, d.y, d.rot, d.s), { kind: 'chair', id: c.id }); shadowPool.push(compose(d.x, 0.02, d.y, 0, 1).scale(sv.set(0.9, 1, 0.9)), null); });
    var nSp = 0; bbN = 0; var byslug = P.bySlug, tabs = S.tables, minC = ((P.config() || {}).heights || {}).min_clearance || 2.4, TOP = 0.78;
    function onTable(x, y) {
      for (var i = 0; i < tabs.length; i++) {
        var t = tabs[i], dx = x - t.x, dy = y - t.y; if (dx > 3.4 || dx < -3.4 || dy > 3.4 || dy < -3.4) continue;
        if (t.type === 'long') { var c = Math.cos(t.rot || 0), s = Math.sin(t.rot || 0), lx = dx * c + dy * s, ly = -dx * s + dy * c; if (Math.abs(lx) <= P.LONG_W / 2 && Math.abs(ly) <= P.LONG_D / 2) return true; }
        else if (dx * dx + dy * dy <= P.ROUND_R * P.ROUND_R) return true;
      }
      return false;
    }
    S.props.forEach(function (p) {
      var it = byslug[p.slug]; if (!it) return; var m = it.__m || (it.__m = modelFor(it)), d = pose('p:' + p.id, p.x, p.y, p.rot || 0, dt); anim = anim || d.moving;
      /* size comes from the shared footprint table (P.footprint), the same one the 2D plan uses */
      var fp = P.footprint(p.slug), sz = genSize(m.gen), k = Math.max(0.25, Math.min(3.5, fp.h / sz.h)), hang = m.mount === 'hanging', ref = { kind: 'prop', id: p.id };
      var truss = room.ceilingY(d.x, d.y), top = 0, base = 0;
      if (hang) { top = Math.min(truss - 0.15, minC + fp.h); cordPool.push(compose(d.x, truss, d.y, 0, 1, Math.max(0.05, truss - top)), null); }
      else if (fp.mount === 'table-top' && onTable(d.x, d.y)) base = TOP;
      if (it.cutout && nSp < tier.maxSprites) {
        nSp++; buildAtlas(); var rc = atlas.rect[it.cutout], h = Math.max(0.2, fp.h) * d.s, asp = rc ? rc[4] : 0.6;
        bbPush(d.x, hang ? top - h : base + 0.02, d.y, h * asp, h, rc, ref);
      } else tintCol.set(m.tint || tintDefaults[m.gen] || '#ffffff'); propPool(m.gen).push(compose(d.x, hang ? top - sz.maxY * k * d.s : base, d.y, d.rot, d.s * k), ref, WHITE, tintCol);
      if (!hang && base === 0 && m.gen !== 'tunnel') shadowPool.push(compose(d.x, 0.02, d.y, d.rot, 1).scale(sv.set(Math.max(0.5, fp.w * 1.3 + 0.2), 1, Math.max(0.5, fp.d * 1.3 + 0.2))), null);
    });
    bbOrient(true);
    roundPool.end(); longPool.end(); chairPool.end(); cordPool.end(); shadowPool.end(); for (var k2 in propPools) propPools[k2].end();
    for (var kk in disp) if (!seen[kk]) delete disp[kk];
    first = false; updateRing(); return anim;
  }

  // ---- selection ring ----
  function ringMat() { return new THREE.MeshBasicMaterial({ color: 0x3d4a3a, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide, forceSinglePass: true }); } // 1 draw call instead of 2
  function updateRing() {
    var sel = P.getSel(), info = sel && P.info(sel);
    if (!info) { if (ring) ring.visible = false; return; }
    if (!ring) { ring = new THREE.Mesh(new THREE.BufferGeometry(), ringMat()); ring.renderOrder = 6; scene.add(ring); }
    var hw = Math.max(info.hw, 0.3) + 0.12, hh = Math.max(info.hh, 0.3) + 0.12, round = sel.kind === 'table' && S.tables.filter(function (t) { return t.id === sel.id; })[0].type === 'round';
    var rk = round ? 'r' + hw : hw + 'x' + hh;
    if (rk !== ringKey) {
      ringKey = rk; var sh = new THREE.Shape(), ho = new THREE.Path(), t = 0.1;
      if (round) { sh.absarc(0, 0, hw, 0, 6.2832, false); ho.absarc(0, 0, hw - t, 0, 6.2832, true); }
      else { rr(sh, hw, hh, 0.3, false); rr(ho, hw - t, hh - t, 0.25, true); }
      sh.holes.push(ho); ring.geometry.dispose(); ring.geometry = new THREE.ShapeGeometry(sh); ring.geometry.rotateX(Math.PI / 2);
    }
    var key = sel.kind === 'table' ? 't:' + sel.id : sel.kind === 'chair' ? 'c:' + sel.id : sel.kind === 'prop' ? 'p:' + sel.id : sel.kind, d = disp[key], x = d ? d.x : info.x, y = d ? d.y : info.y, rot = d ? d.rot : info.rot;
    if (sel.kind === 'tchair') { x = info.x; y = info.y; rot = info.rot; }
    ring.visible = true; ring.position.set(x, 0.07, y); ring.rotation.y = round ? 0 : -rot;
  }
  function rr(p, hw, hh, r, rev) { p.moveTo(-hw + r, -hh); p.lineTo(hw - r, -hh); p.quadraticCurveTo(hw, -hh, hw, -hh + r); p.lineTo(hw, hh - r); p.quadraticCurveTo(hw, hh, hw - r, hh); p.lineTo(-hw + r, hh); p.quadraticCurveTo(-hw, hh, -hw, hh - r); p.lineTo(-hw, -hh + r); p.quadraticCurveTo(-hw, -hh, -hw + r, -hh); }

  function pickables() {
    var l = [roundPool.mesh, longPool.mesh, chairPool.mesh, stage.group, dance.mesh]; for (var k in propPools) l.push(propPools[k].mesh);
    if (bbN) l.push(bbMesh); return l;
  }
  function pools() { var m = { 'table': null }; return { round: roundPool, long: longPool, chair: chairPool }; }
  function resolve(hit) {
    var o = hit.object;
    if (o.isInstancedMesh) { var all = [roundPool, longPool, chairPool]; for (var k in propPools) all.push(propPools[k]); for (var i = 0; i < all.length; i++) if (all[i].mesh === o) return all[i].refs[hit.instanceId] || null; if (o === bbMesh) return bbRefs[hit.instanceId] || null; return null; }
    while (o && !o.userData.ref) o = o.parent; return o ? o.userData.ref : null;
  }
  function setRingVisible(v) { if (ring) ring.visible = v && !!P.getSel(); }
  function dispose() { }
  return { update: update, pickables: pickables, resolve: resolve, setRingVisible: setRingVisible, disp: function () { return disp; }, dispose: dispose, stats: function () { return { sprites: bbN }; } };
}
