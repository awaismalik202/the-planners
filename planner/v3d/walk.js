/* First-person walk / fly. STUB (deferred to the polish phase; owner: walk module).
   Contract: createWalk(ctx, P) -> { available: false }. When implemented it must keep edits in orbit mode only. */
export function createWalk(ctx, P) { return { available: false, enter: function () {}, exit: function () {}, update: function () { return false; } }; }
