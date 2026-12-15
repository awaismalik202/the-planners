/* 3D view entry. Contract (frozen): createView(P, container) -> { show, hide, snapshot({w,h}) -> dataURL, resize, destroy }.
   A pure view of the shared state behind window.Planner: it owns no layout data. Modules live in v3d/. */
import * as THREE from 'three';
import { createScene } from './v3d/scene.js';
import { createRoom, createStage, createDance } from './v3d/room.js';
import { createSync } from './v3d/sync.js';
import { createInteract } from './v3d/interact.js';
import { createWalk } from './v3d/walk.js';

export function createView(P, host) {
  var canvas = host.querySelector('#scene-canvas'), ctx = createScene(host, canvas, P);
  var room = createRoom(ctx), stage = createStage(ctx), dance = createDance(ctx), sync = createSync(ctx, P, room, stage, dance), walk = createWalk(ctx, P);
  ctx.room = room; // walk.js reads room.ceilingY
  var inter = createInteract(ctx, P, sync, room, walk), dirty = true, venueId = null;
  ctx.onFrame(function (dt) { var more = false; if (dirty) { dirty = false; more = sync.update(dt); } else if (ctx.animating) more = sync.update(dt); ctx.animating = more; inter.frame(dt); return more; });
  P.on(function (kind) { dirty = true; if (kind === 'venue') { venueId = null; } ctx.requestRender(); });
  var view = {
    show: function () {
      ctx.setVisible(true); dirty = true; P.spawnPoint = inter.spawnPoint; var v = P.venue();
      if (venueId !== v.id) { venueId = v.id; sync.update(0); ctx.resize(); inter.preset(P.REDUCED ? 'overview' : 'overview', true); }
      ctx.requestRender();
    },
    hide: function () { ctx.setVisible(false); if (inter && typeof inter.hide === 'function') inter.hide(); if (P.spawnPoint === inter.spawnPoint) P.spawnPoint = null; },
    resize: function () { ctx.resize(); },
    snapshot: function (o) {
      o = o || {}; var w = o.w || 1400, h = o.h || 875, pr = ctx.renderer.getPixelRatio(), sw = ctx.size.w, sh = ctx.size.h, cam = ctx.camera;
      if (venueId === null) { var v = P.venue(); venueId = v.id; sync.update(0); cam.aspect = w / h; cam.updateProjectionMatrix(); inter.preset('overview', true); }
      sync.update(0); sync.setRingVisible(false); ctx.renderer.setPixelRatio(1); ctx.renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); ctx.controls.update(); ctx.renderNow();
      var url = canvas.toDataURL('image/png');
      ctx.renderer.setPixelRatio(pr); ctx.renderer.setSize(sw, sh, false); cam.aspect = sw / sh; cam.updateProjectionMatrix(); sync.setRingVisible(true); dirty = true; ctx.requestRender(); return url;
    },
    destroy: function () { if (inter && typeof inter.destroy === 'function') { try { inter.destroy(); } catch (e) {} } ctx.dispose(); },
    _debug: function () { return { calls: ctx.renderer.info.render.calls, tris: ctx.renderer.info.render.triangles, sprites: sync.stats().sprites }; },
    _screen: function (x, y, h) { var v = new THREE.Vector3(x, h || 0.8, y).project(ctx.camera), r = canvas.getBoundingClientRect(); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; },
    preset: inter.preset
  };
  return view;
}
