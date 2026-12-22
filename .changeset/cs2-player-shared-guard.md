---
"@s2script/cs2": patch
---

A `Player` is about a hundred times cheaper to build: `player.ref` now shares one guard class instead of carrying its own copy of every entity method. `Player.all()`, `Player.fromSlot`, `Player.fromUserId`, `pawn.controller` and the movement hook's `view.player` all get faster, and they no longer produce garbage that needs a full collection. No API change; the guarded methods and `id` are inherited by `player.ref` rather than own properties.
