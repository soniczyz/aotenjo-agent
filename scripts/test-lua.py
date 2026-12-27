"""Run Lua syntax and mocked behavior tests using the game's bundled xlua library."""
import argparse
import ctypes
import os
from pathlib import Path


parser = argparse.ArgumentParser()
parser.add_argument("--xlua", default=r"D:\SteamLibrary\steamapps\common\Aotenjo\Aotenjo_Data\Plugins\x86_64\xlua.dll")
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
dll = ctypes.CDLL(args.xlua)
ptr = ctypes.c_void_p
dll.luaL_newstate.restype = ptr
dll.luaL_openlibs.argtypes = [ptr]
dll.luaL_loadfilex.argtypes = [ptr, ctypes.c_char_p, ctypes.c_char_p]
dll.luaL_loadfilex.restype = ctypes.c_int
dll.lua_pcallk.argtypes = [ptr, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ssize_t, ptr]
dll.lua_pcallk.restype = ctypes.c_int
dll.lua_tolstring.argtypes = [ptr, ctypes.c_int, ctypes.POINTER(ctypes.c_size_t)]
dll.lua_tolstring.restype = ctypes.c_char_p
dll.lua_settop.argtypes = [ptr, ctypes.c_int]
dll.lua_pushlstring.argtypes = [ptr, ctypes.c_char_p, ctypes.c_size_t]
dll.lua_setglobal.argtypes = [ptr, ctypes.c_char_p]
dll.lua_close.argtypes = [ptr]
state = dll.luaL_newstate()
if not state:
    raise RuntimeError("Cannot create Lua state")

def check(status):
    if status:
        msg = dll.lua_tolstring(state, -1, None)
        raise RuntimeError(msg.decode("utf-8", errors="replace") if msg else "Lua error")

try:
    dll.luaL_openlibs(state)
    for file in sorted((root / "mod" / "aotenjo_agent" / "script").rglob("*.lua")):
        check(dll.luaL_loadfilex(state, os.fsencode(file), None))
        dll.lua_settop(state, 0)
    root_bytes = str(root).encode("utf-8")
    dll.lua_pushlstring(state, root_bytes, len(root_bytes))
    dll.lua_setglobal(state, b"AOTENJO_TEST_ROOT")
    check(dll.luaL_loadfilex(state, os.fsencode(root / "tests" / "lua" / "harness.lua"), None))
    check(dll.lua_pcallk(state, 0, 0, 0, 0, None))
    print("Lua syntax and mock tests passed")
finally:
    dll.lua_close(state)

