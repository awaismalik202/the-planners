/* Parametric low-poly prop generators (no GLB). Each generator returns ONE merged, vertex-coloured geometry so a whole
   prop type is one InstancedMesh draw call. Items that have a designer cut-out (item.cutout) are drawn as camera-facing
   sprites instead (capped by tier.maxSprites); everything else uses these stand-ins. The 3D view is indicative only. */
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';

var GOLD = '#c9a24b', GOLD2 = '#e2c27a', WOOD = '#8a6a45', GLASS = '#cfe3e6', IVORY = '#f4ede0', LEAF = '#4f7d45', FLAME = '#ffd98a';
var WHITE_C = '#ffffff';
function part(geo, color, x, y, z, sx, sy, sz, mask) {
  var g = geo.index ? geo.toNonIndexed() : geo.clone(); if (sx) g.scale(sx, sy == null ? sx : sy, sz == null ? sx : sz); g.translate(x || 0, y || 0, z || 0);
  var n = g.attributes.position.count, c = new THREE.Color(color), a = new Float32Array(n * 3);
  for (var i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  var tm = new Float32Array(n); if (mask) tm.fill(1); g.setAttribute('tintMask', new THREE.BufferAttribute(tm, 1));
  for (var k in g.attributes) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
  return g;
}
function cyl(rt, rb, h, color, y, seg) { return part(new THREE.CylinderGeometry(rt, rb, h, seg || 10), color, 0, y); }
function box(w, h, d, color, x, y, z) { return part(new THREE.BoxGeometry(w, h, d), color, x, y, z); }
function sph(r, color, x, y, z, sy) { return part(new THREE.SphereGeometry(r, 8, 6), color, x, y, z, 1, sy || 1, 1); }
function lathe(pts, color, seg) { return part(new THREE.LatheGeometry(pts.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), seg || 10), color, 0, 0); }
/* masked variants: the part is white and takes the item tint per instance (see tintDefaults) */
function cylM(rt, rb, h, color, y, seg) { return part(new THREE.CylinderGeometry(rt, rb, h, seg || 10), color, 0, y, 0, 0, 0, 0, 1); }
function boxM(w, h, d, color, x, y, z) { return part(new THREE.BoxGeometry(w, h, d), color, x, y, z, 0, 0, 0, 1); }
function sphM(r, color, x, y, z, sy) { return part(new THREE.SphereGeometry(r, 8, 6), color, x, y, z, 1, sy || 1, 1, 1); }
function latheM(pts, color, seg) { return part(new THREE.LatheGeometry(pts.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), seg || 10), color, 0, 0, 0, 0, 0, 0, 1); }
function merge(list) { var g = mergeGeometries(list); list.forEach(function (l) { l.dispose(); }); return g; }

var GEN = {
  chandelier: function (t) { // top at y = 0, hangs down 2.2 m
    var l = [cyl(0.06, 0.06, 0.15, GOLD, -0.08), cyl(0.5, 0.5, 0.1, GOLD, -1.1), part(new THREE.ConeGeometry(0.55, 0.55, 12), WHITE_C, 0, -1.45, 0, 0, 0, 0, 1), cyl(0.62, 0.62, 0.08, GOLD, -1.78), part(new THREE.ConeGeometry(0.35, 0.8, 10, 1, true).rotateX(Math.PI), GLASS, 0, -2.15, 0), cyl(0.03, 0.03, 0.9, GOLD, -0.6)];
    for (var i = 0; i < 8; i++) { var a = i / 8 * 6.283; l.push(sph(0.08, FLAME, Math.cos(a) * 0.55, -1.05, Math.sin(a) * 0.55), cyl(0.02, 0.02, 0.35, GOLD, -0.9).translate(Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55)); }
    return merge(l);
  },
  hanging: function (t) { var l = []; for (var i = 0; i < 5; i++) { var a = i * 1.26, x = Math.cos(a) * 0.25, z = Math.sin(a) * 0.25; l.push(cyl(0.012, 0.012, 2.0, '#d8d0b8', -1.0).translate(x, 0, z)); for (var k = 0; k < 6; k++) l.push(k % 2 ? sphM(0.08, WHITE_C, x, -0.4 - k * 0.3, z) : sph(0.08, '#7fa86b', x, -0.4 - k * 0.3, z)); } return merge(l); },
  shamadan: function (t) { return merge([latheM([[0.001, 0], [0.22, 0], [0.24, 0.1], [0.34, 0.9], [0.3, 1.1]], WHITE_C, 12), cyl(0.2, 0.2, 0.05, GOLD, 0.02)]); },
  candlestand: function (t) { return merge([cyl(0.22, 0.26, 0.06, GOLD, 0.03), cyl(0.04, 0.05, 1.0, GOLD, 0.55), cylM(0.16, 0.12, 0.2, WHITE_C, 1.12), cyl(0.04, 0.04, 0.3, IVORY, 1.3), sph(0.045, FLAME, 0, 1.5, 0, 1.6)]); },
  lantern: function () { return merge([cyl(0.2, 0.22, 0.05, GOLD, 0.03), box(0.34, 0.8, 0.34, GOLD, 0, 0.45, 0), box(0.26, 0.7, 0.26, FLAME, 0, 0.45, 0), part(new THREE.ConeGeometry(0.28, 0.2, 4), GOLD, 0, 0.95), cyl(0.02, 0.02, 0.15, GOLD, 1.08)]); },
  vase: function (t) { return merge([latheM([[0.001, 0], [0.16, 0], [0.12, 0.25], [0.28, 0.55], [0.2, 0.95], [0.26, 1.15]], WHITE_C, 12), sph(0.16, '#7ea36b', 0, 1.3, 0, 1.4)]); },
  jar: function (t) { return merge([latheM([[0.001, 0], [0.18, 0], [0.3, 0.3], [0.26, 0.6], [0.16, 0.7]], WHITE_C, 12), cyl(0.18, 0.18, 0.08, GOLD, 0.74), sph(0.06, GOLD, 0, 0.85)]); },
  flora: function (t) { var l = [cyl(0.015, 0.02, 0.9, LEAF, 0.45), cyl(0.07, 0.12, 0.3, GOLD, 0.15)]; for (var i = 0; i < 7; i++) { var a = i / 7 * 6.283; l.push(sphM(0.15, WHITE_C, Math.cos(a) * 0.22, 0.95 + (i % 3) * 0.1, Math.sin(a) * 0.22)); } l.push(sphM(0.2, WHITE_C, 0, 1.15, 0), part(new THREE.ConeGeometry(0.3, 0.5, 6), LEAF, 0, 0.55, 0)); return merge(l); },
  foliage: function () { var l = [cyl(0.02, 0.03, 0.6, '#6b5a3a', 0.3), cyl(0.1, 0.14, 0.25, GOLD, 0.12)]; for (var i = 0; i < 6; i++) { var a = i / 6 * 6.283; l.push(sph(0.18, LEAF, Math.cos(a) * 0.2, 0.8 + (i % 2) * 0.2, Math.sin(a) * 0.2, 1.4)); } return merge(l); },
  rack: function () { var l = [box(0.05, 1.8, 0.4, '#2d2a28', -0.65, 0.9, 0), box(0.05, 1.8, 0.4, '#2d2a28', 0.65, 0.9, 0)]; for (var i = 0; i < 4; i++) l.push(box(1.35, 0.05, 0.42, WOOD, 0, 0.1 + i * 0.55, 0)); return merge(l); },
  sidetable: function (t) { return merge([cylM(0.4, 0.4, 0.05, WHITE_C, 0.75), cylM(0.05, 0.08, 0.7, WHITE_C, 0.38), cylM(0.28, 0.3, 0.05, WHITE_C, 0.03)]); },
  panel: function (t) { return merge([boxM(2.4, 3.0, 0.1, WHITE_C, 0, 1.5, 0), box(2.5, 0.12, 0.16, GOLD, 0, 3.06, 0), box(0.12, 3.0, 0.16, GOLD, -1.24, 1.5, 0), box(0.12, 3.0, 0.16, GOLD, 1.24, 1.5, 0)]); },
  candles: function () { var l = []; for (var i = 0; i < 9; i++) { var x = (i % 3 - 1) * 0.18, z = (Math.floor(i / 3) - 1) * 0.18, h = 0.25 + (i % 4) * 0.12; l.push(cyl(0.05, 0.05, h, IVORY, h / 2).translate(x, 0, z), sph(0.03, FLAME, x, h + 0.04, z, 1.5)); } l.push(cyl(0.34, 0.36, 0.04, GOLD, 0.02)); return merge(l); },
  lampstand: function (t) { return merge([cyl(0.2, 0.24, 0.05, GOLD, 0.03), cyl(0.03, 0.04, 1.4, GOLD, 0.75), part(new THREE.ConeGeometry(0.3, 0.3, 10, 1, true), FLAME, 0, 1.55), sphM(0.1, WHITE_C, 0, 1.5)]); },
  tunnel: function () { var l = []; for (var i = 0; i < 6; i++) { var s = i % 2 ? 1 : -1; l.push(part(new THREE.TorusGeometry(0.9, 0.03, 6, 14, Math.PI), GOLD, 0, 0, 0).translate(0, 0, i * 0.5)); l.push(sph(0.06, FLAME, s * 0.9, 0.05, i * 0.5)); } return merge(l); }
};
var cache = {};
/* ONE geometry per generator (parts merged, colours baked per vertex, tintable parts white + tintMask = 1). The item tint is applied per instance. */
export function genGeometry(gen) { if (!cache[gen]) cache[gen] = GEN[gen](null); return cache[gen]; }
/* colour a tintable part takes when the item has no tint of its own */
export var tintDefaults = { chandelier: GOLD2, hanging: '#f4ede0', shamadan: GLASS, candlestand: GLASS, vase: '#6f8fa8', jar: IVORY, flora: '#c0394a', sidetable: GLASS, panel: '#c98b9b', lampstand: FLAME };

var sizeCache = {};
/* nominal bounding box of a generator's model, used to scale instances to the shared footprint table */
export function genSize(gen) { var k = gen; if (!sizeCache[k]) { var g = genGeometry(gen); g.computeBoundingBox(); var b = g.boundingBox; sizeCache[k] = { w: b.max.x - b.min.x, d: b.max.z - b.min.z, h: Math.max(0.05, b.max.y - b.min.y), minY: b.min.y, maxY: b.max.y }; } return sizeCache[k]; }

/* item -> model: generator, tint, mount, sprite height */
export function modelFor(it) {
  var n = it.name.toLowerCase(), c = it.category, m = { gen: 'lampstand', tint: null, mount: 'floor', sprite: 1.1 };
  if (c === 'chandeliers') m = { gen: 'chandelier', tint: null, mount: 'hanging', sprite: 2.3 };
  else if (c === 'shamadan-glass') m = { gen: 'shamadan', tint: n.indexOf('glass') >= 0 ? '#cfe3e6' : '#e8c27a', mount: 'floor', sprite: 0.9 };
  else if (c === 'candle-stands-lanterns') m = { gen: n.indexOf('lantern') >= 0 ? 'lantern' : 'candlestand', tint: n.indexOf('metal') >= 0 ? '#9aa0a6' : null, mount: 'floor', sprite: 1.5 };
  else if (c === 'vases-pots') m = { gen: 'vase', tint: n.indexOf('blue') >= 0 ? '#6f8fa8' : n.indexOf('sea green') >= 0 ? '#5fa8a0' : n.indexOf('black') >= 0 ? '#2b2b2b' : n.indexOf('white') >= 0 ? '#f4efe6' : n.indexOf('golden') >= 0 ? '#d4aa4a' : n.indexOf('silver') >= 0 ? '#b8bcc0' : '#d8cdb8', mount: 'floor', sprite: 1.1 };
  else if (c === 'candy-jars') m = { gen: 'jar', tint: '#f4ede0', mount: 'floor', sprite: 0.9 };
  else if (c === 'racks-stands') m = { gen: 'rack', tint: null, mount: 'floor', sprite: 1.8 };
  else if (c === 'tables') m = { gen: 'sidetable', tint: n.indexOf('crystal') >= 0 ? '#cfe3e6' : WOOD, mount: 'floor', sprite: 1.0 };
  else if (c === 'panels-drapery') m = { gen: 'panel', tint: n.indexOf('drapery') >= 0 ? '#d6a0ae' : '#d9cdb4', mount: 'floor', sprite: 3.0 };
  else if (c === 'lighting-props') m = n.indexOf('candle tunnel') >= 0 ? { gen: 'tunnel', mount: 'floor', sprite: 1.5 } : n.indexOf('hanging') >= 0 ? { gen: 'hanging', tint: '#d8e6f0', mount: 'hanging', sprite: 2 } : n === 'candles' ? { gen: 'candles', mount: 'floor', sprite: 0.8 } : { gen: 'lampstand', tint: null, mount: 'floor', sprite: 1.5 };
  else if (c === 'florals-foliage') {
    if (n.indexOf('hangings') >= 0) m = { gen: 'hanging', tint: '#f4ede0', mount: 'hanging', sprite: 2 };
    else if (n.indexOf('leaf') >= 0) m = { gen: 'foliage', mount: 'floor', sprite: 1.2 };
    else { var col = n.indexOf('red') >= 0 ? '#c0394a' : n.indexOf('yellow') >= 0 ? '#e5b43b' : n.indexOf('blue') >= 0 ? '#7f9ad0' : n.indexOf('lilac') >= 0 ? '#b79ad0' : n.indexOf('peach') >= 0 ? '#f0b79a' : n.indexOf('pink') >= 0 ? '#e8a3b8' : n.indexOf('white') >= 0 ? '#f4efe6' : '#e6b8c0'; m = { gen: 'flora', tint: col, mount: 'floor', sprite: 1.1 }; }
  }
  m.key = m.gen; return m;
}

/* Table / chair geometry (instanced in sync.js) */
export function tableGeometry(type, R, LW, LD) { return withMask(tableGeometry0(type, R, LW, LD)); }
function tableGeometry0(type, R, LW, LD) {
  var cloth = '#f4ede0', trim = GOLD;
  if (type === 'long') return merge([box(LW, 0.74, LD, cloth, 0, 0.37, 0), box(LW + 0.06, 0.04, LD + 0.06, trim, 0, 0.76, 0), cyl(0.05, 0.05, 0.4, GOLD, 0.98), sph(0.14, '#e8a3b8', 0, 1.25), sph(0.14, '#e8a3b8', 1.2, 1.1).translate(0, 0, 0), sph(0.14, '#e8a3b8', -1.2, 1.1)]);
  return merge([cyl(R - 0.04, R, 0.74, cloth, 0.37, 18), cyl(R + 0.03, R + 0.03, 0.04, trim, 0.76, 18), cyl(0.05, 0.06, 0.4, GOLD, 0.98), sph(0.16, '#e8a3b8', 0, 1.25), sph(0.1, '#c0394a', 0.1, 1.2, 0.05)]);
}
function withMask(g) { if (!g.getAttribute('tintMask')) g.setAttribute('tintMask', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1)); return g; }
export function chairGeometry(lowPoly) { return withMask(chairGeometry0(lowPoly)); }
function chairGeometry0(lowPoly) {
  var l = [box(0.44, 0.06, 0.44, '#f2e9d6', 0, 0.45, 0), box(0.44, 0.5, 0.05, '#d9bf80', 0, 0.72, -0.2)];
  if (!lowPoly) for (var i = 0; i < 4; i++) l.push(box(0.04, 0.45, 0.04, GOLD, (i % 2 ? 1 : -1) * 0.2, 0.225, (i < 2 ? 1 : -1) * 0.2));
  return merge(l);
}
export function cordGeometry() { var g = new THREE.CylinderGeometry(0.012, 0.012, 1, 4); g.translate(0, -0.5, 0); return g; } // top at y=0, length 1 downward
