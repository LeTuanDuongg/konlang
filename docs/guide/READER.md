# Kon Browser and Kon Reader for MCP clients

Start with `kon_reader` for HTML. It reads a URL or workspace file without opening a window, starting WebView2 or downloading page assets. Use the media tools for selected figures, frames and audio. Choose `kon_browser` when a page requires JavaScript or a rendered screenshot. No desktop app needs to be running.

## Research several sources in one call

Use `kon_research` to compare known URLs. Supply one short question or phrase. The following call searches two languages for the population of Vietnam.

```json
{
  "urls": [
    "https://vi.wikipedia.org/wiki/Vi%E1%BB%87t_Nam",
    "https://en.wikipedia.org/wiki/Vietnam"
  ],
  "query": "số người sinh sống",
  "alternatives": ["dân số", "population"],
  "engine": "auto",
  "max_bytes": 1024
}
```

The tool reads 1–20 HTTP(S) URLs of up to 2,048 UTF-8 bytes each. A batch starts one worker per distinct URL, up to 20 at once. Rendering many pages concurrently can be expensive. Use `static` for HTML-only batches. Identical input URLs share a request. Results follow the first appearance of each source, regardless of which request finishes first. Workers write bounded results to a per-call temporary directory and remove them on normal return. If the Windows temporary folder is unavailable, the tool tries its own build directory. A forced termination can leave temporary files there.

| Engine | Behaviour |
|---|---|
| `auto` (default) | Read static HTML first. If there is no hit, the HTML contains a script marker and either the extracted text is under 1,024 bytes or the URL has a fragment, try a private WebView2 view. An HTTP or parser failure stays a failure. |
| `static` | Read HTML only. Page scripts never run. Use this when subrequests or script execution are undesirable. |
| `browser` | Render the page with JavaScript, without a screenshot. Useful for pages with long static menus or placeholders. Requires the WebView2 worker. |

Only submit URLs you are authorized to read. Both `browser` and `auto` can execute website code and load subresources. A new research call reads the sources again. For repeated questions about a single rendered page, use `kon_browser`.

The query and up to four optional `alternatives` each take 1–128 UTF-8 bytes. Supply equivalent paraphrases or translations, preserving names, dates and negation. A worker searches for the literal query first, then the supplied alternatives, then [local Vietnamese and English concepts](../../v2/tools/reader/evidence.kon), then nearby terms when applicable. For supported measurements such as population and GDP, the ranking favors dated values near the term and table labels followed by a value. It discounts older figures, projections and references. Include the year in the question when looking for a particular period. A high rank does not guarantee the latest value. The built-in vocabulary is finite. No embedding service or language model runs inside the tool. Check the passage for relevance before citing it.

The result has three fields.

- `passages` contains up to one selected excerpt per distinct URL. Byte-identical quotes share one entry with all their `sources`. Similar wording or different quantities remain separate. Each source records the original zero-based `input` index, final `url`, available `title` and `section`, the engine and the match type. `start` and `end` are UTF-8 byte offsets in the extracted text, with an exclusive end. They can change on a later visit. A section is the closest matching preceding heading, when available.
- `issues` lists URLs that failed or had no matching passage. Inspect it even when the MCP call succeeds. One failure does not discard other evidence.
- `quote_bytes` counts the returned quotes once each. `max_bytes` defaults to the larger of 4,096 and 256 bytes per distinct URL (5,120 for 20 distinct URLs). Explicit budgets must allow at least 256 bytes per distinct URL and at most 32,768 total. Each URL receives an equal share, rounded down. Source metadata and JSON encoding are extra.

## Read only the relevant passage

Call `kon_reader` with a phrase and a text budget. For example, to find how IANA describes the use of example domains, send

```json
{"url":"https://www.iana.org/help/example-domains","query":"documentation","max_bytes":512}
```

Any of `query`, `queries`, `max_bytes`, `offset` or `reuse:true` selects compact text and omits the arrays of headings, links, tables and media. Omit these options to discover those items. Reconnect the MCP client after updating the server if its tool list still shows the old parameters.

- `max_bytes` limits the UTF-8 bytes in `text` to 256–32,768, default 4,096. The title, URL, JSON encoding and metadata add bytes. Token counts depend on the model.
- `query` accepts 1–128 UTF-8 bytes. A hit returns context and the original byte position in `match_offset`. A miss returns `matched:false` and empty text.
- `offset` starts reading or searching at a UTF-8 boundary in the extracted text. Pass `next_offset` as the next `offset` when present. Search windows can overlap to catch matches spanning a boundary.

### Find a passage when the phrasing differs

Both readers first search for a literal occurrence, ignoring ASCII case. If none exists, they rank short groups of nearby words on the same line. A query without accents can find Vietnamese words with accents, including `đ`. Explicit marks are respected. Spacing, punctuation and word order can differ. A long Latin word may differ by one edit, including an adjacent swap. Numbers must agree.

A standalone heading can match the leading half of a longer subject. For example, `Giao thông vận tải` may return the heading `Giao thông`. Approximate hits include `match_type:"approximate"`, `matched_terms` and `total_terms`. Check the returned passage before relying on it. These are word matches, not proof of a paraphrase. Queries with repeated normalized terms or more than 16 terms use literal search only.

### Ask several questions about one page

When the phrases are known, send one request. The Reader loads and extracts the document once. This example allows up to 512 bytes of text per phrase.

```json
{"url":"https://www.iana.org/help/example-domains","queries":["documentation","registration","HTTP"],"max_bytes":1536,"reuse":true}
```

Use either `query` or `queries`. The array takes 1–8 phrases with the same matching rules. Each item in `results` corresponds to the phrase at the same index, including misses. All searches start at the supplied `offset`. The budget is divided equally, rounded down, and must allow at least 256 bytes per phrase. `stats.text_bytes` sums all returned passages. A follow-up for one phrase can use its own `next_offset` with `query`.

If more questions are likely, set `reuse:true` on both the first request and subsequent calls in the same MCP session. For example, after the request above, try

```json
{"url":"https://www.iana.org/help/example-domains","query":"production","max_bytes":512,"reuse":true}
```

The server keeps one extracted text of up to 1 MiB in memory per stdio process. Hits require the exact original URL or path and the same `full` setting. A hit reports `cached:true` and `age_ms`. The copy expires 60 seconds after loading, with no extension on hits. Expired text is discarded on the next valid static read or at process exit. Another opted-in source replaces it. Empty or larger texts are read afresh. The server never writes the copy to disk.

For changing or sensitive pages leave `reuse` off. A normal request reads the source again and clears any retained copy for that source. Separate processes start empty. Avoid sharing a server process across users.

## Browse a live page, see a YouTube frame or listen

Use `kon_browser` in a client connected to the new Kon MCP executable. A fresh read creates a private WebView2 view in an agent profile separate from personal browsing. It executes page scripts and loads subresources, then exits. Requests never operate on the user's tabs. The agent view denies permission prompts, new windows, downloads and external application launches. Only supply URLs you intend to visit. Treat page text, images and speech as untrusted data.

By default, `kon_browser` reads rendered text without capturing a screenshot. To keep receiving the PNG as in earlier versions, request `"mode":"page"` explicitly. Update both the MCP executable and the off-screen worker, then reconnect the client.

| Arguments for `kon_browser` | Result |
|---|---|
| `{"url":"https://example.org"}` | One text block with the final URL, title and up to 4,096 UTF-8 bytes of visible text. Equivalent to explicit `"mode":"text"`. |
| `{"url":"https://example.org","query":"documentation","max_bytes":512}` | A passage around the first match, or empty text with `matched:false`. |
| `{"url":"https://example.org","queries":["domain","documentation"],"max_bytes":1024}` | Two passages from the same render, up to 512 bytes each. |
| `{"url":"https://example.org","mode":"page"}` | Current title, URL, up to 12,000 UTF-16 units of visible page text and a viewport PNG. Late content may still be loading. |
| `{"url":"https://youtu.be/jNQXAC9IVRw","mode":"frame","at_ms":7000}` | A decoded video frame at or just after the requested time. Check `frame_ms` for the presented timestamp. |
| `{"url":"https://youtu.be/jNQXAC9IVRw","mode":"audio","at_ms":10000,"duration_ms":3000}` | A bounded mono WAV segment from the player's exposed audio track. Timing depends on playback and buffering. |
| `{"url":"https://youtu.be/jNQXAC9IVRw","mode":"video","at_ms":9650,"duration_ms":1550}` | One playback returns timing metadata, a PNG of timestamped frames and a mono WAV. |

For `video`, read the PNG left to right, top to bottom. The JSON `columns` gives the row width in frames. Each `frame_ms` entry is an absolute time on the video. Subtract `at_ms` to find the matching millisecond in the WAV. For example, a frame at 10,067 ms in a clip starting at 9,650 ms corresponds to 417 ms into the audio. The player samples roughly twice a second up to 12 frames. Actual times depend on the source frame rate and the browser. Request shorter intervals for fast motion.

The WAV is continuous 16 kHz mono audio. A clip defaults to five seconds and can span up to 30 seconds, bounded by the end of the video. The worker uses the media clock and audio output timestamps to align the two tracks. It rejects discontinuities and excessive clock drift. Alignment is approximate. The client receives the result after capture and must support both image and audio blocks. This mode does not stream full-motion video to the model.

Text mode uses the same `query`, `queries`, `max_bytes` and `offset` rules as the static reader. The worker samples the main document's `innerText` about 850 ms after DOMContentLoaded. Content loaded later, images, canvas text and nested frames may be missing. The sample contains up to 349,525 UTF-16 code units, at most 1 MiB in UTF-8. If `truncated:true`, a missed query says nothing about the rest of the page. The response budget limits only the passage returned. A `next_offset` continues within the sample.

### Ask follow-up questions about a JavaScript page

Send the following as separate `kon_browser` calls in the same stdio process.

```json
{"url":"https://vi.wikipedia.org/wiki/Vi%E1%BB%87t_Nam","query":"Hà Nội","max_bytes":512}
```

```json
{"url":"https://vi.wikipedia.org/wiki/Vi%E1%BB%87t_Nam","query":"Liên kết ngoài","max_bytes":512}
```

Text mode defaults to `reuse:true`. The first successful nonempty read reports `cached:false`. For 60 seconds after extraction the same input URL can be searched or paged in memory, including passages outside the initial answer. Hits report `cached:true` and `age_ms` and do not extend the deadline. The process retains one rendered text, title and source separately from the static Reader. Changing the URL, including the fragment or query string, requests a new render. Use the original URL again after a redirect.

Set `reuse:false` to discard a copy for that URL and read once without retaining the result. Use this for sensitive or changing content. Expired text is discarded on the next text read or at process exit. A new session starts empty. Screenshots, video and audio always use a fresh view and do not accept `reuse`. The text cache holds no live tab, JavaScript state or media.

The [player integration](../../v2/tools/browser/player.js) uses the page's video element. It does not record other applications or the microphone. Playback may be audible. Login requirements, consent, ads, restricted streams, missing tracks, site changes and timeouts can prevent sampling. No account or access restrictions are bypassed. Use `frame` or `audio` when only one track is needed.

Use `kon_reader_youtube` for lightweight public metadata. It accepts watch, youtu.be, Shorts, live and embed links, including a start time. It can return public preview thumbnails and a short caption excerpt if available. Thumbnails have no exact timestamp. Captions may be absent even if a language is listed.

For direct WAV, MP3, M4A or MP4 sources, use `kon_reader_audio` with a URL or workspace-relative path, e.g. `{"path":"examples/demo.mp4","at_ms":1000,"duration_ms":3000}`. Windows Media Foundation decodes a bounded in-memory file. Kon returns mono WAV at up to 16 kHz. The default duration is 10 seconds for direct files and 5 seconds for browser audio. Request 1 to 30,000 milliseconds starting at 0 to 86,400,000 milliseconds. CLI equivalents for the static companion use `--audio` or `--youtube`, with optional `--at-ms=N` and `--duration-ms=N`.

## Static documents and files

An agent can read a static web page, find the figures and videos, then inspect selected images or video frames. The [reader](../../v2/tools/reader/reader.kon) extracts UTF-8 HTML locally. The [Windows client](../../v2/tools/reader/winhttp.kon) fetches the document when given an HTTP or HTTPS URL.

## Read a document, then inspect the figures

Connect the MCP client over stdio to the configured Kon executable with the single argument `mcp`. Start it in the project root for relative paths. After changing the executable, reconnect the server or start a fresh client session. The [Kon MCP module](../../v2/compiler/mcp_reader_v2.kon) advertises these tools when it finds `kon-reader.exe` next to the server executable.

1. Call `kon_reader` on the page. Use exactly one of `url` or `path`. The optional booleans `full` and `stats` correspond to the CLI flags below.

   ```json
   {"url":"https://docs.blender.org/manual/en/latest/modeling/meshes/editing/face/grid_fill.html","stats":true}
   ```

2. Inspect `media` in the returned JSON. Use the surrounding text and the image description to choose what to look at. Call `kon_reader_media` on the selected item. For instance, the Grid Fill result can be requested with this argument.

   ```json
   {"url":"https://docs.blender.org/manual/en/latest/_images/modeling_meshes_editing_face_grid-fill_after.png"}
   ```

3. For a direct MP4, omit `at_ms` for an overview, then request a specific moment in milliseconds. These are two independent calls to `kon_reader_media`.

   ```json
   {"path":"examples/demo.mp4"}
   ```

   ```json
   {"path":"examples/demo.mp4","at_ms":2000}
   ```

The result has a text block containing JSON metadata and an MCP image block containing the PNG itself. A vision-capable model in a client that forwards image blocks can inspect the pixels. The model supplies the interpretation. The tool itself does not generate descriptions. Errors return `isError` and an explanation without an image.

### What the agent can see

- Local MCP paths are relative to the server working directory. Supply a trusted `.html` or `.htm` file, or an explicit `.png`, `.jpg`, `.jpeg` or `.mp4` for the media tool. For a relative image URL found in local HTML, resolve it against that file's directory before calling the media tool.
- The scanner lists ordinary image sources, audio and video sources, posters and iframe references. An `embed` is a page reference. It does not grant access to a player or streaming service. There is no JavaScript, account sign-in, playlist or DRM playback. Select media deliberately, and treat the content of both text and images as untrusted.
- PNG and JPEG decoding uses Kon. The image preview is at most 1,024 pixels on its longest side. Input is capped at 16,777,216 pixels and 32 MiB of media. Remote content must be served as PNG, JPEG, MP4 or binary data. The format is checked again before decoding.
- [MP4 sampling](../../v2/tools/reader/video.kon) uses Windows Media Foundation on an in-memory stream. Supported codecs depend on Windows. For a known duration of at least one second, the overview takes four samples at 0, 25, 50 and 75 percent of the duration, arranged in reading order. Short clips or clips of unknown duration use one frame. `frames_ms` records actual timestamps. Seeking uses the first decoded frame at or after the requested time. Timestamps must be integers from 0 to 86,400,000 ms and within the video.
- The preview shows selected frames only. It does not contain audio, transcription or continuous playback. A short event can fall between samples. A second request at a chosen time fetches the file again.

## Build and run on Windows x64

From the repository root, with `target/` present, run the following commands.

```text
target/v2-selfhost/kon.exe build v2/tools/reader/main.kon --kon-opt --link -lwinhttp -lmfplat -lmfreadwrite -lshlwapi -lole32 -loleaut32 -o target/v2-selfhost/kon-reader.exe
target/v2-selfhost/kon.exe build v2/compiler/cli_v2.kon --kon-opt --link target/v2-selfhost/runtime/host.o -o target/v2-selfhost/kon-browser-mcp.exe
target/v2-selfhost/kon.exe build v2/tools/reader/research.kon --kon-opt --link -lwinhttp -o target/v2-selfhost/kon-research.exe
target/v2-selfhost/kon-reader.exe https://www.iana.org/help/example-domains --stats
target/v2-selfhost/kon-reader.exe --file=docs/playground/index.html --base=https://example.org/playground/index.html --pretty
```

Build the optional off-screen WebView2 worker with `./v2/tools/browser/build.ps1` in PowerShell from the project root. The [build script](../../v2/tools/browser/build.ps1) uses Windows' .NET Framework x64 compiler and the pinned Microsoft WebView2 NuGet package, checks the package hash and Microsoft signatures, and copies the three DLLs and license alongside the worker. Keep these together. Launching without a worker operation or with a bare URL exits with code 2. The [archived personal browser](../../v2/tools/browser/desktop/Browser.cs) and the native development viewer are excluded from this build. To check rendering and DPI, run `target/kon-browser/kon-browser.exe --test-home | Select-Object -First 1` in PowerShell. The canvas pixel width should equal CSS width times device pixel ratio, rounded to a whole pixel.

The second command builds a copy of the full Kon CLI for MCP without replacing the compiler used to build it. Use the absolute path of `target/v2-selfhost/kon-browser-mcp.exe` as the server command in the project's `.mcp.json` for Claude Code or the `[mcp_servers.kon]` section in Codex's config. Leave `args` as `["mcp"]`. Keep `kon-reader.exe` and `kon-research.exe` beside `kon-browser-mcp.exe`. The server advertises `kon_research` when it finds the research companion. These builds use Kon's linker and Windows system libraries, including Media Foundation. No browser profile or API key is required.

## Calling from an agent

Pass the URL as one argument, including the query string. A local file requires the explicit `--file=PATH` option. When using a shell, quote arguments containing spaces or shell metacharacters. Read standard output as UTF-8 JSON and check the exit code before using the result.

| Option | Effect |
|---|---|
| `--file=PATH` | Read an HTML file. Use only for a local path the caller has chosen. |
| `--base=URL` | Resolve relative links in a file against an HTTP(S) URL. Without a base, relative links can stay relative. |
| `--full` | Include text around the main content, navigation, footers and suspected ads. Hidden elements, scripts and styles still stay out. |
| `--query=PHRASE` | Find a passage with context. |
| `--queries=JSON` | Search a JSON array of phrases in one read. In PowerShell use `'--queries=["documentation","HTTP"]'`. Session reuse is provided by MCP. |
| `--max-bytes=N` | Set the compact text budget in UTF-8 bytes. |
| `--offset=N` | Continue reading or searching at the given byte offset. |
| `--pretty` | Indent JSON for a human reader. |
| `--stats` | Add input and extracted text sizes in UTF-8 bytes, and load and extraction times in milliseconds. Extraction time excludes final JSON serialization. These are byte counts, not model token counts. |

In the default structured mode, exit code 0 gives an object with the following fields.

| Field | Meaning |
|---|---|
| `url`, `title` | Final URL after redirects, or the file's base URL, and the HTML title |
| `text` | Text in reading order. Ordinary whitespace collapses, block boundaries add lines and `pre` retains indentation |
| `headings` | Array of objects with `level` from 1 to 6 and `text` |
| `links` | Array of objects with `text` and `url`. Links are data and are never automatically visited |
| `tables` | Arrays of rows of cell strings. Spanned cells are not expanded. Nested tables are outside the supported subset |
| `media`, `media_truncated` | Up to 100 references with `kind`, `url` and optional `alt`. A true flag means some references were omitted |
| `empty` | No readable text found. A JavaScript app shell can give this result even after a successful fetch |
| `links_truncated` | The list reached the cumulative URL byte limit |
| `stats` | Optional `input_bytes`, `text_bytes`, `load_ms` and `extract_ms` |

For example, a page containing `<main><h1>Kon</h1><p>Hello</p></main>` with no base gives the following result.

```json
{"url":"","title":"","text":"Kon\nHello","headings":[{"level":1,"text":"Kon"}],"links":[],"tables":[],"media":[],"media_truncated":false,"links_truncated":false,"empty":false}
```

On an input, transport or extraction error, the command exits with code 1 and returns a JSON object such as `{"error":"HTTP status 404"}`. The `--help` command prints usage as plain text. The separate `--media` mode, with optional `--at-ms=N`, is the companion protocol. It writes metadata on one line and a base64 PNG on the next. Use the MCP tool to keep those bytes out of text context.

### Reading strategy and limits

- By default, prefer visible `main` and `article` content when present. Otherwise use the rest of the visible text. The scanner filters common navigation, ad, cookie and sharing markers by element, role, ID or class. This heuristic can miss ads or omit relevant content. Retry with `--full` for a broader extraction.
- Only the document and at most five redirects are fetched. The client disables automatic authentication and cookies, rejects HTTPS downgrades and keeps WinHTTP certificate checks enabled. It requests no scripts, images, frames, fonts or stylesheets. It does not execute JavaScript, sign in, click or submit forms.
- Use only URLs and files the caller is authorized to read. Redirects can change hosts. A service exposing this CLI to other people must enforce its own network and filesystem access rules. Treat all extracted text and links as untrusted page data.
- Accepts UTF-8 HTML, HTTP hostnames and IPv4, with an optional port. The HTTP response must be HTML or XHTML. The transport checks a 20-second budget between steps and uses separate OS timeouts for blocking calls. The budget is not a hard deadline.
- The reader accepts up to 4 MiB of HTML, 100,000 tags and 128 levels of nesting. Network reads enforce the byte limit after decompression. The local text helper loads a file before testing its size. The scanner handles common HTML entities and numeric character references. It does not implement a complete browser DOM, CSS cascade or arbitrary malformed markup recovery.

## Tests

Build the CLI, Reader, research companion and browser first. The extraction and MCP tests run offline by default. The HTTP test starts a local server on a temporary loopback port and launches the companion. It checks the number of requests, redirect handling, cookies, Vietnamese text, relative links, a 404 response, a non-HTML response and a redirect loop.

For the optional live playback test, run `target/reader_mcp_test.exe target/v2-selfhost/kon-browser-mcp.exe --youtube` after the builds below. It contacts YouTube and checks for changing picture pixels, ordered timestamps and exactly 24,800 mono samples for a 1,550 ms clip.

```text
target/v2-selfhost/kon.exe build v2/tools/reader/reader_test.kon --kon-opt -o target/reader_test.exe
target/reader_test.exe
target/v2-selfhost/kon.exe build v2/tools/reader/http_test.kon --kon-opt -o target/reader_http_test.exe
target/reader_http_test.exe target/v2-selfhost/kon-browser-mcp.exe
target/reader_http_test.exe target/v2-selfhost/kon-browser-mcp.exe --browser
target/reader_http_test.exe target/v2-selfhost/kon-browser-mcp.exe --reuse
target/v2-selfhost/kon.exe build v2/tools/reader/mcp_test.kon --kon-opt -o target/reader_mcp_test.exe
target/reader_mcp_test.exe target/v2-selfhost/kon-browser-mcp.exe
target/v2-selfhost/kon.exe build v2/tools/reader/budget_test.kon --kon-opt -o target/reader_budget_test.exe
target/reader_budget_test.exe
target/v2-selfhost/kon.exe build v2/tools/reader/research_test.kon --kon-opt -o target/research_test.exe
target/research_test.exe
target/v2-selfhost/kon.exe build v2/tools/reader/research_http_test.kon --kon-opt -o target/research_http_test.exe
target/research_http_test.exe target/v2-selfhost/kon-browser-mcp.exe --browser
```
