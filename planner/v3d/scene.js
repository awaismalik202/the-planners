/* Renderer, camera, orbit controls, render-on-demand loop, resize, context loss.
   Coordinate mapping (one place): plan (x, y) -> Three (X = x, Y = 0, Z = y). Plan rotation is clockwise on screen (SVG),
   so object.rotation.y = -rot. */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { getTier } from './quality.js';
import { createDebug } from './debug.js';

export const rotY = function (rot) { return -rot; };
export function ease(t) { return 1 - Math.pow(1 - t, 3); }

export function createScene(host, canvas, P) {
  var tier = getTier(), debug = /[?&]debug=1/.test(location.search);
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: tier.antialias, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, tier.dprCap));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0xefe6d6, 1);
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0xefe6d6);
  var camera = new THREE.PerspectiveCamera(42, 1.6, 0.3, 400);
  camera.position.set(18, 30, 50); // real pose set by presets

  var hemi = new THREE.HemisphereLight(0xfff3df, 0xbfae92, 2.1); scene.add(hemi);
  var sun = new THREE.DirectionalLight(0xffe2b8, 1.9); sun.position.set(-20, 40, 30); scene.add(sun);

  var ctx = { THREE: THREE, P: P, host: host, canvas: canvas, renderer: renderer, scene: scene, camera: camera, tier: tier, debug: debug, visible: false, size: { w: 1, h: 1 } };
  var fns = [], raf = 0, needs = true, last = 0, camAnim = null, dbg = debug ? createDebug(ctx, host) : null;

  // Controls are created AFTER interact.js registers its own pointerdown (see view3d.js), so we can disable them first.
  ctx.makeControls = function () {
    var c = new OrbitControls(camera, canvas);
    c.enableDamping = !P.REDUCED; c.dampingFactor = 0.09; c.maxPolarAngle = 1.5; c.minDistance = 3; c.screenSpacePanning = false;
    c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    c.addEventListener('change', function () { ctx.requestRender(); });
    ctx.controls = c; return c;
  };
  ctx.onFrame = function (fn) { fns.push(fn); };
  ctx.requestRender = function () { needs = true; if (!raf && ctx.visible) raf = requestAnimationFrame(frame); };
  function frame(t) {
    raf = 0; if (!ctx.visible) return;
    var dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016); last = t; var more = false;
    if (camAnim) { camAnim.t += dt / camAnim.dur; var k = camAnim.t >= 1 ? 1 : ease(camAnim.t); camera.position.lerpVectors(camAnim.p0, camAnim.p1, k); ctx.controls.target.lerpVectors(camAnim.t0, camAnim.t1, k); if (camAnim.t >= 1) camAnim = null; else more = true; camera.lookAt(ctx.controls.target); needs = true; }
    if (ctx.controls && ctx.controls.update()) more = true;
    for (var i = 0; i < fns.length; i++) if (fns[i](dt)) more = true;
    if (needs || more || debug) { renderer.render(scene, camera); needs = false; if (dbg) dbg.tick(); }
    if (more || debug) raf = requestAnimationFrame(frame); else last = 0;
  }
  ctx.moveCamera = function (pos, target, instant) {
    if (instant || P.REDUCED) { camAnim = null; camera.position.copy(pos); ctx.controls.target.copy(target); camera.lookAt(target); ctx.controls.update(); }
    else camAnim = { t: 0, dur: 0.65, p0: camera.position.clone(), p1: pos.clone(), t0: ctx.controls.target.clone(), t1: target.clone() };
    ctx.requestRender();
  };
  /* Stop a camera glide where it is (camera and target stay at their current interpolated pose). */
  ctx.cancelCameraTween = function () { if (camAnim) { camAnim = null; ctx.requestRender(); } };
  ctx.isTweening = function () { return camAnim !== null; };
  ctx.resize = function () {
    var r = host.getBoundingClientRect(), w = Math.max(2, Math.round(r.width)), h = Math.max(2, Math.round(r.height));
    ctx.size.w = w; ctx.size.h = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); ctx.requestRender();
  };
  var ro = window.ResizeObserver ? new ResizeObserver(function () { if (ctx.visible) ctx.resize(); }) : null; if (ro) ro.observe(host);
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); ctx.lost = true; });
  canvas.addEventListener('webglcontextrestored', function () { ctx.lost = false; ctx.requestRender(); });
  ctx.setVisible = function (v) { ctx.visible = v; if (v) { ctx.resize(); ctx.requestRender(); } else if (raf) { cancelAnimationFrame(raf); raf = 0; } };
  ctx.renderNow = function () { renderer.render(scene, camera); };
  var disposed = false;
  ctx.dispose = function () {
    if (disposed) return; disposed = true; // safe to call twice (interact.js may also dispose the controls)
    camAnim = null;
    if (ctx.controls) { try { ctx.controls.dispose(); } catch (e) {} }
    if (ro) ro.disconnect(); if (dbg) dbg.dispose(); renderer.dispose();
  };
  return ctx;
}
