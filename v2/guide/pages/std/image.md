# std/image
> Pictures in memory, PNG and QOI.

```kon
import "std/image.kon" as im
import "std/sys.kon" as sys

func main() {
    var picture = im.imageNew(64, 32)
    for y in 0..32 { for x in 0..64 { picture.setPixel(x as u32, y as u32, (x * 4) as u8, 80, 160, 255) } }
    print("{picture.width} {picture.height}")            //> 64 32
}
```
