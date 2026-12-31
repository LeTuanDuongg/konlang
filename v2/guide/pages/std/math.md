# std/math
> Whole numbers: smallest, largest, power, root, sine by degrees.

For numbers with a fraction (`sqrtF`, `sinF`, `floorF`...) import `std/math3d.kon`.

```kon
import "std/math.kon" as math

func main() {
    print(math.maxI64(3, 9))        //> 9
    print(math.clampI64(12, 0, 10)) //> 10
    print(math.powI64(2, 10))       //> 1024
    print(math.isqrt(17))           //> 4
    print(math.gcd(12, 18))         //> 6
}
```
