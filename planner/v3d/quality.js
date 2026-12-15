/* Quality tiers, adaptive DPR and the ?debug=1 overlay (owner: Sam). DOM only: adds 0 draw calls.
   - getTier(): unchanged selection. (pointer: coarse) -> 'mobile' (2-box chairs, no MSAA, 12 sprites), else 'desktop'.
     dprCap is the ceiling (mobile 1.25, desktop 2); dprStart is where a session begins (mobile 1.25, desktop = cap).
   - createQuality(ctx, P): wraps renderer.render to time frames. Adaptive rule (notes 4): average frame interval over
     30 frames, counted only while the view is animating (gap between renders < 250 ms; idle gaps, hidden tabs and the
     frames right after a DPR change are discarded). Above 24 ms -> next DPR down the ladder 1.5, 1.25, 1.0, 0.85,
     at most one step per 2 s, never back up in a session. Still slow at the bottom -> one 'tp3d-quality' event with
     detail.bottom = true so the UI can offer the 2D plan. Copy is not here (MARK / Siri own the strings).
   - Events (bubble from the host element): 'tp3d-quality', detail { dpr, level, bottom, avgMs }.
   - ?debug=1: same flag and the same first lines as the core overlay (FPS / frame ms, calls / tris, DPR / geo / tex),
     plus tier. Refreshed by a 500 ms timer, NOT by the render loop, so the overlay never keeps the scene awake.
   - createDebug(ctx, host) is kept as a drop-in for debug.js (same signature and {tick, dispose} return).
   Wiring needed in scene.js (not done here; reported as a hook request): create it at the END of createScene (after
   ctx.requestRender / ctx.setVisible exist), call quality.dispose() from ctx.dispose, and stop forcing frames with
   '|| debug' in the loop (the overlay no longer needs them). */

var LADDER = [2, 1.5, 1.25, 1, 0.85], SLOW_MS = 24, WINDOW = 30, STEP_GAP = 2000, MOVING_GAP = 250;

export function getTier() {
  var coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  return coarse
    ? { name: 'mobile', dprCap: 1.25, dprStart: 1.25, antialias: false, maxSprites: 12 }
    : { name: 'desktop', dprCap: 2, dprStart: 2, antialias: true, maxSprites: 30 };
}

/* createQuality(ctx, P) -> { dispose, stats, state }
   Call once right after ctx is built in createScene (replaces createDebug). It: applies the start DPR, times frames,
   steps DPR down, builds the overlay when ?debug=1, and refreshes the canvas on visibilitychange. */
export function createQuality(ctx, P) {
  var renderer = ctx.renderer, tier = ctx.tier, host = ctx.host, debug = ctx.debug;
  var dpr = window.devicePixelRatio || 1, cap = tier.dprCap, start = Math.min(dpr, tier.dprStart || cap);
  var ladder = LADDER.filter(function (v) { return v <= cap + 1e-6; });
  var level = 0; // index into ladder of the current ceiling
  while (level < ladder.length - 1 && ladder[level] > start + 1e-6) level++;
  var cur = 0, bottomSent = false, renders = 0, lastRender = 0, lastStep = -1e9, frames = [], sum = 0, ema = 0, ivl = 0, shown = { n: 0, t: performance.now() };
  var origRender = renderer.render, box = null, hidden = document.hidden;

  function applyDpr(v) {
    cur = Math.min(dpr, v); if (renderer.getPixelRatio() === cur) return;
    renderer.setPixelRatio(cur); /* r160 setPixelRatio re-applies the current size itself */ if (ctx.requestRender) ctx.requestRender();
  }
  function emit(bottom, avg) { try { host.dispatchEvent(new CustomEvent('tp3d-quality', { bubbles: true, detail: { dpr: cur, level: level, bottom: bottom, avgMs: avg } })); } catch (e) {} }
  function resetWindow() { frames.length = 0; sum = 0; lastRender = 0; }
  function onFrame(now) {
    renders++;
    var gap = lastRender ? now - lastRender : 0; lastRender = now;
    if (!gap || gap >= MOVING_GAP || hidden) { frames.length = 0; sum = 0; return; } // idle / first frame / tab was hidden: not "moving"
    ema = ema ? ema * 0.9 + gap * 0.1 : gap;
    frames.push(gap); sum += gap; if (frames.length > WINDOW) sum -= frames.shift();
    if (frames.length < WINDOW) return;
    var avg = sum / frames.length; if (avg <= SLOW_MS || now - lastStep < STEP_GAP) return;
    lastStep = now;
    if (level < ladder.length - 1) { level++; applyDpr(ladder[level]); resetWindow(); emit(false, avg); }
    else if (!bottomSent) { bottomSent = true; resetWindow(); emit(true, avg); }
  }
  renderer.render = function (s, c) { onFrame(performance.now()); return origRender.call(renderer, s, c); };

  function onVis() { hidden = document.hidden; resetWindow(); if (!hidden && ctx.visible) ctx.requestRender(); }
  document.addEventListener('visibilitychange', onVis);
  applyDpr(ladder[level]);

  function state() { return { tier: tier.name, dpr: renderer.getPixelRatio(), cap: cap, level: level, ladder: ladder.slice(), renders: renders, bottom: bottomSent, ema: +ema.toFixed(1) }; }

  if (debug) {
    box = document.createElement('div'); box.setAttribute('aria-hidden', 'true');
    box.style.cssText = 'position:absolute;left:6px;top:46px;z-index:9;font:11px/1.35 ui-monospace,Menlo,monospace;background:rgba(0,0,0,.65);color:#9fe5a0;padding:4px 7px;border-radius:4px;pointer-events:none;white-space:pre';
    host.appendChild(box);
    var paint = function () {
      if (!ctx.visible || hidden) return; var now = performance.now(), d = renders - shown.n, fps = Math.round(d * 1000 / (now - shown.t)); shown.n = renders; shown.t = now; if (d > 0) shown.last = fps; var i = renderer.info;
      box.textContent = (d > 0 ? 'FPS ' + fps : 'FPS idle' + (shown.last ? ' (last ' + shown.last + ')' : '')) + '  frame ' + ema.toFixed(1) + ' ms\ncalls ' + i.render.calls + '  tris ' + i.render.triangles + '\nDPR ' + renderer.getPixelRatio().toFixed(2) + '  geo ' + i.memory.geometries + ' tex ' + i.memory.textures + '\ntier ' + tier.name + '  cap ' + cap;
    };
    ivl = setInterval(paint, 500); paint();
    window.__tpq = state; // debug-only handle for tests
  }
  return {
    state: state, stats: state,
    dispose: function () { clearInterval(ivl); document.removeEventListener('visibilitychange', onVis); renderer.render = origRender; if (box) box.remove(); if (window.__tpq === state) delete window.__tpq; }
  };
}

/* Drop-in for debug.js (same signature). Only used if scene.js is not switched to createQuality. */
export function createDebug(ctx, host) { var q = createQuality(ctx, ctx.P); return { tick: function () {}, dispose: q.dispose }; }
