# std/gfx
> A window of your own on Windows: shapes, texts, pictures, keyboard and mouse.

The loop is yours: read the events, draw into a `Canvas`, show it. For a game that you change while it runs, `kon new NAME --game2d` is the better start; for a page in the browser, `std/web.kon`.

```kon check
import "std/gfx.kon" as gfx

func main(): i32 {
    if gfx.open("Kon", 320, 200, 3) == 0 { return 1 }
    var canvas = gfx.canvas(320, 200)
    var x: i32 = 0
    var running = false          // true in a program of yours
    while running {
        var event = gfx.poll()
        while event != gfx.eventNone() {
            if event == gfx.eventClose() { running = false }
            event = gfx.poll()
        }
        if gfx.isKeyDown(39) { x += 2 }
        canvas.clear(gfx.rgb(20, 24, 40))
        canvas.rect(x, 90, 20, 20, gfx.rgb(255, 200, 80))
        canvas.present()
        gfx.sync(60)
    }
    gfx.close()
    return 0
}
```
