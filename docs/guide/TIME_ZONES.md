# What the clocks of a place show: `std/zone`

`std/date` knows days, times and a fixed distance from UTC. `std/zone` knows places: what clocks there show at a moment, and at which moment
they show a time. The rules of 598 time zones are inside the program, so it gives the same answer on every machine and needs nothing
from the system.

The program below is [examples/zone.kon](examples/zone.kon).

```kon
let paris = place("Europe/Paris")
let hanoi = place("Asia/Ho_Chi_Minh")

let meeting = paris.seconds(date.dateTime(2027, 7, 14, 9, 0, 0))   // 9 o'clock in Paris, as seconds since 1970
let clock = hanoi.at(meeting)                                      // clock.time is 2027-07-14T14:00:00
```

| Call | Result |
| --- | --- |
| `zone.find(view name)` | The zone with this name of the database, with the same capitals; `none` if there is none |
| `zone.names()` | All names in order. Some are older names of the same zone |
| `there.at(seconds)` | `time`, `offset` in seconds east of UTC, and `moved`: away from normal time, which is summer in most places and winter in Ireland |
| `there.shortName(seconds)` | `CEST`, or `+07` where there is no name |
| `there.seconds(local)` | The moment at which clocks there show this time |
| `there.moments(local)` | The same when it matters that a time never comes or comes twice |

## Times that never come, or come twice

Clocks in Paris go from 2 to 3 on 28 March 2027, so nobody sees 2:30 that night. On 31 October they go back from 3 to 2, and 2:30 comes
twice. `moments` says which in `times`: `Once`, `Never` or `Twice`. `before` counts as the clocks went before the change, `after`
as they went after it, and `change` is the moment of the change. `seconds` takes the change itself for a time that never comes, and the earlier
of two.

What has happened is best kept as seconds in UTC. What is planned for a place is best kept as its local time with the name of the zone,
because its rules can change before then.

## How old the rules are, and newer ones

The zones are of release **2025b** of the time zone database. `zone.version()` tells a program. Countries change their clocks several times a
year, so a program that runs for long should be able to take newer rules. `zone.read` takes a zone file (TZif, RFC 9636), one for each
zone, as Linux has them in `/usr/share/zoneinfo`:

```kon
match zone.read(view data) {
    ok(newer) => { let clock = newer.at(meeting) }
    err(fault) => { print("not taken: {fault}") }
}
```

The file may come from anywhere. One that is cut short, counts wrong, points past its end or has times out of order is refused with a
`ZoneFault` that says why: `NotAZoneFile`, `Truncated`, `BadCounts`, `LeapSeconds`, `BadKind`, `TooFar`, `OutOfOrder`, `BadRule` or
`RuleDisagrees`.

How the zones inside Kon are renewed is in [v2/zones](../../v2/zones/README.md).

## What it costs

The zones take 52 KB, only in a program that asks for one by name. A program that only reads files does not carry them.

## What it leaves out

- The zone the user is in. That is a question to the system, and Windows has names of its own.
- Leap seconds. As in Unix time, a day has 86,400 seconds.
