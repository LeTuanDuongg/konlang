"""A stack of whole numbers with a limit: a session of a Python class."""


class Stack:
    def __init__(self, limit):
        if limit == 0:
            raise ValueError("a stack needs room")
        self.limit = limit
        self.items = []

    def push(self, value):
        if len(self.items) == self.limit:
            return False
        self.items.append(value)
        return True

    def pop(self):
        return self.items.pop()

    def swap(self):
        if len(self.items) > 1:
            self.items[-1], self.items[-2] = self.items[-2], self.items[-1]

    def text(self):
        return ",".join(map(str, self.items))
