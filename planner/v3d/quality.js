/* Quality tiers. STUB owned by the perf/Android work (Sam). Fixed tiers only for now. */
export function getTier() {
  var coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  return { name: coarse ? 'mobile' : 'desktop', dprCap: 1.5, antialias: !coarse, maxSprites: coarse ? 12 : 30 };
}
