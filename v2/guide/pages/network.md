# Network
> TCP and UDP, a small web server, HTTP, WebSocket and TLS.

```kon
import http
import net
import text

/// One whole request, or the status to refuse it with.
func asked(caller: edit net.TcpStream): Result<http.HttpRequest, String> {
    var got: List<u8> = list[]
    while got.length < 100000 {
        // Adds what has come. 0: the caller has closed; below 0: silent for too long, or lost.
        if caller.read(edit got) <= 0 { return err("400 Bad Request") }
        let ok(request) = http.parseRequest(got, 50000) else err(why) {
            if why == http.HttpError.Truncated { continue }  // not all here yet: read on
            if why == http.HttpError.Overflow { break }      // a body of more than 50000 bytes
            return err("400 Bad Request")
        }
        return ok(take request)
    }
    return err("413 Content Too Large")
}

func send(caller: edit net.TcpStream, status: view String, page: view String) {
    let head = "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {page.byteLength}\r\nConnection: close\r\n\r\n"
    let _ = caller.writeText("{head}{page}")
}

/// Waits for one caller, answers, and closes.
func serve(listener: edit net.TcpListener) {
    var caller = listener.accept() ?: return
    let _ = caller.setTimeout(5000)  // milliseconds: a silent caller does not hold up the others for ever
    match asked(edit caller) {
        ok(request) => {
            if request.method == "GET" && request.target == "/tea" { send(edit caller, "200 OK", "<h1>Tea</h1>") }
            else { send(edit caller, "404 Not Found", "<h1>There is no {request.method} {request.target}</h1>") }
        }
        err(status) => { send(edit caller, status, "") }
    }
    let _ = caller.close()
}

/// What a client gets for `request`.
func fetched(listener: edit net.TcpListener, port: u16, request: view String): String {
    var client = net.connect("127.0.0.1", port) ?: return "no connection"
    let _ = client.writeText(request)
    serve(edit listener)
    let got = client.readToEnd() ?: return "no answer"
    let ok(response) = http.parseResponse(got, 1000000) else { return "no HTTP" }
    return "{response.status} {text.fromBytes(response.body) ?: ""}"
}

func main(): i32 {
    // Port 0 is any free one. A real server takes 8080, and then `while true { serve(edit listener) }`.
    var listener = net.listen("127.0.0.1", 0) ?: return 1
    let port = (listener.localAddress() ?: return 1).port
    print(fetched(edit listener, port, "GET /tea HTTP/1.1\r\nHost: here\r\n\r\n"))  //> 200 <h1>Tea</h1>
    print(fetched(edit listener, port, "GET /ale HTTP/1.1\r\nHost: here\r\n\r\n"))  //> 404 <h1>There is no GET /ale</h1>
    print(fetched(edit listener, port, "nonsense\r\n\r\n"))                         //> 400
    return 0
}
```

- `request.body` is a `List<u8>`: `text.fromBytes` makes a text of it, and `kon guide std/json` reads and writes JSON. What others sent goes into a page with `&`, `<`, `>` and `"` written as `&amp;`, `&lt;`, `&gt;`, `&quot;`.
- Keep what the server answers in a function without a network, `func answer(method, target, body)`, and test that (`kon guide testing`).
- To try it, build it and start the program itself: `kon build shop.kon -o shop.exe`. A server started by `kon run` goes on when only `kon run` is ended by its process number.
- `net.lastError()` says why something gave `none` or `false`. `setTimeout` keeps a silent partner from holding you up.
- `net.serve` gives a server of lines of text for many clients: `poll` returns who came, who left and what they said. That is enough for a chat or a small multiplayer game.
- HTTP is taken apart and put together by `std/http.kon`, WebSocket by `std/ws.kon`; both work on bytes, so you see every byte that is sent.
- To ask a server for something, by `https` or `http`, there is `std/fetch`: see below.

## Asking a server

```kon
import fetch

/// The price that the shop's server tells, or why there is none.
func price(shop: view fetch.Reach): String {
    let ok(answer) = shop.get("https://shop.example.org/price") else err(why) { return "no price: {why}" }
    if !answer.isGood() { return "the shop says {answer.status}" }
    return answer.text() ?: "no text"
}

func main() {
    // This part of the program reaches one server and no other.
    let shop = fetch.only(list[String("shop.example.org")])
    print(shop.allows("https://shop.example.org/price"))  //> true
    print(shop.allows("https://elsewhere.org/"))          //> false
    print(shop.get("https://elsewhere.org/").isErr())     //> true
}
```

- A `Reach` says where a part of the program may go. `*.example.org` names every machine whose name ends so, `127.0.0.1:8080` one port. A server that sends the asker on to another machine is not followed either. `fetch.anywhere()` goes everywhere: for a program whose user types the address.
- `most(bytes)` and `within(millis)` change what it takes at most: 16 megabytes and 30 seconds. `trusting(certificate)` adds the certificate of a server of your own.
- `post(address, "application/json", body)` sends; for headers of your own make a `fetch.question("PUT", address)` and give it to `ask`. `Authorization` and `Cookie` go to the first server only.
- `get`, `post` and `ask` wait. In a game, `shop.begin(question)` gives an `Asking`, and `shop.poll(edit asking)` in each frame says `none` until the answer is there.
- A server older than TLS 1.3 is refused. The TLS is written in Kon and nobody outside has reviewed it yet: do not send a bank's secrets through it.
