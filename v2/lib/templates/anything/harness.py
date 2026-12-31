# Answers calls to the original Python functions of a pack, for `kon anything`: JSON-RPC 2.0, one request a line on
# standard input and one answer a line on standard output. Values are words (std/port_wire.kon), so no bit is lost.
# A session is one request: the calls on one handle, answered together.
# usage: python harness.py PACK.json
import importlib.util
import json
import os
import struct
import sys


def decode(kind, word):
    if kind[0] in "iu":
        return int(word)
    if kind == "f64":
        return struct.unpack(">d", bytes.fromhex(word[2:]))[0]
    if kind == "f32":
        return struct.unpack(">f", bytes.fromhex(word[2:]))[0]
    if kind == "bool":
        return word == "true"
    data = bytes.fromhex(word[2:])
    return data if kind == "bytes" else data.decode("utf-8")


class Outside(Exception):
    pass


def encode(kind, value):
    if kind[0] in "iu":
        if isinstance(value, bool) or not isinstance(value, int):
            raise Outside(f"{type(value).__name__} is not {kind}")
        width = int(kind[1:])
        low, high = (-(1 << width - 1), (1 << width - 1) - 1) if kind[0] == "i" else (0, (1 << width) - 1)
        if not low <= value <= high:
            raise Outside(f"{value} does not fit {kind}")
        return str(value)
    if kind in ("f64", "f32"):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise Outside(f"{type(value).__name__} is not {kind}")
        try:
            return "0x" + struct.pack(">d" if kind == "f64" else ">f", value).hex()
        except OverflowError:
            raise Outside(f"{value} does not fit {kind}")
    if kind == "none":
        return "ok"
    if kind == "bool":
        if not isinstance(value, bool):
            raise Outside(f"{type(value).__name__} is not bool")
        return "true" if value else "false"
    if kind == "text":
        if not isinstance(value, str):
            raise Outside(f"{type(value).__name__} is not text")
        return "x:" + value.encode("utf-8").hex()
    if not isinstance(value, (bytes, bytearray)):
        raise Outside(f"{type(value).__name__} is not bytes")
    return "x:" + bytes(value).hex()


def type_of(parameter):
    return parameter if isinstance(parameter, str) else parameter["type"]


def steps_of(words):
    """The words between ";": those that open the handle, then each call's number and arguments."""
    steps = [[]]
    for word in words:
        if word == ";":
            steps.append([])
        else:
            steps[-1].append(word)
    return steps


def run_session(session, module, functions, words):
    first, *steps = steps_of(words)
    target = module
    for part in session["open"].get("original", session["open"]["name"]).split("."):
        target = getattr(target, part)
    kinds = [type_of(p) for p in session["open"].get("parameters", [])]
    try:
        handle = target(*[decode(kind, word) for kind, word in zip(kinds, first, strict=True)])
    except Exception:
        if not session["open"].get("fails"):
            raise
        handle = None
    if handle is None:
        return "!"
    answers = ["ok"]
    for number, *arguments in steps:
        item = functions[int(number)]
        try:
            value = getattr(handle, item.get("original", item["name"]))(
                *[decode(type_of(kind), word) for kind, word in zip(item["parameters"], arguments, strict=True)])
        except Exception:
            if not item.get("fails"):
                raise
            value = None
        answers.append("!" if value is None and item["result"] != "none" else encode(item["result"], value))
    if session.get("close"):
        getattr(handle, session["close"])()
    return "\t".join(answers)


def main():
    # What the original prints must not mix with the answers.
    answers = os.fdopen(os.dup(1), "w", encoding="ascii", newline="\n")
    os.dup2(2, 1)
    with open(sys.argv[1], encoding="utf-8") as file:
        pack = json.load(file)
    folder = os.path.dirname(os.path.abspath(sys.argv[1]))
    module_path = os.path.join(folder, pack["original"]["module"])
    sys.path.insert(0, os.path.dirname(module_path))
    spec = importlib.util.spec_from_file_location("kon_anything_original", module_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    session = pack.get("session")
    functions = {}
    for item in pack["functions"] if session is None else []:
        target = module
        for part in item.get("original", item["name"]).split("."):
            target = getattr(target, part)
        functions[item["name"]] = (target, [type_of(p) for p in item["parameters"]], item["result"])
    for line in sys.stdin:
        request = json.loads(line)
        reply = {"jsonrpc": "2.0", "id": request["id"]}
        try:
            if session is not None:
                reply["result"] = run_session(session, module, pack["functions"], request["params"])
                answers.write(json.dumps(reply) + "\n")
                continue
            target, parameters, result = functions[request["method"]]
            value = target(*[decode(kind, word) for kind, word in zip(parameters, request["params"], strict=True)])
            reply["result"] = "!" if value is None else encode(result, value)
        except Outside as error:
            reply["error"] = {"code": -32001, "message": str(error)}
        except Exception as error:
            reply["error"] = {"code": -32000, "message": f"{type(error).__name__}: {error}"}
        answers.write(json.dumps(reply) + "\n")
    answers.flush()


main()
