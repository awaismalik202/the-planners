/* ?debug=1 stats overlay: FPS, frame ms, draw calls, triangles, DPR. Small, corner-pinned. quality.js replaces it later. */
export function createDebug(ctx, host) {
  var box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:absolute;left:6px;top:46px;z-index:9;font:11px/1.35 ui-monospace,Menlo,monospace;background:rgba(0,0,0,.65);color:#9fe5a0;padding:4px 7px;border-radius:4px;pointer-events:none;white-space:pre';
  host.appendChild(box);
  var frames = 0, t0 = performance.now(), ms = 0, last = performance.now(), fps = 0;
  return {
    tick: function () {
      var now = performance.now(); ms = ms * 0.9 + (now - last) * 0.1; last = now; frames++;
      if (now - t0 >= 500) { fps = Math.round(frames * 1000 / (now - t0)); frames = 0; t0 = now; var i = ctx.renderer.info;
        box.textContent = 'FPS ' + fps + '  frame ' + ms.toFixed(1) + ' ms\ncalls ' + i.render.calls + '  tris ' + i.render.triangles + '\nDPR ' + ctx.renderer.getPixelRatio().toFixed(2) + '  geo ' + i.memory.geometries + ' tex ' + i.memory.textures; }
    },
    dispose: function () { box.remove(); }
  };
}
