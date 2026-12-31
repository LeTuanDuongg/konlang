# A page in the browser
> A program for the browser: canvas, keys, mouse, sound, the graphics card.

```sh
kon play --web hello.kon                                   # builds, and serves it at http://127.0.0.1:8642; you open that
kon build --target wasm32 --web hello.kon -o site --release
```

The second one makes a folder with a page, `app.wasm` and what they need; put it on any web server. `kon ship web hello.kon -o site` makes one that a browser can install and that starts without a network.

The page calls three functions: `init` once, then `step` and `render` for every picture.

```kon web
import web

pub struct Page {
    x: f32
    y: f32
    clicks: i64
    wasDown: bool
}

pub func init(): Page {
    web.canvas(640, 360)
    return Page { x: 320.0, y: 180.0, clicks: 0, wasDown: false }
}

pub func step(page: edit Page, dt: f64) {
    let far = (200.0 * dt) as f32
    if web.key(37) { page.x -= far }  // left; 38 up, 39 right, 40 down, 32 space, 65 is A
    if web.key(39) { page.x += far }
    let isDown = web.mouseButtons() & 1 == 1
    if isDown && !page.wasDown {
        page.clicks += 1
        page.x = web.mouseX()
        page.y = web.mouseY()
        web.tone(440.0, 0.1, 0.2, 0)
    }
    page.wasDown = isDown
}

pub func render(page: view Page) {
    web.clear(web.rgba(18, 20, 34, 255))
    web.circle(page.x, page.y, 24.0, web.rgba(255, 190, 70, 255))
    let line = "{page.clicks} clicks"      // web.text takes a `view str`, so the String is lent as one
    web.text(line, 16.0, 28.0, 20.0, web.rgba(255, 255, 255, 255))
}
```

There is no document tree here: a page is drawn on its canvas, texts and buttons too. Colors are `web.rgba(red, green, blue, alpha)`, places are `f32` pixels from the upper left. `web.image` shows pixels, `web.program` and `web.draw` are WebGL2, `web.gpuShader` and `web.gpuDispatch` WebGPU. No threads, files or network in the browser.

`step` always gets 1/60 s and may be called several times before `render`. A click shorter than a step still shows as one step with the button down. The mouse may be outside of the canvas: compare `web.mouseX()` with its size.

## Try it without a browser

- Keep the rules in a file of their own that does not import `std/web.kon`, and test it with `kon test`, as in `kon guide games`. A program that imports `std/web.kon` is only linked for the browser.
- `app.js` runs in Node too: `new KonHost()` without a canvas keeps what was drawn in `host.calls`. The head of that file says how.

All functions: `kon guide std/web`.
