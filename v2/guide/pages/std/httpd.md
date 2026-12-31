# std/httpd
> A web server in one thread: HTTP/1.1, HTTP/2 and HTTP/3, files of a folder, TLS.

```kon check
import "std/httpd.kon" as httpd

func main(): i32 {
    // Another machine reaches "0.0.0.0"; this address only this one.
    var site = httpd.open("127.0.0.1", 8080) ?: return 1
    while true {
        // Waits up to 100 milliseconds for requests; do the program's other work after it.
        for ask in httpd.poll(edit site, 100) {
            let answer = if ask.request.target == "/" { httpd.page(200, "<h1>Tea</h1>") } else { httpd.file("public", ask.request.target) }
            httpd.reply(edit site, ask.client, take answer)
        }
    }
    return 0
}
```

| Call | For |
|---|---|
| `open(address, port)` | a server without TLS, for this machine or behind a proxy; port 0 takes a free one, and `port(site)` says which |
| `openSafe(address, port, who, chance)` | the same with TLS 1.3 and HTTP/3 |
| `poll(edit site, millis)` | the requests that are all here, each an `Ask` with `client` and `request` (`method`, `target`, `getHeader(name)`, `body`) |
| `reply(edit site, client, answer)` | one answer for each request, now or in a later turn |
| `words(status, text)`, `page(status, html)` | an answer of plain text or HTML; `answer(status, kind, bytes)` of anything else |
| `file(folder, target)` | a file below `folder`, or 404; no `target` leads out of the folder |

What is too large, too slow or no HTTP is refused before the program hears of it. `kon guide network` builds a server by hand; `std/rooms` lets players meet.
