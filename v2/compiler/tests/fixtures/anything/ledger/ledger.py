"""Amounts and references of a small ledger: the hot functions of a program that stays in Python."""


def parse_amount(text):
    """Cents of "-1,234.5", or ValueError."""
    body = text.strip(" ")
    negative = body.startswith("-")
    if negative:
        body = body[1:]
    whole, dot, part = body.partition(".")
    if not whole or len(whole) > 15 or (dot and not part) or len(part) > 2:
        raise ValueError("not an amount")
    total = 0
    for place, letter in enumerate(whole):
        if letter == "," and place > 0:
            continue
        if not "0" <= letter <= "9":
            raise ValueError("not an amount")
        total = total * 10 + ord(letter) - 48
    for letter in part.ljust(2, "0"):
        if not "0" <= letter <= "9":
            raise ValueError("not an amount")
        total = total * 10 + ord(letter) - 48
    return -total if negative else total


def checksum(data, seed):
    value = seed
    for byte in data:
        value = ((value ^ byte) * 16777619) & 0xFFFFFFFF
        value = ((value << 5) | (value >> 27)) & 0xFFFFFFFF
    return value


def settle(balance, rate, days):
    """Interest by day, rounded the way IEEE 754 rounds each step."""
    for _ in range(days):
        balance = balance + balance * rate
    return balance


def slug(text):
    out = []
    for letter in text:
        if letter.isascii() and letter.isalnum():
            out.append(letter.lower())
        elif out and out[-1] != "-":
            out.append("-")
    return "".join(out).rstrip("-")
