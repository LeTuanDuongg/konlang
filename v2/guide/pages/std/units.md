# std/units
> Numbers with a unit in their type: seconds, meters, degrees.

```kon
import "std/units.kon" as units

func main() {
    let frame = 16.ms
    let angle: units.Degrees = 90.deg
    print((frame + 4.0) as f64)  //> 20
    print(angle as f64)          //> 90
}
```

A `Seconds` does not fit where `Milliseconds` are wanted.
