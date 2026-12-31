"""Totals by name of `name,amount` lines. usage: tally.py [--least N] [--save FILE] < lines"""
import sys


def main(arguments):
    least = 0
    save = None
    while arguments:
        flag = arguments.pop(0)
        if flag == "--least" and arguments:
            least = int(arguments.pop(0))
        elif flag == "--save" and arguments:
            save = arguments.pop(0)
        else:
            sys.stderr.write("usage\n")
            return 2
    totals = {}
    refused = 0
    for line in sys.stdin.buffer.read().split(b"\n"):
        if not line:
            continue
        name, comma, amount = line.partition(b",")
        if not comma or not name or not amount or len(amount) > 9 or any(byte < 48 or byte > 57 for byte in amount):
            refused += 1
            continue
        totals[name] = totals.get(name, 0) + int(amount)
    out = b"".join(name + b" " + str(total).encode() + b"\n" for name, total in sorted(totals.items()) if total >= least)
    sys.stdout.buffer.write(out)
    if save:
        with open(save, "wb") as file:
            file.write(b"# " + str(len(totals)).encode() + b" names\n" + out)
    return 3 if refused else 0


sys.exit(main(sys.argv[1:]))
