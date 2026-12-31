def weigh(data):
    if data[:3] != b"KoN":
        return -1
    if len(data) < 4:
        return -1
    if data[3] != 3:
        return -2
    at, total, opened = 4, 0, 0
    while at + 2 <= len(data):
        kind, length = data[at], data[at + 1]
        at += 2
        if length > len(data) - at:
            return -3
        if kind == 40:
            opened += 1
        elif kind == 41:
            if opened == 0:
                return -4
            opened -= 1
            if opened == 2 and length == 5:
                total += 1000
        else:
            total += sum(data[at:at + length])
        at += length
    return total
