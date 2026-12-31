# std/date
> Calendar days, times and ISO 8601 text.

```kon
import "std/date.kon" as date
import "std/sys.kon" as sys

func main() {
    let day = date.date(2026, 2, 27)
    print(day.plusDays(3).text())                              //> 2026-03-02
    print(day.weekday())                                       //> Weekday.Friday
    print(date.daysBetween(day, date.date(2026, 12, 24)))      //> 300
    if some(read) = date.parseDate("2024-02-29") { print(date.isLeapYear(read.year)) }  //> true
    let now = date.fromSeconds(sys.unixMillis() / 1000)        // UTC
    print(now.date.year > 2024)                                //> true
}
```

`sys.unixMillis()` counts in UTC. For the clocks of a place, `std/zone.kon`: `zone.find("Europe/Paris")`, then `.at(seconds)`. The library does not know in which zone this computer stands; the page `kon guide c` shows a function that asks Windows for today.
