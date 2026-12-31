# std/http
> HTTP/1.1 requests and responses as values, to and from bytes.

It does not open connections: that is `std/net.kon`. `kon guide network` has a server and a client.

```kon
import "std/http.kon" as http
import "std/text.kon" as text

func main() {
    let raw = text.toBytes("GET /tea?hot=1 HTTP/1.1\r\nHost: here\r\n\r\n")
    let ok(request) = http.parseRequest(raw, 1000) else err(why) {
        print(why)
        return
    }
    print("{request.method} {request.target} {request.getHeader("host") ?: "-"}")  //> GET /tea?hot=1 here
    let ok(url) = http.parseUrl("http://example.org:8080/a?b=c") else { return }
    print("{url.host} {url.port} {url.path} {url.query}")                          //> example.org 8080 /a b=c
}
```
