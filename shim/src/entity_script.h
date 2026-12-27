#pragma once
// Entity-script variables: read and write the global variables of a script an entity runs in the
// GAME's own V8 (a CS2 cs_script / point_script, for example), as JSON text.
//
// The game links its own V8 as a shared module (libv8.so). The core embeds a different V8 version
// statically under the SAME symbol names, so every V8 function here is looked up in the game's
// module by name (s2plat::FindExport with the module named), never through the global namespace,
// where a lookup could bind to the core's copy and corrupt both heaps.
//
// Layout facts (where the script object sits inside the entity, where its context handle sits
// inside the script object) are gamedata hints. The script object is recognised by its class
// vtable, resolved by RTTI, so a stale entity offset is re-found by a bounded scan instead of
// trusted; every failure degrades the two ops to "unavailable" with a named reason.
#include <string>

namespace s2escript {

// Resolve the game's V8 exports and record the layout. `scriptVtable` is the script class's primary
// vtable (RTTI-resolved by the caller); `entityOffsetHint` is the script object's offset inside the
// entity (-1 = unknown, scan); `contextOffset` is the Global<Context> slot inside the script object.
// Returns false with `reason` set when the bridge cannot work on this binary.
bool Init(void** scriptVtable, int entityOffsetHint, int contextOffset, std::string& reason);

bool Ready();

// JSON.stringify(globalThis[name]) in the entity's script context, NUL-terminated into `out`.
// Returns the JSON byte length (which may be >= cap: the caller retries with a bigger buffer),
// or -1 when the entity runs no script, the bridge is unavailable, the property is undefined or
// not serialisable, or the script threw.
int Get(void* entity, const char* name, char* out, int cap);

// globalThis[name] = JSON.parse(json) in the entity's script context. 1 on success, 0 otherwise.
int Set(void* entity, const char* name, const char* json);

}  // namespace s2escript
