/* First-person walk / fly for the 3D view. Owner: walk module (v3d/walk.js only).
   Contract (frozen, see view3d.js): createWalk(ctx, P) -> { available, enter, exit, update }. Extra members are additive.

   How it plugs in without touching other files:
   - Registers its own per-frame callback with ctx.onFrame (render on demand: returns true only while moving, looking or animating).
   - Listens on the existing [data-mode=walk] button (Walk toggles), and exits when any other camera/mode button is used.
   - Covers the canvas with its own pointer layer while active, so interact.js (drag/pick) and OrbitControls never see the gestures.
   - Shadows controls.update while active (OrbitControls.update would re-aim the camera at the orbit target every frame) and restores it on exit.
   - Wraps ctx.setVisible / ctx.dispose so leaving the 3D view or destroying it always exits cleanly.
   Plan -> Three mapping: plan (x, y) -> Three (X = x, Z = y). Plan rotation is clockwise on screen (SVG) and the footprint boxes from P.boxes()
   use the same local axes as planner.js satOverlap, so the collision maths below matches the clash maths. Plan Y is Three Z.
   State held here is plain numbers/ids: colliders are copied out of P.boxes() and rebuilt on P events; no object refs into P state are kept. */
import * as THREE from 'three';
import { PointerLockControls } from '../vendor/PointerLockControls.js';

var EYE = 1.6, RADIUS = 0.3, NEAR = 0.1, FOV = 68, PITCH_MAX = 1.3;
var WALK_SPEED = 2.4, RUN_SPEED = 5.0, FLY_SPEED = 4.0, FLY_FAST = 9.0, VERT_SPEED = 2.6, TURN_RATE = 1.9;
var ACCEL_K = 9, EYE_K = 8, TOUCH_LOOK = 0.0048, DRAG_LOOK = 0.0035, JOY_R = 56, DEAD = 0.1, MIN_EYE = 0.35, CEIL_GAP = 0.3, TRANS_DUR = 0.5, TABLE_TOP_H = 2.4;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function damp(k, dt) { return 1 - Math.exp(-k * dt); } /* frame-rate independent lerp factor */
function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
function typing(t) { return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); }

export function createWalk(ctx, P) {
  var camera = ctx.camera, canvas = ctx.canvas, host = ctx.host, controls = null;
  var state = 'idle'; /* idle | entering | active | exiting */
  var api = { available: true, active: false, flying: false };

  // ---- player ----
  var px = 0, pz = 0, eyeY = EYE, vx = 0, vz = 0, vy = 0, fly = false;
  var keys = {}, joy = { id: null, x0: 0, y0: 0, ax: 0, ay: 0 }, lookPt = { id: null, x: 0, y: 0 }, vbtn = 0 /* -1 down, +1 up (touch buttons) */;
  var orbit = null, trans = null, ui = null, plc = null, lockFailed = false, leaving = false, exitInstant = false;
  var euler = new THREE.Euler(0, 0, 0, 'YXZ'), q1 = new THREE.Quaternion(), tmpV = new THREE.Vector3();
  var venue = { w: 30, h: 20, type: 'hall' }, boxes = [], dirty = true, stage = { x: 0, y: 0 };
  var savedUpdate = null, pressedBefore = null, hintText = '';

  // ---- colliders (plain numbers copied from P; rebuilt lazily after a P event) ----
  function rebuild() {
    dirty = false; var v = P.venue(); venue = { w: v.w, h: v.h, type: v.type }; var list = [];
    try {
      (P.boxes() || []).forEach(function (b) {
        var c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
        list.push({ id: b.kind + (b.id || ''), kind: b.kind, cx: b.cx, cy: b.cy, hw: b.hw, hh: b.hh, c: c, s: s, rad: Math.hypot(b.hw, b.hh) });
      });
    } catch (e) { console.error(e); }
    boxes = list; var st = P.state().stage; if (st) stage = { x: st.x, y: st.y };
  }
  P.on(function (kind) { if (kind !== 'select') dirty = true; if (api.active && (kind === 'venue' || kind === 'restore')) { dirty = true; ctx.requestRender(); } });

  function ceilAt(x, z) { /* same roof maths as room.js ceilingY, used only if ctx.room is not exposed */
    if (ctx.room && ctx.room.ceilingY) return ctx.room.ceilingY(x, z);
    var truss = P.trussHeight(venue.type);
    if (venue.type !== 'marquee') return truss;
    var t = 1 - Math.abs(z - venue.h / 2) / (venue.h / 2), roof = 3.2 + (7 - 3.2) * clamp(t, 0, 1); return Math.min(truss, roof - 0.15);
  }

  // Circle (RADIUS) vs room rectangle + oriented boxes in the XZ plane. Resolves the position and removes the velocity into the surface,
  // so the player slides along walls and table edges. At most 3 passes handles corners.
  function collide(low) {
    for (var pass = 0; pass < 3; pass++) {
      var hit = false;
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i]; if (b.kind !== 'stage' && !low) continue;
        var dx = px - b.cx, dz = pz - b.cy, rr = b.rad + RADIUS; if (dx * dx + dz * dz > rr * rr) continue;
        var lx = dx * b.c + dz * b.s, ly = -dx * b.s + dz * b.c, cx = clamp(lx, -b.hw, b.hw), cy = clamp(ly, -b.hh, b.hh), ex = lx - cx, ey = ly - cy, d2 = ex * ex + ey * ey, nx, ny, push;
        if (d2 >= RADIUS * RADIUS) continue;
        if (d2 > 1e-8) { var d = Math.sqrt(d2); nx = ex / d; ny = ey / d; push = RADIUS - d; }
        else { var ox = b.hw - Math.abs(lx), oy = b.hh - Math.abs(ly); if (ox < oy) { nx = lx < 0 ? -1 : 1; ny = 0; push = ox + RADIUS; } else { nx = 0; ny = ly < 0 ? -1 : 1; push = oy + RADIUS; } }
        var wx = nx * b.c - ny * b.s, wz = nx * b.s + ny * b.c; px += wx * push; pz += wz * push; hit = true;
        var vn = vx * wx + vz * wz; if (vn < 0) { vx -= vn * wx; vz -= vn * wz; }
      }
      var X = clamp(px, RADIUS, venue.w - RADIUS), Z = clamp(pz, RADIUS, venue.h - RADIUS);
      if (X !== px) { px = X; vx = 0; hit = true; } if (Z !== pz) { pz = Z; vz = 0; hit = true; }
      if (!hit) break;
    }
  }
  function freeAt(x, z) { var sx = px, sz = pz, svx = vx, svz = vz; px = x; pz = z; collide(true); var moved = Math.abs(px - x) + Math.abs(pz - z) > 0.02; px = sx; pz = sz; vx = svx; vz = svz; return !moved; }
  function spawnClear(x, z) {
    px = clamp(x, RADIUS, venue.w - RADIUS); pz = clamp(z, RADIUS, venue.h - RADIUS); vx = vz = 0; collide(true);
    if (freeAt(px, pz)) return;
    for (var r = 1; r < 14; r += 1) for (var a = 0; a < 12; a++) { var tx = x + Math.cos(a * Math.PI / 6) * r, tz = z + Math.sin(a * Math.PI / 6) * r; if (tx > 0.5 && tz > 0.5 && tx < venue.w - 0.5 && tz < venue.h - 0.5 && freeAt(tx, tz)) { px = tx; pz = tz; return; } }
    px = venue.w / 2; pz = venue.h - 1.5; collide(true);
  }

  // ---- look (same maths as PointerLockControls, so mouse-lock, touch and drag-look all edit camera.quaternion) ----
  function rotate(dx, dy, speed) { euler.setFromQuaternion(camera.quaternion); euler.y -= dx * speed; euler.x = clamp(euler.x - dy * speed, -PITCH_MAX, PITCH_MAX); euler.z = 0; camera.quaternion.setFromEuler(euler); }
  function look(dx, dy, speed) { rotate(dx, dy, speed); ctx.requestRender(); } /* event handlers only: never call from the frame callback */
  function yaw() { euler.setFromQuaternion(camera.quaternion); return euler.y; }

  // ---- UI (created on enter, removed on exit) ----
  function mk(tag, css, cls) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (cls) e.className = cls; return e; }
  function say(t) { if (!ui) return; ui.toast.textContent = t; ui.toast.style.opacity = '1'; clearTimeout(ui.tt); ui.tt = setTimeout(function () { if (ui) ui.toast.style.opacity = '0'; }, 7000); }
  function buildUI() {
    var u = { joyEl: host.querySelector('#joy'), knob: host.querySelector('#joy-knob') }; if (u.joyEl) u.joyEl.style.pointerEvents = 'none'; /* the layer owns the gesture; the joy element is display only */
    u.layer = mk('div', 'position:absolute;inset:0;z-index:1;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:crosshair'); u.layer.setAttribute('data-walk-layer', '1');
    u.hud = mk('div', 'position:absolute;right:8px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:6px;z-index:4;align-items:flex-end', 'scene-bar'); u.hud.setAttribute('role', 'toolbar'); u.hud.setAttribute('aria-label', 'Walk controls');
    function btn(label, aria) { var b = mk('button', '', 'sbtn'); b.type = 'button'; b.textContent = label; if (aria) b.setAttribute('aria-label', aria); u.hud.appendChild(b); return b; }
    u.fly = btn('Fly', 'Fly mode (F)'); u.fly.setAttribute('aria-pressed', 'false'); u.up = btn('Up', 'Fly up (hold)'); u.down = btn('Down', 'Fly down (hold)'); u.exit = btn('Exit walk', 'Exit walk mode (Esc)');
    u.up.hidden = u.down.hidden = true;
    u.toast = mk('div', 'position:absolute;left:50%;bottom:10px;transform:translateX(-50%);max-width:92%;text-align:center;font-size:.78rem;color:#fff;background:rgba(30,30,25,.72);padding:6px 12px;border-radius:999px;z-index:4;pointer-events:none;transition:opacity .5s;opacity:0'); u.toast.setAttribute('role', 'status');
    host.appendChild(u.layer); host.appendChild(u.hud); host.appendChild(u.toast); return u;
  }
  function showJoy(on) { if (!ui || !ui.joyEl) return; ui.joyEl.hidden = !on; if (!on) { ui.joyEl.style.left = ui.joyEl.style.top = ui.joyEl.style.bottom = ui.joyEl.style.pointerEvents = ''; ui.knob.style.transform = ''; } }
  function setFly(on) {
    fly = !!on; api.flying = fly; if (!ui) return; ui.fly.setAttribute('aria-pressed', String(fly)); ui.up.hidden = ui.down.hidden = !fly;
    say(fly ? 'Fly on. Space up, C down, F to land.' : 'Fly off. Back to eye level.'); ctx.requestRender();
  }
  function inputBtn(el, dir) {
    function dn(e) { e.preventDefault(); vbtn = dir; try { el.setPointerCapture(e.pointerId); } catch (er) {} ctx.requestRender(); }
    function upf() { if (vbtn === dir) vbtn = 0; }
    el.addEventListener('pointerdown', dn); el.addEventListener('pointerup', upf); el.addEventListener('pointercancel', upf); el.addEventListener('lostpointercapture', upf);
  }

  // ---- pointer layer: touch joystick (left half) + drag-to-look (right half); mouse = pointer lock, or drag-look if lock is refused ----
  function onDown(e) {
    e.preventDefault(); if (state !== 'active') return;
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      if (plc && !plc.isLocked && !lockFailed) { try { plc.lock(); } catch (er) { lockFailed = true; } return; }
      if (lockFailed && lookPt.id === null) { lookPt.id = e.pointerId; lookPt.x = e.clientX; lookPt.y = e.clientY; try { ui.layer.setPointerCapture(e.pointerId); } catch (er) {} }
      return;
    }
    showJoy(true); var r = ui.layer.getBoundingClientRect(), left = e.clientX - r.left < r.width * 0.5;
    try { ui.layer.setPointerCapture(e.pointerId); } catch (er) {}
    if (left && joy.id === null) {
      joy.id = e.pointerId; joy.x0 = e.clientX; joy.y0 = e.clientY; joy.ax = joy.ay = 0;
      if (ui.joyEl) { ui.joyEl.style.left = (e.clientX - r.left - 58) + 'px'; ui.joyEl.style.top = (e.clientY - r.top - 58) + 'px'; ui.joyEl.style.bottom = 'auto'; }
    } else if (!left && lookPt.id === null) { lookPt.id = e.pointerId; lookPt.x = e.clientX; lookPt.y = e.clientY; }
    ctx.requestRender();
  }
  function onMove(e) {
    if (e.pointerId === joy.id) {
      var dx = e.clientX - joy.x0, dy = e.clientY - joy.y0, d = Math.hypot(dx, dy), k = d > JOY_R ? JOY_R / d : 1; joy.ax = dx * k / JOY_R; joy.ay = dy * k / JOY_R;
      if (ui.knob) ui.knob.style.transform = 'translate(' + (dx * k * 0.7) + 'px,' + (dy * k * 0.7) + 'px)'; ctx.requestRender();
    } else if (e.pointerId === lookPt.id) {
      look(e.clientX - lookPt.x, e.clientY - lookPt.y, e.pointerType === 'mouse' ? DRAG_LOOK : TOUCH_LOOK); lookPt.x = e.clientX; lookPt.y = e.clientY;
    }
  }
  function onUp(e) {
    if (e.pointerId === joy.id) { joy.id = null; joy.ax = joy.ay = 0; if (ui) { ui.knob.style.transform = ''; ui.joyEl.style.left = ui.joyEl.style.top = ui.joyEl.style.bottom = ''; } }
    else if (e.pointerId === lookPt.id) lookPt.id = null;
  }
  function onKey(e) {
    if (state === 'idle') return; var down = e.type === 'keydown';
    if (down && e.code === 'Escape') { e.preventDefault(); api.exit(); return; }
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    var c = e.code, mine = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, ShiftLeft: 1, ShiftRight: 1, Space: 1, KeyC: 1 };
    if (down && c === 'KeyF' && !e.repeat) { e.preventDefault(); if (state === 'active') setFly(!fly); return; }
    if (!mine[c]) return; e.preventDefault(); e.stopPropagation();
    if (down) { keys[c] = true; ctx.requestRender(); } else delete keys[c];
  }
  function onBlur() { keys = {}; vbtn = 0; }
  function onLockChange() { if (plc && !plc.isLocked && state === 'active' && !leaving) api.exit(); }
  function onLockError() { lockFailed = true; if (ui) say('Mouse capture is blocked here. Drag to look; arrow keys also turn.'); }

  // ---- enter / exit ----
  function setPressed(walking) {
    host.querySelectorAll('[data-mode]').forEach(function (b) {
      var m = b.getAttribute('data-mode'); if (walking) b.setAttribute('aria-pressed', String(m === 'walk'));
      else if (pressedBefore && pressedBefore[m] !== undefined) b.setAttribute('aria-pressed', pressedBefore[m]);
    });
  }
  api.enter = function () {
    if (state === 'active' || state === 'entering') return; if (!ctx.visible) return; var sel = P.getSel && P.getSel(); if (sel) P.setSel(null);
    if (state === 'exiting') finishExit();
    ctx.moveCamera(camera.position.clone(), ctx.controls.target.clone(), true); /* instant: also cancels any running preset animation */
    controls = ctx.controls; rebuild();
    orbit = { pos: camera.position.clone(), quat: camera.quaternion.clone(), target: controls.target.clone(), fov: camera.fov, near: camera.near };
    pressedBefore = {}; host.querySelectorAll('[data-mode]').forEach(function (b) { pressedBefore[b.getAttribute('data-mode')] = b.getAttribute('aria-pressed'); });
    // spawn where the orbit camera was looking, facing the way it was looking
    var dir = tmpV.subVectors(controls.target, camera.position); dir.y = 0; var yw;
    if (dir.length() > 0.05) yw = Math.atan2(-dir.x, -dir.z); else yw = Math.atan2(-(stage.x - controls.target.x), -(stage.y - controls.target.z));
    spawnClear(controls.target.x, controls.target.z); vx = vz = vy = 0; fly = false; api.flying = false; eyeY = EYE; keys = {}; vbtn = 0; joy.id = lookPt.id = null; lockFailed = false; leaving = false;
    euler.set(0, yw, 0, 'YXZ'); q1.setFromEuler(euler);
    savedUpdate = controls.update; controls.update = function () { return false; }; controls.enabled = false;
    ui = buildUI(); ui.layer.addEventListener('pointerdown', onDown); ui.layer.addEventListener('pointermove', onMove); ui.layer.addEventListener('pointerup', onUp); ui.layer.addEventListener('pointercancel', onUp);
    ui.layer.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    ui.fly.addEventListener('click', function () { setFly(!fly); }); ui.exit.addEventListener('click', function () { api.exit(); }); inputBtn(ui.up, 1); inputBtn(ui.down, -1);
    window.addEventListener('keydown', onKey, true); window.addEventListener('keyup', onKey, true); window.addEventListener('blur', onBlur);
    document.addEventListener('pointerlockerror', onLockError);
    plc = new PointerLockControls(camera, canvas); plc.minPolarAngle = Math.PI / 2 - PITCH_MAX; plc.maxPolarAngle = Math.PI / 2 + PITCH_MAX;
    plc.addEventListener('change', function () { ctx.requestRender(); }); plc.addEventListener('unlock', onLockChange);
    var coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches); showJoy(coarse);
    if (!coarse) { try { plc.lock(); } catch (er) { lockFailed = true; } }
    setPressed(true); host.classList.add('walking'); api.active = true; canvas.focus({ preventScroll: true });
    var cam = ctx.camera; trans = { t: 0, dur: P.REDUCED ? 0.001 : TRANS_DUR, p0: cam.position.clone(), q0: cam.quaternion.clone(), f0: cam.fov, n0: cam.near, p1: new THREE.Vector3(px, EYE, pz), q1: q1.clone(), f1: FOV, n1: NEAR };
    state = 'entering';
    say(coarse ? 'Left thumb moves, right thumb looks. Tap Fly for flight.' : 'WASD or arrows move, mouse looks, Shift runs, F flies, Esc exits.');
    ctx.requestRender();
  };
  function listenersOff() {
    window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKey, true); window.removeEventListener('blur', onBlur);
    document.removeEventListener('pointerlockerror', onLockError);
    if (plc) { var p = plc; plc = null; try { if (p.isLocked) p.unlock(); } catch (er) {} p.dispose(); }
    if (ui) { clearTimeout(ui.tt); showJoy(false); ui.layer.remove(); ui.hud.remove(); ui.toast.remove(); ui = null; }
    keys = {}; vbtn = 0; joy.id = lookPt.id = null; host.classList.remove('walking');
  }
  function finishExit() { /* restore the orbit camera exactly and hand it back to OrbitControls */
    var o = orbit; state = 'idle'; api.active = false; api.flying = false; trans = null; leaving = false;
    if (controls && savedUpdate) { controls.update = savedUpdate; controls.enabled = true; } savedUpdate = null;
    if (o) { camera.fov = o.fov; camera.near = o.near; camera.updateProjectionMatrix(); camera.quaternion.copy(o.quat); ctx.moveCamera(o.pos, o.target, true); }
    setPressed(false); orbit = null; ctx.requestRender();
  }
  api.exit = function (instant) {
    if (state === 'idle' || state === 'exiting' || leaving) return; leaving = true; listenersOff();
    if (instant === true || P.REDUCED || !orbit) { finishExit(); return; }
    trans = { t: 0, dur: TRANS_DUR, p0: camera.position.clone(), q0: camera.quaternion.clone(), f0: camera.fov, n0: camera.near, p1: orbit.pos.clone(), q1: orbit.quat.clone(), f1: orbit.fov, n1: orbit.near };
    state = 'exiting'; vx = vz = vy = 0; ctx.requestRender();
  };
  api.update = function () { return false; }; /* kept for the stub contract; the real work is the ctx.onFrame callback below */

  // ---- per-frame ----
  ctx.onFrame(function (dt) {
    if (state === 'idle') return false;
    if (dirty) { rebuild(); if (state === 'active') { collide(eyeY < TABLE_TOP_H); } }
    if (trans) {
      trans.t += dt / trans.dur; var k = trans.t >= 1 ? 1 : easeOut(trans.t);
      camera.position.lerpVectors(trans.p0, trans.p1, k); camera.quaternion.copy(trans.q0).slerp(trans.q1, k); camera.fov = trans.f0 + (trans.f1 - trans.f0) * k; camera.near = trans.n0 + (trans.n1 - trans.n0) * k; camera.updateProjectionMatrix();
      if (trans.t >= 1) { var wasExit = state === 'exiting'; trans = null; if (wasExit) { finishExit(); return false; } state = 'active'; }
      return true;
    }
    if (state !== 'active') return false;
    // input -> wish velocity (camera-relative on the floor plane)
    var fwd = 0, str = 0, up = 0, run = !!(keys.ShiftLeft || keys.ShiftRight), turn = 0;
    if (keys.KeyW || keys.ArrowUp) fwd += 1; if (keys.KeyS || keys.ArrowDown) fwd -= 1; if (keys.KeyD) str += 1; if (keys.KeyA) str -= 1;
    if (keys.ArrowLeft) turn += 1; if (keys.ArrowRight) turn -= 1;
    if (fly) { if (keys.Space) up += 1; if (keys.KeyC) up -= 1; up += vbtn; }
    var jm = Math.hypot(joy.ax, joy.ay), stick = jm > DEAD, kl = Math.hypot(fwd, str), spd = 0;
    if (stick) { fwd += -joy.ay / jm; str += joy.ax / jm; }
    var il = Math.hypot(fwd, str); if (il > 1) { fwd /= il; str /= il; }
    if (kl > 0) spd = fly ? (run ? FLY_FAST : FLY_SPEED) : (run ? RUN_SPEED : WALK_SPEED);
    else if (stick) spd = (fly ? FLY_SPEED * 1.3 : 4.6) * Math.min(1, (jm - DEAD) / (1 - DEAD)); /* touch: speed scales with how far the stick is pushed */
    if (turn) rotate(-turn * TURN_RATE * dt, 0, 1);
    var yw = yaw(), sy = Math.sin(yw), cy = Math.cos(yw), wx = (-sy * fwd + cy * str) * spd, wz = (-cy * fwd - sy * str) * spd, mag = il;
    var a = damp(ACCEL_K, dt); vx += (wx - vx) * a; vz += (wz - vz) * a;
    // vertical: eye height eases to 1.6 when walking; free within [floor, ceiling] when flying
    var ceil = ceilAt(px, pz) - CEIL_GAP, wy = fly ? up * VERT_SPEED * (run ? 2 : 1) : 0;
    if (fly) { vy += (wy - vy) * a; eyeY += vy * dt; } else { vy = 0; eyeY += (EYE - eyeY) * damp(EYE_K, dt); if (Math.abs(EYE - eyeY) < 0.002) eyeY = EYE; }
    var lo = MIN_EYE, hi = Math.max(lo + 0.2, ceil); if (eyeY > hi) { eyeY = hi; if (vy > 0) vy = 0; } if (eyeY < lo) { eyeY = lo; if (vy < 0) vy = 0; }
    // integrate in sub-steps no longer than ~0.15 m so a fast frame cannot tunnel through a thin collider
    var sx = px, sz = pz, step = Math.hypot(vx, vz) * dt, n = Math.max(1, Math.ceil(step / 0.15)), low = eyeY < TABLE_TOP_H;
    for (var i = 0; i < n; i++) { px += vx * dt / n; pz += vz * dt / n; collide(low); }
    var moved = Math.abs(px - sx) + Math.abs(pz - sz) > 1e-5, speed = Math.hypot(vx, vz) + Math.abs(vy);
    var ey0 = camera.position.y; camera.position.set(px, eyeY, pz);
    var changed = moved || Math.abs(eyeY - ey0) > 1e-5 || turn !== 0;
    var busy = speed > 0.01 || mag > 0 || up !== 0 || turn !== 0 || (!fly && Math.abs(EYE - eyeY) > 0.002);
    if (!busy) { vx = vz = vy = 0; }
    return busy || changed;
  });

  // ---- wiring to existing buttons / lifecycle (listeners registered before interact.js, so exit runs before a preset starts) ----
  host.querySelectorAll('[data-mode]').forEach(function (b) {
    var m = b.getAttribute('data-mode');
    b.addEventListener('click', function () { if (m === 'walk') { if (state === 'active' || state === 'entering') api.exit(); else api.enter(); } else if (api.active) api.exit(); });
  });
  host.querySelectorAll('[data-cam]').forEach(function (b) { b.addEventListener('click', function () { if (api.active) api.exit(); }); });
  var setVisible0 = ctx.setVisible; ctx.setVisible = function (v) { if (!v && state !== 'idle') api.exit(true); setVisible0(v); };
  var dispose0 = ctx.dispose; ctx.dispose = function () { if (state !== 'idle') api.exit(true); dispose0(); };
  if (ctx.debug) { host._walk = { state: function () { return { state: state, x: px, z: pz, y: eyeY, yaw: yaw(), fly: fly, colliders: boxes.length, pos: camera.position.toArray(), fov: camera.fov, locked: !!(plc && plc.isLocked), joy: [joy.id, joy.ax, joy.ay], look: lookPt.id, vx: vx, vz: vz, ctrlEnabled: !!(controls && controls.enabled), plock: !!document.pointerLockElement }; }, place: function (x, z, y) { px = x; pz = z; vx = vz = 0; if (y !== undefined) { euler.set(0, y, 0, 'YXZ'); camera.quaternion.setFromEuler(euler); } camera.position.set(px, eyeY, pz); ctx.requestRender(); } }; }
  return api;
}
