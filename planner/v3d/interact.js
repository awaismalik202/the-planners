/* Pointer / keyboard interaction for the 3D view (owner: Sam). All edits go through window.Planner (P); this module
   holds ids only ({kind, id}) and re-reads P.info()/P.state() on every event, never object refs across events.
   - Picking: raycast against sync.pickables() (instanced meshes resolve instanceId -> {kind, id} via sync.resolve).
   - Tap selects, tap on empty floor deselects. Drag on the floor plane: live P.setPos(..., true), one P.commit() on
     release (one undo step). Snap and clamping are P.setPos's, so they match the 2D plan.
   - Rotate: gold ring handle around the selected item (P.setRot live, commit on release; P's 15-degree snap, or
     {noSnap:true} while Shift is held), the toolbar buttons and Q / E (15 degrees, Shift = 5 degrees fine). Keys are
     ignored while focus is in a form field.
   - Screen-reader announcements (P.announce) fire once per committed action, never during a live drag; all English
     strings live in TEXT below so a Roman Urdu set can be added in one place.
   - Touch: one finger on an item drags it, one finger on empty floor orbits, two fingers pinch / pan (OrbitControls).
     Two-finger twist-to-rotate only behind ?twist=1 (approved default: off).
   - Camera presets are lerp targets via ctx.moveCamera (not teleports); orbit is clamped to the venue.
   - Render on demand only (ctx.requestRender); the only continuous frames are the scene's camera tween / easing.
   - Draw-call budget: the rotate handle is ONE opaque mesh (arc + knob merged), visible only with a selection. */
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';

var STEP = Math.PI / 12, FINE = Math.PI / 36, HANDLE_GAP = 0.45;
/* All announcement strings (English). {item} is P.label(s). Add a Roman Urdu set here later and pick it in say(). */
var TEXT = {
  select: function (item) { return item + ' selected. Arrow keys move, Q or E rotates.'; },
  rotate: function (item, deg) { return item + ' turned to ' + deg + '\u00B0.'; },
  camera: function (name) { return 'Camera view: ' + name + '.'; },
  cameraNames: { overview: 'Overview', top: 'Top', entrance: 'Entrance', stage: 'Stage', guest: 'Guest view' }
};
function degOf(rad) { var d = Math.round(rad * 180 / Math.PI) % 360; return d < 0 ? d + 360 : d; }
function wrapA(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function inField(t) { return !!(t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable || (t.closest && t.closest('dialog')))); }
function keyOf(s) { return s.kind === 'table' ? 't:' + s.id : s.kind === 'chair' ? 'c:' + s.id : s.kind === 'prop' ? 'p:' + s.id : s.kind; }

export function createInteract(ctx, P, sync, room, walk) {
  var canvas = ctx.canvas, host = ctx.host, camera = ctx.camera, rc = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), v3 = new THREE.Vector3(), nd = new THREE.Vector2();
  var TWIST = /[?&]twist=1(&|$)/.test(location.search), coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  var drag = null, tap = null, hoverT = 0, touches = {}, venueKey = '';
  var tb = host.querySelector('#seltb'), tbName = host.querySelector('#seltb-name');
  var offs = [];
  function on(el, type, fn, opt) { if (!el) return; el.addEventListener(type, fn, opt); offs.push(function () { el.removeEventListener(type, fn, opt); }); }
  function nTouches() { var n = 0; for (var k in touches) n++; return n; }
  function thresh(e) { return e.pointerType === 'mouse' ? 5 : 9; }

  function setNdc(e) { var r = canvas.getBoundingClientRect(); nd.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height * 2 - 1)); rc.setFromCamera(nd, camera); }
  function pick(e) {
    setNdc(e); var hits = rc.intersectObjects(sync.pickables(), true);
    for (var i = 0; i < hits.length; i++) { var ref = sync.resolve(hits[i]); if (ref) return ref; } return null;
  }
  function ground(e) { setNdc(e); return rc.ray.intersectPlane(plane, v3) ? v3 : null; }

  // ---- rotate handle: gold arc + knob, one mesh, one draw call (opaque, so no transparent double-side 2-pass) ----
  var hMat = new THREE.MeshBasicMaterial({ color: 0xc9a24b, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
  var handle = new THREE.Mesh(new THREE.BufferGeometry(), hMat), handleKey = '';
  handle.renderOrder = 7; handle.visible = false; handle.frustumCulled = false; handle.name = 'rotate-handle'; ctx.scene.add(handle);
  function handleR(info) { return Math.max(info.hw, info.hh, 0.3) + 0.12 + HANDLE_GAP; }
  function buildHandle(R, kr) {
    var k = R.toFixed(2) + '|' + kr.toFixed(2); if (k === handleKey) return; handleKey = k;
    var arcLen = Math.min(1.6, (kr * 9) / R), w = Math.max(0.025, kr * 0.16);
    /* XY plane, knob at (0, +R); rotateX(+90deg) maps y -> z, so the knob sits at local z = +R, which with
       rotation.y = -rot lands at plan (x - R sin rot, y + R cos rot): the item's front (same as the stage front in
       interact presets / chair seats), i.e. toward the camera in Overview, away from the toolbar above the item. */
    var arc = new THREE.RingGeometry(R - w, R + w, 32, 1, Math.PI / 2 - arcLen / 2, arcLen);
    var knob = new THREE.CircleGeometry(kr, 20).translate(0, R, 0);
    var dot = new THREE.RingGeometry(kr * 1.15, kr * 1.3, 24).translate(0, R, 0); /* thin halo: reads as a grab target at grazing angles */
    var g = mergeGeometries([arc, knob, dot]); arc.dispose(); knob.dispose(); dot.dispose();
    g.rotateX(Math.PI / 2); handle.geometry.dispose(); handle.geometry = g;
  }
  function knobRadius(x, y) {
    var d = camera.position.distanceTo(v3.set(x, 0, y)), wpp = 2 * d * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, ctx.size.h);
    var r = (coarse ? 20 : 12) * wpp; r = Math.max(0.16, Math.min(1.4, r)); return Math.round(r * 20) / 20;
  }
  function placeHandle() {
    var s = P.getSel(), info = s && P.info(s);
    if (!info || !ctx.visible || (drag && drag.mode === 'move')) { handle.visible = false; return; }
    var d = sync.disp()[keyOf(s)], x = d && s.kind !== 'tchair' ? d.x : info.x, y = d && s.kind !== 'tchair' ? d.y : info.y, rot = drag ? info.rot : d && s.kind !== 'tchair' ? d.rot : info.rot;
    buildHandle(handleR(info), knobRadius(x, y)); handle.position.set(x, 0.08, y); handle.rotation.y = -rot; handle.visible = true;
  }
  function hitHandle(e) { if (!handle.visible) return false; setNdc(e); return rc.intersectObject(handle, false).length > 0; }
  function angleAt(e, info) { var g = ground(e); return g ? Math.atan2(-(g.x - info.x), g.z - info.y) : null; }

  function cancelTween() { if (ctx.isTweening && ctx.isTweening()) ctx.cancelCameraTween(); }
  /* One announcement per committed action. Never called from a live (pointermove) path. */
  function say(text) { if (P.announce && text) P.announce(text); }
  function sayRotation(s) { var i = s && P.info(s); if (i) say(TEXT.rotate(P.label(s), degOf(i.rot))); }
  /* Rotate by a delta through P (exact step, no snap), committed as one undo step. Returns the (possibly re-ided) selection. */
  function turn(s, delta) {
    var i = P.info(s); if (!i) return s; var ns = P.setRot(s, i.rot + delta, false, { noSnap: true }) || s; sayRotation(ns); return ns;
  }
  function endGesture(commit) {
    if (!drag) return; var d = drag; drag = null;
    if (commit && d.moved) P.commit();
    if (commit) { if (d.mode === 'move' && d.newSel && P.info(d.sel)) say(TEXT.select(P.label(d.sel))); else if (d.moved && (d.mode === 'rot' || d.mode === 'twist')) sayRotation(d.sel); }
    ctx.controls.enabled = true; host.classList.remove('dragging');
    try { if (canvas.hasPointerCapture(d.id)) canvas.releasePointerCapture(d.id); } catch (er) {}
    ctx.requestRender();
  }

  function down(e) {
    if (e.pointerType === 'touch') touches[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (drag) {
      if (e.pointerType === 'touch' && drag.pt === 'touch' && drag.mode !== 'twist') {
        var info = P.info(drag.sel);
        if (TWIST && info) { var p1 = touches[drag.id]; if (p1) { drag.mode = 'twist'; drag.id2 = e.pointerId; drag.a0 = Math.atan2(e.clientY - p1.y, e.clientX - p1.x); drag.rot0 = info.rot; e.preventDefault(); return; } }
        /* second finger during an item drag: keep what was dragged (one undo step) and hand over to OrbitControls */
        endGesture(true);
      }
      return;
    }
    if (e.pointerType === 'touch' && nTouches() > 1) { tap = null; return; } // second finger of an orbit / pinch: OrbitControls' gesture
    if (e.button !== 0) return;
    canvas.focus({ preventScroll: true }); cancelTween();
    var sel = P.getSel(), sInfo = sel && P.info(sel);
    if (sInfo && hitHandle(e)) {
      var a = angleAt(e, sInfo); if (a === null) return;
      ctx.controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
      drag = { mode: 'rot', id: e.pointerId, pt: e.pointerType, sel: { kind: sel.kind, id: sel.id }, a0: a, rot0: sInfo.rot, moved: false };
      host.classList.add('dragging'); e.preventDefault(); return;
    }
    var ref = pick(e);
    if (ref) {
      ctx.controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
      var prevSel = P.getSel(), newSel = !(prevSel && prevSel.kind === ref.kind && prevSel.id === ref.id);
      P.setSel(ref); var info2 = P.info(P.getSel()), g = ground(e);
      drag = { mode: 'move', newSel: newSel, id: e.pointerId, pt: e.pointerType, sel: { kind: ref.kind, id: ref.id }, ox: g && info2 ? info2.x - g.x : 0, oy: g && info2 ? info2.y - g.z : 0, sx: e.clientX, sy: e.clientY, moved: false };
      e.preventDefault();
    } else tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
  }
  function move(e) {
    if (touches[e.pointerId]) { touches[e.pointerId].x = e.clientX; touches[e.pointerId].y = e.clientY; }
    if (drag && drag.mode === 'twist' && (e.pointerId === drag.id || e.pointerId === drag.id2)) {
      var p1 = touches[drag.id], p2 = touches[drag.id2]; if (!p1 || !p2) return;
      /* screen clockwise == plan clockwise (camera is always above the floor: maxPolarAngle < PI/2) */
      var da = wrapA(Math.atan2(p2.y - p1.y, p2.x - p1.x) - drag.a0); if (!drag.moved && Math.abs(da) < 0.05) return;
      drag.moved = true; drag.sel = P.setRot(drag.sel, drag.rot0 + da, true) || drag.sel; return;
    }
    if (drag && e.pointerId === drag.id) {
      if (drag.mode === 'rot') {
        var info = P.info(drag.sel); if (!info) return; var a = angleAt(e, info); if (a === null) return;
        var d = wrapA(a - drag.a0); if (!drag.moved && Math.abs(d) < 0.03) return;
        if (!drag.moved) { drag.moved = true; }
        /* accumulate so dragging past +-180 keeps turning */
        drag.acc = (drag.acc || 0) + d; drag.a0 = a;
        drag.sel = P.setRot(drag.sel, drag.rot0 + drag.acc, true, e.shiftKey ? { noSnap: true } : undefined) || drag.sel; return;
      }
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < thresh(e)) return;
      if (!drag.moved) host.classList.add('dragging');
      drag.moved = true; var g = ground(e); if (g) drag.sel = P.setPos(drag.sel, g.x + drag.ox, g.z + drag.oy, true) || drag.sel; return;
    }
    if (tap && tap.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > thresh(e)) tap = null;
    if (e.buttons === 0 && e.pointerType === 'mouse') { var n = performance.now(); if (n - hoverT > 70) { hoverT = n; canvas.style.cursor = hitHandle(e) ? 'ew-resize' : pick(e) ? 'pointer' : 'grab'; } }
  }
  function up(e) {
    delete touches[e.pointerId];
    if (drag && (e.pointerId === drag.id || e.pointerId === drag.id2)) { endGesture(e.type !== 'pointercancel' || drag.moved); return; }
    if (tap && tap.id === e.pointerId) { if (e.type === 'pointerup' && performance.now() - tap.t < 450 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < thresh(e)) P.setSel(null); tap = null; }
  }
  // Registered BEFORE OrbitControls so it can disable the controls first (see scene.makeControls).
  on(canvas, 'pointerdown', down); on(canvas, 'pointermove', move); on(canvas, 'pointerup', up); on(canvas, 'pointercancel', up);
  on(canvas, 'lostpointercapture', function (e) { if (drag && e.pointerId === drag.id && drag.mode !== 'twist') endGesture(true); });
  on(canvas, 'contextmenu', function (e) { e.preventDefault(); });
  var controls = ctx.makeControls();

  // ---- keyboard: Q / E rotate the selection (Shift = fine). Captured on window so the shared 2D handler in
  //      planner.js (15 degrees only) does not rotate a second time while the 3D view is showing. ----
  on(window, 'keydown', function (e) {
    if (!ctx.visible || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || inField(e.target)) return;
    var k = (e.key || '').toLowerCase(); if (k !== 'q' && k !== 'e') return;
    var a = document.activeElement; if (!(a === document.body || a === canvas || host.contains(a))) return;
    var s = P.getSel(); if (!s) return;
    e.preventDefault(); e.stopPropagation(); if (drag) return;
    turn(s, (k === 'q' ? -1 : 1) * (e.shiftKey ? FINE : STEP));
  }, true);

  // ---- drop from the inventory panel ----
  var dropRing = host.querySelector('#drop-ring');
  function isDecor(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'text/plain') >= 0; }
  on(host, 'dragover', function (e) { if (!isDecor(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; dropRing.hidden = false; });
  on(host, 'dragleave', function (e) { if (!host.contains(e.relatedTarget)) dropRing.hidden = true; });
  on(host, 'drop', function (e) {
    dropRing.hidden = true; if (!isDecor(e)) return; e.preventDefault(); var d = e.dataTransfer.getData('text/plain') || '';
    if (d.indexOf('tp-decor:') !== 0) return; var g = ground(e); if (g) P.addProp(d.slice(9), g.x, g.z);
  });

  // ---- floating toolbar (Shift-click rotates 5 degrees) ----
  on(tb, 'click', function (e) {
    var b = e.target.closest('button[data-act]'); if (!b) return; var s = P.getSel(); if (!s) return;
    var a = b.getAttribute('data-act'), st = e.shiftKey ? FINE : STEP;
    if (a === 'left') turn(s, -st); else if (a === 'right') turn(s, st); else if (a === 'dup') P.duplicate(s); else if (a === 'del') P.remove(s); // dup / del commit and announce themselves
  });
  function placeToolbar() {
    var s = P.getSel(), info = s && P.info(s);
    if (!info || drag || !ctx.visible) { tb.hidden = true; return; }
    var d = sync.disp(), p = d[keyOf(s)], x = p ? p.x : info.x, y = p ? p.y : info.y;
    var hgt = s.kind === 'stage' ? 4.6 : s.kind === 'prop' ? 2.2 : 1.7; v3.set(x, hgt, y).project(camera);
    if (v3.z > 1) { tb.hidden = true; return; }
    tb.hidden = false; tbName.textContent = P.label(s); var w = ctx.size.w, h = ctx.size.h, px = (v3.x * 0.5 + 0.5) * w, py = (-v3.y * 0.5 + 0.5) * h;
    var half = (tb.offsetWidth || 220) / 2; px = Math.max(half + 4, Math.min(w - half - 4, px)); py = Math.max((tb.offsetHeight || 44) + 50, Math.min(h - 40, py));
    tb.style.left = px + 'px'; tb.style.top = py + 'px';
    host.querySelector('[data-act=dup]').disabled = !info.canDup; host.querySelector('[data-act=del]').disabled = !info.canDel;
  }

  // ---- camera presets (lerp targets, not teleports) and orbit clamps ----
  function fitDist() { var v = P.venue(), t = Math.tan(camera.fov * Math.PI / 360); return Math.max(v.h / 2 / t, v.w / 2 / (t * Math.max(camera.aspect, 0.6))) * 1.12; }
  var cur = 'overview';
  function limits() {
    var v = P.venue(); venueKey = v.w + 'x' + v.h;
    controls.maxDistance = Math.max(v.w, v.h) * 1.7 + 20; controls.minDistance = Math.max(2, Math.min(4, Math.min(v.w, v.h) * 0.12));
    controls.maxPolarAngle = Math.PI / 2 - 0.07; // camera never reaches the floor
  }
  function preset(name, instant) {
    var S = P.state(), v = P.venue(), R = fitDist(), tgt = new THREE.Vector3(v.w / 2, 0, v.h / 2), pos = new THREE.Vector3(); cur = name; limits();
    if (name === 'top') { pos.set(v.w / 2, R * 0.98, v.h / 2 + 0.01); }
    else if (name === 'entrance') { tgt.set(v.w / 2, 1.4, v.h * 0.25); pos.set(v.w / 2, 1.8, v.h - 0.8); }
    else if (name === 'stage') { var st = S.stage, f = { x: -Math.sin(st.rot), y: Math.cos(st.rot) }; pos.set(st.x + f.x * 0.8, 2.6, st.y + f.y * 0.8); tgt.set(st.x + f.x * 22, 1.2, st.y + f.y * 22); }
    else if (name === 'guest') {
      /* seated eye height 1.25 m; target kept below eye height so the orbit polar clamp does not lift the camera */
      var ts = S.tables.slice().sort(function (a, b) { return Math.hypot(a.x - S.stage.x, a.y - S.stage.y) - Math.hypot(b.x - S.stage.x, b.y - S.stage.y); }), t = ts[Math.min(ts.length - 1, Math.floor(ts.length / 3))];
      if (t) { var sf = { x: S.stage.x - t.x, y: S.stage.y - t.y }, L = Math.hypot(sf.x, sf.y) || 1; pos.set(t.x - sf.x / L * 1.3, 1.25, t.y - sf.y / L * 1.3); }
      else pos.set(v.w / 2, 1.25, v.h * 0.6);
      tgt.set(S.stage.x, 1.0, S.stage.y);
    } else { cur = 'overview'; pos.set(v.w / 2, R * 0.82, v.h / 2 + R * 0.62); }
    tgt.x = Math.max(0, Math.min(v.w, tgt.x)); tgt.z = Math.max(0, Math.min(v.h, tgt.z));
    ctx.moveCamera(pos, tgt, instant);
    if (!instant) say(TEXT.camera(TEXT.cameraNames[cur]));
    host.querySelectorAll('[data-cam]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-cam') === name)); });
    host.querySelectorAll('[data-mode]:not([data-mode=walk])').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === (name === 'guest' ? 'guest' : 'orbit'))); });
  }
  host.querySelectorAll('[data-cam]').forEach(function (b) { on(b, 'click', function () { preset(b.getAttribute('data-cam')); }); });
  host.querySelectorAll('[data-mode]').forEach(function (b) {
    var m = b.getAttribute('data-mode'); if (m === 'walk' && !walk.available) b.hidden = true;
    on(b, 'click', function () { if (m === 'guest') preset('guest'); else if (m === 'orbit') preset(cur === 'guest' ? 'overview' : cur); });
  });
  var gn = host.querySelector('#guest-next'); if (gn) gn.hidden = true;
  on(host.querySelector('#scene-shot'), 'click', function () { var u = P.view.snapshot({ w: 1600, h: 1000 }), a = document.createElement('a'); a.href = u; a.download = 'the-planners-3d-view.png'; a.click(); });

  function spawnPoint() { var r = canvas.getBoundingClientRect(); setNdc({ clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.58 }); if (!rc.ray.intersectPlane(plane, v3)) return null; var v = P.venue(); return { x: Math.max(1, Math.min(v.w - 1, v3.x)), y: Math.max(1, Math.min(v.h - 1, v3.z)) }; }
  function frame() {
    var v = P.venue(); if (v.w + 'x' + v.h !== venueKey) limits();
    controls.target.x = Math.max(0, Math.min(v.w, controls.target.x)); controls.target.z = Math.max(0, Math.min(v.h, controls.target.z)); controls.target.y = Math.max(0, Math.min(4, controls.target.y));
    placeToolbar(); placeHandle();
    var hint = host.querySelector('#scene-hint'); if (hint && !hint.fade && performance.now() - t0 > 9000) { hint.classList.add('fade'); hint.fade = true; } return false;
  }
  var t0 = performance.now();

  // ---- teardown: view3d.js calls hide() from view.hide and destroy() from view.destroy (ctx.dispose then disposes the controls) ----
  function hide() { endGesture(true); tap = null; touches = {}; handle.visible = false; if (tb) tb.hidden = true; }
  function destroy() {
    hide(); offs.forEach(function (f) { f(); }); offs = [];
    ctx.scene.remove(handle); handle.geometry.dispose(); hMat.dispose();
  }

  return { preset: preset, spawnPoint: spawnPoint, frame: frame, placeToolbar: placeToolbar, hide: hide, destroy: destroy };
}
