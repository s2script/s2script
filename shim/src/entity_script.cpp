// Entity-script variables through the game's own V8. See entity_script.h.
#include "entity_script.h"
#include "platform.h"

#include <cstdint>
#include <cstring>

namespace s2escript {
namespace {

#ifndef _WIN32
// The game's V8 module, matched as a path substring. "libv8.so" does not match libv8_libbase.so.
constexpr const char* kV8Module = "libv8.so";

// Itanium-mangled V8 API names. Every one of these takes and returns Local/MaybeLocal (a single
// slot pointer, trivially copyable) by value in a register, Maybe<bool> as two bytes, so the plain
// function-pointer types below match the System V calling convention. A V8 upgrade that changes a
// signature changes its mangled name, so the lookup fails and the bridge degrades.
using GetCurrentFn = void* (*)();
using IsolateVoidFn = void (*)(void* isolate);
using ContextIsolateFn = void* (*)(void* context);
using ScopeCtorFn = void (*)(void* self, void* isolate);
using ScopeDtorFn = void (*)(void* self);
using HasCaughtFn = bool (*)(const void* self);
using ContextVoidFn = void (*)(void* context);
using ContextGlobalFn = void* (*)(void* context);
using NewFromUtf8Fn = void* (*)(void* isolate, const char* data, int type, int length);
using ObjectGetFn = void* (*)(void* object, void* context, void* key);
using ObjectSetFn = uint16_t (*)(void* object, void* context, void* key, void* value);
using JsonParseFn = void* (*)(void* context, void* json);
using JsonStringifyFn = void* (*)(void* context, void* value, void* gap);
using Utf8LengthFn = int (*)(const void* string, void* isolate);
using WriteUtf8Fn = int (*)(const void* string, void* isolate, char* buf, int cap, int* nchars, int options);

struct Api {
    GetCurrentFn getCurrent;
    IsolateVoidFn isolateEnter, isolateExit;
    ContextIsolateFn contextIsolate;
    ScopeCtorFn handleScopeCtor;
    ScopeDtorFn handleScopeDtor;
    ScopeCtorFn tryCatchCtor;
    ScopeDtorFn tryCatchDtor;
    HasCaughtFn hasCaught;
    ContextVoidFn contextEnter, contextExit;
    ContextGlobalFn contextGlobal;
    NewFromUtf8Fn newFromUtf8;
    ObjectGetFn objectGet;
    ObjectSetFn objectSet;
    JsonParseFn jsonParse;
    JsonStringifyFn jsonStringify;
    Utf8LengthFn utf8Length;
    WriteUtf8Fn writeUtf8;
};

template <typename T>
bool Bind(T& slot, const char* symbol, std::string& reason) {
    slot = reinterpret_cast<T>(s2plat::FindExport(kV8Module, symbol));
    if (!slot && reason.empty()) reason = std::string("game V8 export missing: ") + symbol;
    return slot != nullptr;
}

bool BindApi(Api& a, std::string& reason) {
    bool ok = true;
    ok &= Bind(a.getCurrent, "_ZN2v87Isolate10GetCurrentEv", reason);
    ok &= Bind(a.isolateEnter, "_ZN2v87Isolate5EnterEv", reason);
    ok &= Bind(a.isolateExit, "_ZN2v87Isolate4ExitEv", reason);
    ok &= Bind(a.contextIsolate, "_ZN2v87Context10GetIsolateEv", reason);
    ok &= Bind(a.handleScopeCtor, "_ZN2v811HandleScopeC1EPNS_7IsolateE", reason);
    ok &= Bind(a.handleScopeDtor, "_ZN2v811HandleScopeD1Ev", reason);
    ok &= Bind(a.tryCatchCtor, "_ZN2v88TryCatchC1EPNS_7IsolateE", reason);
    ok &= Bind(a.tryCatchDtor, "_ZN2v88TryCatchD1Ev", reason);
    ok &= Bind(a.hasCaught, "_ZNK2v88TryCatch9HasCaughtEv", reason);
    ok &= Bind(a.contextEnter, "_ZN2v87Context5EnterEv", reason);
    ok &= Bind(a.contextExit, "_ZN2v87Context4ExitEv", reason);
    ok &= Bind(a.contextGlobal, "_ZN2v87Context6GlobalEv", reason);
    ok &= Bind(a.newFromUtf8, "_ZN2v86String11NewFromUtf8EPNS_7IsolateEPKcNS_13NewStringTypeEi", reason);
    ok &= Bind(a.objectGet, "_ZN2v86Object3GetENS_5LocalINS_7ContextEEENS1_INS_5ValueEEE", reason);
    ok &= Bind(a.objectSet, "_ZN2v86Object3SetENS_5LocalINS_7ContextEEENS1_INS_5ValueEEES5_", reason);
    ok &= Bind(a.jsonParse, "_ZN2v84JSON5ParseENS_5LocalINS_7ContextEEENS1_INS_6StringEEE", reason);
    ok &= Bind(a.jsonStringify,
               "_ZN2v84JSON9StringifyENS_5LocalINS_7ContextEEENS1_INS_5ValueEEENS1_INS_6StringEEE", reason);
    ok &= Bind(a.utf8Length, "_ZNK2v86String10Utf8LengthEPNS_7IsolateE", reason);
    ok &= Bind(a.writeUtf8, "_ZNK2v86String9WriteUtf8EPNS_7IsolateEPciPii", reason);
    return ok;
}

Api s_api{};
#endif

bool s_ready = false;
void* s_vtable = nullptr;
int s_entityOffset = -1;
int s_contextOffset = -1;

// How far into an entity the scan looks for the script object when the hint is stale.
constexpr int kScanLimit = 0x2000;

bool ReadPtr(const uint8_t* at, void*& out) {
    if (!s2plat::IsReadable(at) || !s2plat::IsReadable(at + sizeof(void*) - 1)) return false;
    std::memcpy(&out, at, sizeof out);
    return true;
}

// The script object inside `entity`, recognised by its vtable. A hit away from the hint becomes
// the new hint: the vtable pointer is an address in the game module's data, which no other field
// of an entity holds.
uint8_t* ScriptObject(void* entity) {
    auto* base = static_cast<uint8_t*>(entity);
    void* vp = nullptr;
    if (s_entityOffset >= 0 && ReadPtr(base + s_entityOffset, vp) && vp == s_vtable)
        return base + s_entityOffset;
    for (int off = 0; off < kScanLimit; off += static_cast<int>(sizeof(void*))) {
        if (!ReadPtr(base + off, vp)) return nullptr;
        if (vp == s_vtable) { s_entityOffset = off; return base + off; }
    }
    return nullptr;
}

#ifndef _WIN32
// The live Context handle (a Global's slot) of the script object, or null when the script has none
// (not loaded, failed to load, or torn down). A V8 handle slot holds a tagged heap pointer.
void* ContextOf(void* entity) {
    uint8_t* obj = ScriptObject(entity);
    if (!obj) return nullptr;
    void* slot = nullptr;
    if (!ReadPtr(obj + s_contextOffset, slot) || !slot) return nullptr;
    void* tagged = nullptr;
    if (!ReadPtr(static_cast<uint8_t*>(slot), tagged)) return nullptr;
    if ((reinterpret_cast<uintptr_t>(tagged) & 1) == 0) return nullptr;
    return slot;
}

// Enter the script's isolate and context with a HandleScope and a TryCatch around `body`, so
// nothing the script throws escapes into the engine and every handle made is released.
template <typename F>
bool InScript(void* entity, F&& body) {
    void* ctx = ContextOf(entity);
    if (!ctx) return false;
    const Api& a = s_api;
    void* iso = a.contextIsolate(ctx);
    if (!iso) return false;
    const bool enter = a.getCurrent() != iso;
    if (enter) a.isolateEnter(iso);
    // Opaque storage for the V8 stack objects; both are a few pointers in V8 11.
    alignas(16) unsigned char hs[128];
    alignas(16) unsigned char tc[256];
    a.handleScopeCtor(hs, iso);
    a.tryCatchCtor(tc, iso);
    a.contextEnter(ctx);
    bool ok = body(a, iso, ctx);
    if (a.hasCaught(tc)) ok = false;
    a.contextExit(ctx);
    a.tryCatchDtor(tc);
    a.handleScopeDtor(hs);
    if (enter) a.isolateExit(iso);
    return ok;
}
#endif

}  // namespace

bool Init(void** scriptVtable, int entityOffsetHint, int contextOffset, std::string& reason) {
    s_ready = false;
#ifdef _WIN32
    (void)scriptVtable; (void)entityOffsetHint; (void)contextOffset;
    reason = "not available on Windows yet (MSVC V8 calling convention unverified)";
    return false;
#else
    if (!scriptVtable) { reason = "script class vtable not found by RTTI"; return false; }
    if (contextOffset < 0) { reason = "context offset key absent from gamedata"; return false; }
    Api a{};
    if (!BindApi(a, reason)) return false;
    s_api = a;
    s_vtable = scriptVtable;
    s_entityOffset = entityOffsetHint;
    s_contextOffset = contextOffset;
    s_ready = true;
    return true;
#endif
}

bool Ready() { return s_ready; }

int Get(void* entity, const char* name, char* out, int cap) {
#ifdef _WIN32
    (void)entity; (void)name; (void)out; (void)cap;
    return -1;
#else
    if (!s_ready || !entity || !name || !*name || !out || cap <= 0) return -1;
    int length = -1;
    InScript(entity, [&](const Api& a, void* iso, void* ctx) {
        void* key = a.newFromUtf8(iso, name, 0, -1);
        void* global = a.contextGlobal(ctx);
        if (!key || !global) return false;
        void* value = a.objectGet(global, ctx, key);
        if (!value) return false;
        void* json = a.jsonStringify(ctx, value, nullptr);
        if (!json) return false;   // undefined, a function or a symbol stringifies to nothing
        length = a.utf8Length(json, iso);
        if (length < 0) return false;
        if (length < cap) a.writeUtf8(json, iso, out, cap, nullptr, 0);
        else out[0] = '\0';
        return true;
    });
    return length;
#endif
}

int Set(void* entity, const char* name, const char* json) {
#ifdef _WIN32
    (void)entity; (void)name; (void)json;
    return 0;
#else
    if (!s_ready || !entity || !name || !*name || !json) return 0;
    bool done = InScript(entity, [&](const Api& a, void* iso, void* ctx) {
        void* key = a.newFromUtf8(iso, name, 0, -1);
        void* text = a.newFromUtf8(iso, json, 0, -1);
        void* global = a.contextGlobal(ctx);
        if (!key || !text || !global) return false;
        void* value = a.jsonParse(ctx, text);
        if (!value) return false;
        const uint16_t maybe = a.objectSet(global, ctx, key, value);
        // Maybe<bool>: byte 0 = has value, byte 1 = the value.
        return (maybe & 0xff) != 0 && (maybe >> 8) != 0;
    });
    return done ? 1 : 0;
#endif
}

}  // namespace s2escript
