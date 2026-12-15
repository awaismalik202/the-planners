/* Static shell: floor, walls, roof/ceiling, entrance. Rebuilt only when the venue changes. Also stage and dance floor. */
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { rotY } from './scene.js';

function canvasTex(w, h, draw, repeat) {
  var c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  var t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; } return t;
}
var floorTex, stripeTex, danceTex, blobTex;
function textures() {
  if (floorTex) return;
  floorTex = canvasTex(256, 256, function (g, w, h) {
    g.fillStyle = '#e9dfcb'; g.fillRect(0, 0, w, h);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#e4d8c0' : '#ece3cf'; g.fillRect(i * 64 + 1, j * 64 + 1, 62, 62); }
    g.strokeStyle = 'rgba(120,100,70,.35)'; g.lineWidth = 3; g.strokeRect(0, 0, w, h);
  }, true);
  stripeTex = canvasTex(128, 16, function (g, w, h) { g.fillStyle = '#f7f1e6'; g.fillRect(0, 0, w, h); g.fillStyle = '#efe6d6'; for (var i = 0; i < 8; i++) g.fillRect(i * 16, 0, 8, h); }, true);
  danceTex = canvasTex(128, 128, function (g, w, h) { for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#d9bb78' : '#f3e6c4'; g.fillRect(i * 32, j * 32, 32, 32); } }, true);
  blobTex = canvasTex(64, 64, function (g, w, h) { var r = g.createRadialGradient(32, 32, 2, 32, 32, 30); r.addColorStop(0, 'rgba(40,30,15,.55)'); r.addColorStop(1, 'rgba(40,30,15,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); });
}
export function getBlobTex() { textures(); return blobTex; }

function plane(w, h, uvx, uvy) { var g = new THREE.PlaneGeometry(w, h); if (uvx || uvy) { var uv = g.attributes.uv; for (var i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (uvx || 1), uv.getY(i) * (uvy || 1)); } return g; }

export function createRoom(ctx) {
  textures();
  var group = new THREE.Group(); ctx.scene.add(group);
  var cur = null, H = 5.5, info = { ceilingY: function () { return 5.5; } };
  /* Marquee wall stripes: max anisotropy, and fade the stripe contrast toward the plain average colour with view
     distance (shader only, no extra draw calls), so distant walls in preset C no longer shimmer. */
  if (ctx.renderer && ctx.renderer.capabilities) stripeTex.anisotropy = Math.min(16, ctx.renderer.capabilities.getMaxAnisotropy());
  var mFloor = new THREE.MeshLambertMaterial({ map: floorTex }), mWall = new THREE.MeshLambertMaterial({ map: stripeTex }), mHall = new THREE.MeshLambertMaterial({ color: 0xf3ece0 });
  mWall.onBeforeCompile = function (sh) {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', [
      '#ifdef USE_MAP',
      'vec4 tpTexel = texture2D( map, vMapUv );',
      'float tpFade = 1.0 - smoothstep( 10.0, 34.0, length( vViewPosition ) );',
      'tpTexel.rgb = mix( vec3( 0.905, 0.855, 0.765 ), tpTexel.rgb, tpFade );',
      'diffuseColor *= tpTexel;',
      '#endif'].join(String.fromCharCode(10)));
  };
  mWall.customProgramCacheKey = function () { return 'tp-wall-fade'; };
  var mTrim = new THREE.MeshLambertMaterial({ color: 0xb8a584 }), mDoor = new THREE.MeshLambertMaterial({ color: 0x3d4a3a }), mRoof = new THREE.MeshLambertMaterial({ color: 0xf6f0e4 });
  function paint(q, hex) { if (q.index) q = q.toNonIndexed(); q.deleteAttribute('uv'); var c = new THREE.Color(hex), n = q.attributes.position.count, a = new Float32Array(n * 3); for (var i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } q.setAttribute('color', new THREE.BufferAttribute(a, 3)); return q; }
  var mStatic = new THREE.MeshLambertMaterial({ vertexColors: true });
  function build(v) {
    if (cur === v.id) return; cur = v.id;
    while (group.children.length) { var o = group.children.pop(); if (o.geometry) o.geometry.dispose(); }
    var w = v.w, h = v.h, mq = v.type === 'marquee', truss = ctx.P.trussHeight(v.type) /* estimate, see data/footprints.json */, eave = mq ? 3.2 : truss, peak = mq ? 7 : truss; H = peak;
    var floor = new THREE.Mesh(plane(w, h, w / 2, h / 2), mFloor); floor.rotation.x = -Math.PI / 2; floor.position.set(w / 2, 0, h / 2); group.add(floor);
    var geos = [], staticPlain = [];
    function wall(width, height, x, z, ry) { var g = plane(width, height, width / 3, 1); g.rotateY(ry); g.translate(x, height / 2, z); geos.push(g); }
    wall(w, eave, w / 2, 0, 0); wall(w, eave, w / 2, h, Math.PI); wall(h, eave, 0, h / 2, Math.PI / 2); wall(h, eave, w, h / 2, -Math.PI / 2);
    var walls = new THREE.Mesh(mergeGeometries(geos), mq ? mWall : mHall); group.add(walls); geos.forEach(function (g) { g.dispose(); });
    if (mq) {
      // roof: two slopes + two gables, normals facing down (visible from inside only)
      var pos = [];
      function tri(a, b, c) { pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }
      function quad(a, b, c, d) { tri(a, b, c); tri(a, c, d); }
      quad([0, eave, 0], [w, eave, 0], [w, peak, h / 2], [0, peak, h / 2]);
      quad([0, peak, h / 2], [w, peak, h / 2], [w, eave, h], [0, eave, h]);
      tri([0, eave, 0], [0, peak, h / 2], [0, eave, h]); tri([w, eave, 0], [w, eave, h], [w, peak, h / 2]);
      var rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.computeVertexNormals();
      rg.deleteAttribute('uv'); var rc = new THREE.Color(0xf6f0e4), rn = rg.attributes.position.count, ra = new Float32Array(rn * 3);
      for (var ri = 0; ri < rn; ri++) { ra[ri * 3] = rc.r; ra[ri * 3 + 1] = rc.g; ra[ri * 3 + 2] = rc.b; }
      rg.setAttribute('color', new THREE.BufferAttribute(ra, 3)); staticPlain.push(rg);
      info.ceilingY = function (x, z) { var t = 1 - Math.abs(z - h / 2) / (h / 2), roof = eave + (peak - eave) * Math.max(0, Math.min(1, t)); return Math.min(truss, roof - 0.15); /* hanging items hang from the truss, or from the roof where it is lower */ };
    } else {
      var cg = plane(w, h); cg.rotateX(Math.PI / 2); cg.translate(w / 2, truss, h / 2); staticPlain.push(paint(cg, 0xf3ece0));
      var tg = []; // wainscot + cornice trims
      function band(bw, bh, bd, x, y, z) { var g = new THREE.BoxGeometry(bw, bh, bd); g.translate(x, y, z); tg.push(g); }
      band(w, 1.0, 0.12, w / 2, 0.5, 0.06); band(w, 1.0, 0.12, w / 2, 0.5, h - 0.06); band(0.12, 1.0, h, 0.06, 0.5, h / 2); band(0.12, 1.0, h, w - 0.06, 0.5, h / 2);
      var ty = truss - 0.1; band(w, 0.25, 0.3, w / 2, ty, 0.15); band(w, 0.25, 0.3, w / 2, ty, h - 0.15); band(0.3, 0.25, h, 0.15, ty, h / 2); band(0.3, 0.25, h, w - 0.15, ty, h / 2);
      var tm = mergeGeometries(tg.map(function (q) { return q.index ? q.toNonIndexed() : q; })); staticPlain.push(paint(tm, 0xb8a584)); tg.forEach(function (g) { g.dispose(); });
      info.ceilingY = function () { return truss; };
    }
    var dg = new THREE.BoxGeometry(5, 3, 0.2).toNonIndexed(); dg.translate(w / 2, 1.5, h - 0.05);
    var dcol = new THREE.Color(0x3d4a3a), dn = dg.attributes.position.count, da = new Float32Array(dn * 3);
    for (var di = 0; di < dn; di++) { da[di * 3] = dcol.r; da[di * 3 + 1] = dcol.g; da[di * 3 + 2] = dcol.b; }
    dg.setAttribute('color', new THREE.BufferAttribute(da, 3)); dg.deleteAttribute('uv');
    if (staticPlain.length) { staticPlain.push(dg); group.add(new THREE.Mesh(mergeGeometries(staticPlain), mStatic)); staticPlain.forEach(function (q) { q.dispose(); }); }
    else { var door = new THREE.Mesh(dg, mDoor); group.add(door); }
    ctx.requestRender();
  }
  info.group = group; info.build = build; info.height = function () { return H; };
  return info;
}

/* Stage (platform + backdrop + columns) and dance floor. Both are moved by sync.js. */
export function createStage(ctx) {
  textures();
  var g = new THREE.Group(); g.userData.ref = { kind: 'stage', id: 'stage' }; ctx.scene.add(g);
  var key = '', loader = new THREE.TextureLoader(), texCache = {};
  var mPlat = new THREE.MeshLambertMaterial({ color: 0x3d4a3a }), mGold = new THREE.MeshLambertMaterial({ color: 0xc9a24b }), mCarpet = new THREE.MeshLambertMaterial({ color: 0xece0c6 });
  var mBack = new THREE.MeshLambertMaterial({ color: 0xe8ddd0, side: THREE.DoubleSide });
  var mSolid = new THREE.MeshLambertMaterial({ vertexColors: true });
  var backdrop = null;
  function setDesign(slug) {
    if (!slug) { mBack.map = null; mBack.color.set(0xe8ddd0); mBack.needsUpdate = true; ctx.requestRender(); return; }
    function apply(t) { mBack.map = t; mBack.color.set(0xffffff); mBack.needsUpdate = true; fit(t); ctx.requestRender(); }
    if (texCache[slug]) return apply(texCache[slug]);
    loader.load('img/stage/' + slug + '.jpg', function (t) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; texCache[slug] = t; apply(t); }, undefined, function () { mBack.map = null; mBack.color.set(0xe8ddd0); mBack.needsUpdate = true; });
  }
  var bw = 12, bh = 3.8;
  function fit(t) { // cover-crop the photo onto the backdrop plane
    if (!t || !t.image) return; var ia = t.image.width / t.image.height, pa = bw / bh;
    if (ia > pa) { t.repeat.set(pa / ia, 1); t.offset.set((1 - pa / ia) / 2, 0); } else { t.repeat.set(1, ia / pa); t.offset.set(0, (1 - ia / pa) / 2); }
  }
  function rebuild(w, d, hgt) {
    while (g.children.length) { var o = g.children.pop(); o.geometry.dispose(); }
    bw = w; bh = hgt; var t = 0.6;
    /* platform, carpet, steps, trim and columns are merged into ONE vertex-coloured mesh (one draw call instead of eight) */
    var parts = [];
    function add(geo, color, x, y, z) {
      var q = geo.index ? geo.toNonIndexed() : geo; q.translate(x, y, z);
      var c = new THREE.Color(color), n = q.attributes.position.count, arr = new Float32Array(n * 3);
      for (var i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
      q.setAttribute('color', new THREE.BufferAttribute(arr, 3)); if (q.getAttribute('uv')) q.deleteAttribute('uv');
      parts.push(q); return q;
    }
    add(new THREE.BoxGeometry(w, t, d), 0x3d4a3a, 0, t / 2, 0);
    add(new THREE.BoxGeometry(w - 0.3, 0.04, d - 0.3), 0xece0c6, 0, t + 0.02, 0);
    add(new THREE.BoxGeometry(w + 0.1, 0.1, d + 0.1), 0xc9a24b, 0, t - 0.03, 0);
    add(new THREE.BoxGeometry(4, 0.2, 0.9), 0xece0c6, 0, 0.1, d / 2 + 0.45); add(new THREE.BoxGeometry(4, 0.4, 0.5), 0xece0c6, 0, 0.2, d / 2 + 0.1);
    [-1, 1].forEach(function (s) { add(new THREE.CylinderGeometry(0.22, 0.26, bh, 12), 0xc9a24b, s * (w / 2 - 0.3), t + bh / 2, -d / 2 + 0.3); });
    add(new THREE.BoxGeometry(w, 0.3, 0.3), 0xc9a24b, 0, t + bh + 0.1, -d / 2 + 0.3);
    // deck seams: the stage is built from whole 1.2 x 2.4 m decks (data/footprints.json). Drawn as thin boxes merged into the stage mesh.
    var dk = (ctx.P.config().stage) || {}, dw = dk.deck_w || 1.2, dd = dk.deck_d || 2.4, sw = 0.025, x, z;
    for (x = -w / 2 + dw; x < w / 2 - 0.01; x += dw) add(new THREE.BoxGeometry(sw, 0.012, d), 0x8a7650, x, t + 0.046, 0);
    for (z = -d / 2 + dd; z < d / 2 - 0.01; z += dd) add(new THREE.BoxGeometry(w, 0.012, sw), 0x8a7650, 0, t + 0.046, z);
    var solid = new THREE.Mesh(mergeGeometries(parts), mSolid); solid.userData.ref = g.userData.ref; g.add(solid); parts.forEach(function (q) { q.dispose(); });
    backdrop = new THREE.Mesh(new THREE.PlaneGeometry(w, bh), mBack); backdrop.position.set(0, t + bh / 2, -d / 2 + 0.1); backdrop.userData.ref = g.userData.ref; g.add(backdrop);
    fit(mBack.map);
  }
  function backdropH(S) { var f = S.stageDesign ? ctx.P.footprint(S.stageDesign).h : 3.8, cap = ctx.P.trussHeight(ctx.P.venue().type) - 0.6 - 0.35; return Math.max(2.2, Math.min(f, cap)); }
  return {
    group: g,
    update: function (S) { var hg = backdropH(S), k = S.stage.w + 'x' + S.stage.h + 'x' + hg; if (k !== key) { key = k; rebuild(S.stage.w, S.stage.h, hg); } if (g.userData.design !== S.stageDesign) { g.userData.design = S.stageDesign; setDesign(S.stageDesign); } }
  };
}
export function createDance(ctx) {
  textures(); var m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, 1), new THREE.MeshLambertMaterial({ map: danceTex })); m.userData.ref = { kind: 'dance', id: 'dance' }; ctx.scene.add(m);
  var size = 0;
  return { mesh: m, update: function (S) { var d = S.danceRect; m.visible = !!d; if (d && d.w !== size) { size = d.w; m.scale.set(d.w, 1, d.h); m.material.map.repeat.set(d.w / 4, d.h / 4); m.material.map.needsUpdate = true; } } };
}
