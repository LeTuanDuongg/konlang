# Made by kon anything bridge: the Kon port of @NAME@ for Python, through ctypes.
#   import @NAME@_kon as kon
#   kon.NAME(...)                        the port's result; None where it gives no value
#   NAME = kon.shadow("NAME", NAME)      the original's result, with the port run beside it
# KON_SHADOW chooses what a shadowed function does: "diff" (as when unset) logs the calls on which the two differ,
# "record" logs every call, "off" runs the original alone, and "kon" gives the port's result without the original.
# The log is KON_SHADOW_LOG, or @NAME@_shadow.jsonl beside this file. It holds the calls' arguments: keep it private.
import ctypes
import json
import os
import struct
import threading

_FUNCTIONS = json.loads('@FUNCTIONS@')
_HERE = os.path.dirname(os.path.abspath(__file__))
_library = ctypes.CDLL(os.path.join(_HERE, "@NAME@.dll"))
_lock = threading.Lock()
_SCALARS = {"f32": ctypes.c_float, "f64": ctypes.c_double, "bool": ctypes.c_uint8}
for _sign, _prefix in (("i", "c_int"), ("u", "c_uint")):
    for _width in (8, 16, 32, 64):
        _SCALARS[f"{_sign}{_width}"] = getattr(ctypes, f"{_prefix}{_width}")


def _check(kind, value):
    """ctypes cuts integers to their width; here one that does not fit is an error."""
    if kind[0] in "iu":
        value = int(value)
        width = int(kind[1:])
        low, high = (-(1 << width - 1), (1 << width - 1) - 1) if kind[0] == "i" else (0, (1 << width) - 1)
        if not low <= value <= high:
            raise OverflowError(f"{value} does not fit {kind}")
    return value


def _make(name, parameters, result):
    function = getattr(_library, f"kon_{name}")
    types = []
    for kind in parameters:
        types += [ctypes.c_char_p, ctypes.c_uint64] if kind in ("bytes", "text") else [_SCALARS[kind]]
    data = result in ("bytes", "text")
    function.argtypes = types + ([ctypes.c_char_p, ctypes.c_uint64] if data else [ctypes.POINTER(_SCALARS[result])])
    function.restype = ctypes.c_int64 if data else ctypes.c_int32

    def call(*given):
        if len(given) != len(parameters):
            raise TypeError(f"{name} takes {len(parameters)} arguments")
        arguments = []
        for kind, value in zip(parameters, given):
            if kind in ("bytes", "text"):
                value = value.encode("utf-8") if kind == "text" else bytes(value)
                arguments += [value, len(value)]
            else:
                arguments.append(_check(kind, value))
        if not data:
            out = _SCALARS[result]()
            if function(*arguments, ctypes.byref(out)) != 1:
                return None
            return bool(out.value) if result == "bool" else out.value
        room = 256
        while True:
            buffer = ctypes.create_string_buffer(room)
            length = function(*arguments, buffer, room)
            if length < 0:
                return None
            if length <= room:
                value = buffer.raw[:length]
                return value.decode("utf-8") if result == "text" else value
            room = length

    call.__name__ = name
    return call


def _word(kind, value):
    if value is None:
        return "!"
    if kind == "f64":
        return "0x" + struct.pack(">d", value).hex()
    if kind == "f32":
        return "0x" + struct.pack(">f", value).hex()
    if kind == "bool":
        return "true" if value else "false"
    if kind in ("bytes", "text"):
        return "x:" + (value.encode("utf-8") if kind == "text" else bytes(value)).hex()
    return str(int(value))


def _log(entry):
    path = os.environ.get("KON_SHADOW_LOG") or os.path.join(_HERE, "@NAME@_shadow.jsonl")
    with _lock, open(path, "a", encoding="utf-8", newline="\n") as file:
        file.write(json.dumps(entry) + "\n")


def shadow(name, original):
    """The original function with the port run beside it. A failure of the port or of the log never reaches the caller,
    except a Kon trap, which ends the process: pass `kon anything gate` before shadowing a program that matters."""
    parameters, result = _FUNCTIONS[name]
    port = globals()[name]

    def call(*given):
        mode = os.environ.get("KON_SHADOW", "diff")
        if mode == "kon":
            return port(*given)
        if mode == "off":
            return original(*given)
        try:
            words = [_word(kind, value) for kind, value in zip(parameters, given, strict=True)]
        except Exception:
            words = None
        raised = None
        value = None
        try:
            value = original(*given)
        except Exception as error:
            raised = error
        if words is not None:
            try:
                wanted = _word(result, value)
                got = _word(result, port(*given))
                if mode == "record" or wanted != got:
                    _log({"function": name, "arguments": words, "result": wanted, "port": got, "from": "shadow"})
            except Exception as error:
                _log({"function": name, "arguments": words, "result": "", "port": f"{type(error).__name__}: {error}", "from": "shadow"})
        if raised is not None:
            raise raised
        return value

    return call


for _name, (_parameters, _result) in _FUNCTIONS.items():
    globals()[_name] = _make(_name, _parameters, _result)
