---
"@s2script/cs2": minor
---

`PointScript`: spawn a point_script running a cs_script (CS2's in-game JavaScript), fire its `Instance.OnScriptInput` handlers, and read or write its global variables. `PointScript.precache(ctx, path)` in `OnPrecache`, then `PointScript.spawn(path, { targetname })`, `script.input("handler")`, `script.get(name)` and `script.set(name, value)`. Values cross as JSON copies through the game's own script VM. `PointScript.from(ref)`, `find(targetname)` and `all()` wrap the map's own scripts too. Reading and writing variables needs a Linux server for now.
