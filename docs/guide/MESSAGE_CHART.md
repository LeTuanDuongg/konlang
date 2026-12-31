# Draw who sent what to whom: `std/message_chart`

A program with actors or network calls is easier to follow as a picture of its messages. `std/message_chart` notes each
message as it is sent and prints a sequence diagram, as text or for Mermaid. The idea is from the language Ballerina.

The program below is [examples/message_chart.kon](examples/message_chart.kon).

## Actors

Make the group with `watchedOffice`, which takes the actors' names, and send with `tell` and `post`:

| Instead of | Write | Where |
| --- | --- | --- |
| `actor.office<Note>(2, 8)` | `actor.watchedOffice<Note>(2, 8, list["till", "book"])` | Where the group is made |
| `here.send(to, note)` | `actor.tell(here, to, note)` | Inside a handler |
| `group.input().send(to, note)` | `actor.post(group.input(), to, note)` | Outside the actors |

The message type needs `derive(Show)`, because its text goes over the arrow. In an ordinary `office`, `tell` and `post`
are just `send`, so a program can keep them and choose at the start whether it is watched.

```kon
print(group.input().chart().toText())
```

```text
till            book            outside
 | Note.Pay(5)   |               |
 |<------------------------------|
 | Note.Paid(5)  |               |
 |-------------->|               |
```

## Network calls and anything else

Note the arrow by hand, just before the message leaves. Any two names will do.

```kon
let chart = messages.chart(list["client", "server"])
let asked = chart.arrow("client", "server", "GET /score")
if !client.writeLine(view question) { chart.lost(asked) }
```

An arrow that was `lost` ends in `x`. `chart.mermaid()` gives a `sequenceDiagram` that Markdown viewers draw.

## Good to know

- A chart can be used from several threads through a `view`. The order of its arrows is the order in which they were
  noted. An arrow noted before its message leaves always stands above the answer; two messages that have nothing to do
  with each other may stand in either order.
- It keeps the first 1000 arrows (`chartOf(names, limit)` sets another limit), and counts the others in `dropped()`.
- A label is cut after 60 characters and a name after 30. Line ends in them become spaces.
- It shows what one run did. It cannot be drawn from the source alone: which actor or address a message goes to is a
  value that exists only while the program runs.
- Labels show what is in the messages. Do not print a chart where passwords or other secrets are sent.
