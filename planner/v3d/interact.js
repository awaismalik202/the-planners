/* Pointer / keyboard interaction for the 3D view: picking, ground-plane drag, tap-to-select, drop-from-inventory,
   floating selection toolbar, camera presets. Core version (orbit + drag + buttons). The rotate-ring handle and
   touch gesture refinements are deferred to the interaction owner. All edits go through window.Planner (P). */
import * as THREE from 'three';

export function createInteract(ctx, P, sync, room, walk) {
  var canvas = ctx.canvas, host = ctx.host, camera = ctx.camera, rc = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), v3 = new THREE.Vector3(), nd = new THREE.Vector2();
  var drag = null, tap = null, hoverT = 0, tb = host.querySelector('#seltb'), tbName = host.querySelector('#seltb-name'), hidingTb = false;
  function setNdc(e) { var r = canvas.getBoundingClientRect(); nd.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height * 2 - 1)); rc.setFromCamera(nd, camera); }
  function pick(e) {
    setNdc(e); var hits = rc.intersectObjects(sync.pickables(), true);
    for (var i = 0; i < hits.length; i++) { var ref = sync.resolve(hits[i]); if (ref) return ref; } return null;
  }
  function ground(e) { setNdc(e); return rc.ray.intersectPlane(plane, v3) ? v3 : null; }

  function down(e) {
    if (e.button !== 0 || drag) return; canvas.focus({ preventScroll: true });
    var ref = pick(e);
    if (ref) {
      ctx.controls.enabled = false; try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
      P.setSel(ref); var info = P.info(P.getSel()), g = ground(e);
      drag = { id: e.pointerId, sel: { kind: ref.kind, id: ref.id }, ox: g && info ? info.x - g.x : 0, oy: g && info ? info.y - g.z : 0, sx: e.clientX, sy: e.clientY, moved: false };
      host.classList.add('dragging'); e.preventDefault();
    } else tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
  }
  function move(e) {
    if (drag && e.pointerId === drag.id) {
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
      drag.moved = true; var g = ground(e); if (g) drag.sel = P.setPos(drag.sel, g.x + drag.ox, g.z + drag.oy, true) || drag.sel; return;
    }
    if (tap && tap.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 6) tap = null;
    if (e.buttons === 0 && e.pointerType === 'mouse') { var n = performance.now(); if (n - hoverT > 70) { hoverT = n; canvas.style.cursor = pick(e) ? 'pointer' : 'grab'; } }
  }
  function up(e) {
    if (drag && e.pointerId === drag.id) { if (drag.moved) P.commit(); drag = null; ctx.controls.enabled = true; host.classList.remove('dragging'); try { canvas.releasePointerCapture(e.pointerId); } catch (er) {} ctx.requestRender(); return; }
    if (tap && tap.id === e.pointerId) { if (performance.now() - tap.t < 450 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 6) P.setSel(null); tap = null; }
  }
  // Registered BEFORE OrbitControls so it can disable the controls first (see scene.makeControls).
  canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  var controls = ctx.makeControls();

  // ---- drop from the inventory panel ----
  var dropRing = host.querySelector('#drop-ring');
  function isDecor(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'text/plain') >= 0; }
  host.addEventListener('dragover', function (e) { if (!isDecor(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; dropRing.hidden = false; });
  host.addEventListener('dragleave', function (e) { if (!host.contains(e.relatedTarget)) dropRing.hidden = true; });
  host.addEventListener('drop', function (e) {
    dropRing.hidden = true; if (!isDecor(e)) return; e.preventDefault(); var d = e.dataTransfer.getData('text/plain') || '';
    if (d.indexOf('tp-decor:') !== 0) return; var g = ground(e); if (g) P.addProp(d.slice(9), g.x, g.z);
  });

  // ---- floating toolbar ----
  tb.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]'); if (!b) return; var s = P.getSel(); if (!s) return;
    var a = b.getAttribute('data-act'); if (a === 'left') P.rotateBy(s, -Math.PI / 12); else if (a === 'right') P.rotateBy(s, Math.PI / 12); else if (a === 'dup') P.duplicate(s); else if (a === 'del') P.remove(s);
    clearTimeout(P._tbt); P._tbt = setTimeout(function () { P.commit(); }, 350);
  });
  function placeToolbar() {
    var s = P.getSel(), info = s && P.info(s);
    if (!info || drag || !ctx.visible) { tb.hidden = true; return; }
    var d = sync.disp(), key = s.kind === 'table' ? 't:' + s.id : s.kind === 'chair' ? 'c:' + s.id : s.kind === 'prop' ? 'p:' + s.id : s.kind, p = d[key], x = p ? p.x : info.x, y = p ? p.y : info.y;
    var hgt = s.kind === 'stage' ? 4.6 : s.kind === 'prop' ? 2.2 : 1.7; v3.set(x, hgt, y).project(camera);
    if (v3.z > 1) { tb.hidden = true; return; }
    tb.hidden = false; tbName.textContent = P.label(s); var w = ctx.size.w, h = ctx.size.h, px = (v3.x * 0.5 + 0.5) * w, py = (-v3.y * 0.5 + 0.5) * h;
    var half = (tb.offsetWidth || 220) / 2; px = Math.max(half + 4, Math.min(w - half - 4, px)); py = Math.max((tb.offsetHeight || 44) + 50, Math.min(h - 40, py));
    tb.style.left = px + 'px'; tb.style.top = py + 'px';
    host.querySelector('[data-act=dup]').disabled = !info.canDup; host.querySelector('[data-act=del]').disabled = !info.canDel;
  }

  // ---- camera presets (lerp targets, not teleports) ----
  function fitDist() { var v = P.venue(), t = Math.tan(camera.fov * Math.PI / 360); return Math.max(v.h / 2 / t, v.w / 2 / (t * Math.max(camera.aspect, 0.6))) * 1.12; }
  var cur = 'overview';
  function limits() { var v = P.venue(); controls.maxDistance = Math.max(v.w, v.h) * 1.7 + 20; }
  function preset(name, instant) {
    var S = P.state(), v = P.venue(), R = fitDist(), tgt = new THREE.Vector3(v.w / 2, 0, v.h / 2), pos = new THREE.Vector3(); cur = name; limits();
    if (name === 'top') { pos.set(v.w / 2, R * 0.98, v.h / 2 + 0.01); }
    else if (name === 'entrance') { tgt.set(v.w / 2, 1.4, v.h * 0.25); pos.set(v.w / 2, 1.8, v.h - 0.8); }
    else if (name === 'stage') { var st = S.stage, f = { x: -Math.sin(st.rot), y: Math.cos(st.rot) }; pos.set(st.x + f.x * 0.8, 2.6, st.y + f.y * 0.8); tgt.set(st.x + f.x * 22, 1.2, st.y + f.y * 22); }
    else if (name === 'guest') {
      var ts = S.tables.slice().sort(function (a, b) { return Math.hypot(a.x - S.stage.x, a.y - S.stage.y) - Math.hypot(b.x - S.stage.x, b.y - S.stage.y); }), t = ts[Math.min(ts.length - 1, Math.floor(ts.length / 3))];
      if (t) { var sf = { x: S.stage.x - t.x, y: S.stage.y - t.y }, L = Math.hypot(sf.x, sf.y) || 1; pos.set(t.x - sf.x / L * 1.3, 1.25, t.y - sf.y / L * 1.3); tgt.set(S.stage.x, 1.8, S.stage.y); } else { pos.set(v.w / 2, 1.4, v.h * 0.6); tgt.set(S.stage.x, 1.8, S.stage.y); }
    } else { cur = 'overview'; pos.set(v.w / 2, R * 0.82, v.h / 2 + R * 0.62); }
    ctx.moveCamera(pos, tgt, instant);
    host.querySelectorAll('[data-cam]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-cam') === name)); });
    host.querySelectorAll('[data-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === (name === 'guest' ? 'guest' : 'orbit'))); });
  }
  host.querySelectorAll('[data-cam]').forEach(function (b) { b.addEventListener('click', function () { preset(b.getAttribute('data-cam')); }); });
  host.querySelectorAll('[data-mode]').forEach(function (b) {
    var m = b.getAttribute('data-mode'); if (m === 'walk' && !walk.available) b.hidden = true;
    b.addEventListener('click', function () { if (m === 'guest') preset('guest'); else if (m === 'orbit') preset(cur === 'guest' ? 'overview' : cur); });
  });
  host.querySelector('#guest-next').hidden = true;
  host.querySelector('#scene-shot').addEventListener('click', function () { var u = P.view.snapshot({ w: 1600, h: 1000 }), a = document.createElement('a'); a.href = u; a.download = 'the-planners-3d-view.png'; a.click(); });

  function spawnPoint() { var r = canvas.getBoundingClientRect(); setNdc({ clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.58 }); if (!rc.ray.intersectPlane(plane, v3)) return null; var v = P.venue(); return { x: Math.max(1, Math.min(v.w - 1, v3.x)), y: Math.max(1, Math.min(v.h - 1, v3.z)) }; }
  function frame() {
    var v = P.venue(); controls.target.x = Math.max(0, Math.min(v.w, controls.target.x)); controls.target.z = Math.max(0, Math.min(v.h, controls.target.z)); controls.target.y = Math.max(0, Math.min(4, controls.target.y));
    placeToolbar(); var hint = host.querySelector('#scene-hint'); if (hint && !hint.fade && performance.now() - P._t0 > 9000) { hint.classList.add('fade'); hint.fade = true; } return false;
  }
  P._t0 = P._t0 || performance.now();
  return { preset: preset, spawnPoint: spawnPoint, frame: frame, placeToolbar: placeToolbar };
}
