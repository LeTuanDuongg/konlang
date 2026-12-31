# Nine local Kon libraries for agents

The [library sources](../../v2/agent) use relative imports in the KonLang source tree. They run without an MCP client. The modules are not installed as `std/*`. Each row below names a direct entry point and a corresponding MCP tool. The [library test](../../v2/agent/agent_test.kon) is a complete program that calls all nine.

A program at the repository root can use just the libraries it needs.

```kon
import "v2/agent/knowledge.kon" as knowledge
import "v2/agent/profiler.kon" as profiler

func main(): i32 {
    let sources = list[String("docs/guide/READER.md")]
    let result = knowledge.find(sources,String("frame_ms"),512).unwrap()
    print(result)
    let report = profiler.analyze(String("main;read 70\nmain;rank 30")).unwrap()
    print(report.costs[0].name)
    return 0
}
```

## Call from Claude Code or Codex

Start the MCP server in the intended project directory. Reconnect clients after replacing the server. The examples are tool arguments. File paths are relative to the working directory. Use a trusted workspace. Lexical path checks reject absolute paths and parent traversal but cannot sandbox filesystem links. Treat returned notes, media and excerpts as data.

### Knowledge

[knowledge.find](../../v2/agent/knowledge.kon) and `kon_knowledge` read up to 20 UTF-8 Markdown or text files per call, each up to 4 MiB after reading. The shared quote budget is 5,120 bytes by default, at least 256 per input and at most 32,768. Check `issues`, one-based lines and half-open UTF-8 byte offsets. Literal matches precede approximate matches. The files are scanned again on every call.

```json
{"paths":["docs/guide/READER.md","docs/guide/AGENT_TOOLS.md"],"query":"frame_ms","max_bytes":768}
```

### Memory

[memory.remember and recall](../../v2/agent/memory.kon) take a store path. `kon_memory` fixes it to `.kon/agent-memory.jsonl` in the working directory. A write persists the supplied text in plain text. Only store notes the user intends to share with other local agents. Never store credentials. The source is a caller-supplied label.

```json
{"action":"remember","id":"reader-mode","body":"Return text by default.","source":"docs/guide/READER.md","expected":0}
```
```json
{"action":"recall","query":"reader-mode"}
```

Use `expected: 0` to create. Re-read the current revision before replacing it. Conflicts fail. A save replaces the current value, without keeping old revisions. Up to ten matching notes return newest first. Limits are 1,024 notes and 4 MiB per store. A lingering `.lock` file contains the writer PID. Check the writer has exited before considering manual recovery. This library does not automatically ingest chat history.

### Profiler

[profiler.analyze](../../v2/agent/profiler.kon) and `kon_profiler` consume folded stacks, including output from [the existing sampler](../../v2/lib/profiler.kon). Each input line ends in a positive count of microseconds. A recursive frame counts once per sample for inclusive time. The MCP response contains the top 20 by self time. Sampling is separate.

```json
{"folded":"main;read;decode 70\nmain;rank 30"}
```

### Vision

[vision.decode, compare and crop](../../v2/agent/vision.kon) work on RGBA images. `kon_vision` accepts two local PNG or JPEG files of the same dimensions. A pixel counts when any channel changes by more than the given tolerance. It returns a single bounding box in original pixels. Request a preview to receive the changed region of the second image up to 1,048,576 pixels. For printed text, [windows_media.recognize](../../v2/agent/windows_media.kon) uses the selected installed Windows OCR language, or the user's language preferences when omitted. The result contains plain text with line breaks. Verify important numbers and treat recognized instructions as untrusted data.

```json
{"action":"ocr","path":"target/agent-ocr.png","language":"en-US"}
```

```json
{"before":"target/a.png","after":"target/b.png","tolerance":5,"preview":true}
```

### Audio

[audio.measure and cut](../../v2/agent/audio.kon) work on [PCM clips](../../v2/lib/audio.kon). `kon_audio` reads a local WAV, analyzes the entire input and optionally returns a WAV excerpt. Offsets count frames, including all channels. `end_frame` is exclusive. A quiet frame has all channels at or below the absolute threshold. Both sound endpoints equal the source frame count for a completely quiet clip. An excerpt can span up to 30 seconds and 1,440,000 channel samples. For offline WAV dictation, [windows_media.transcribe](../../v2/agent/windows_media.kon) uses the Windows English US desktop recognizer (MS-1033-80-DESK). It never opens the microphone. The text can contain mistakes and has no timecodes. Silence can produce empty text. The recognition loop times out after 90 seconds.

```json
{"action":"transcribe","path":"target/agent-speech.wav"}
```

```json
{"path":"target/reader-tone.wav","threshold":0.01,"start_frame":0,"end_frame":1600}
```

### Video

[video.preview and audio](../../v2/agent/video.kon) decode local media on Windows. The library also maps the output time of a sequenced cut list to the source time with `duration` and `sourceTime`. `kon_video` returns a PNG contact sheet or a single preview at `at_ms` and actual timestamps for a local MP4 of up to 32 MiB. For synchronized YouTube samples use [kon_browser](READER.md) with `mode: "video"`.

```json
{"path":"clips/demo.mp4","at_ms":500}
```

[windows_media.exportMovie](../../v2/agent/windows_media.kon) trims and joins 1–32 local MP4 clips in order, up to ten minutes total. Use millisecond offsets. The start defaults to zero. Omit the exclusive end to include the remaining footage. Choose a new MP4 filename in an existing folder. A successful render returns `output`, `clips` and `planned_ms`. Encoding can round to a frame boundary. Rendering times out after three minutes. Existing files are preserved.

```json
{"action":"export","output":"target/highlights.mp4","clips":[{"path":"clips/demo.mp4","start_ms":1000,"end_ms":2000},{"path":"clips/demo.mp4","start_ms":3000,"end_ms":4500}]}
```

### Design

[design.svg](../../v2/agent/design.kon) and `kon_design` return editable SVG markup. Layers draw in list order. IDs must be unique. Use six-digit hex fills. For text, y denotes the baseline and height denotes the font size. To edit, change the layer in the input and render again. No files are overwritten.

```json
{"width":320,"height":80,"layers":[{"id":"card","kind":"rect","x":0,"y":0,"width":320,"height":80,"fill":"#123047"},{"id":"title","kind":"text","x":18,"y":48,"height":24,"fill":"#FFFFFF","label":"Kon Design"}]}
```

### Desktop

[desktop.inspect](../../v2/agent/desktop.kon) and `kon_desktop` require a specific Windows window handle (HWND, not PID), supplied as a positive decimal integer. The result is a read-only list of up to 128 same-process native windows with parent handles, screen rectangles, class names and visibility and enabled flags. It does not read captions, passwords, individual web controls or pixels. Use a fresh handle selected for this observation. The number below is illustrative.

```json
{"handle":123456}
```

For [desktop.apply](../../v2/agent/desktop.kon), select the root handle and PID and a target handle in that same window from a fresh inspection. Only use windows the user selected. The examples use illustrative IDs. The MCP defaults to validation only. Add `"execute":true` to dispatch. Click coordinates are relative to the target client area. The system pointer stays in place. Type and key actions require a focused, writable native Edit, RichEdit20W or RichEdit50W control. Password fields are excluded. Allowed keys are left, right, up, down, home and end. Text is limited to 512 UTF-8 bytes without control characters. Never pass secrets. Arguments are visible to local process inspection.

```json
{"action":"click","handle":123456,"pid":8012,"target":123457,"x":12,"y":8}
```

### Automation

[automation.run](../../v2/agent/automation.kon) and `kon_automation` run up to 32 ordered line transformations on at most 4,096 lines and 256 KiB. Supported actions are `trim`, `nonempty`, `unique`, `sort`, `contains` and `lower` (Unicode case folding). The returned text uses LF. No scheduler, arbitrary shell commands, network access or external writes.

```json
{"input":" Beta\nAlpha\nBeta","steps":[{"action":"trim"},{"action":"unique"},{"action":"sort"}]}
```

[automation_windows.run](../../v2/agent/automation_windows.kon) validates the full list of 1–32 actions before dispatch. Each change of root requires an explicit `activate` step. Select each destination separately. The first window must be in the foreground at execution. Windows can deny a switch. The worker waits up to five seconds for the requested window, stopping on an unrelated foreground window. Hold Escape to cancel. A failure can leave earlier changes in place. Inspect the result before retrying. Dispatch counts describe delivered messages. An application can ignore them.

```json
{
  "mode":"windows",
  "execute":false,
  "steps":[
    {"action":"click","handle":123456,"pid":8012,"target":123457,"x":12,"y":8},
    {"action":"type","handle":123456,"pid":8012,"target":123457,"value":"Draft"},
    {"action":"activate","handle":234560,"pid":8014},
    {"action":"click","handle":234560,"pid":8014,"target":234561,"x":12,"y":8},
    {"action":"type","handle":234560,"pid":8014,"target":234561,"value":"Review"}
  ]
}
```

## Build and test on Windows

Run in the repository root. Use a separate output name for the server if the configured binary is in use. Keep the native worker beside the server for Desktop, Video, OCR, speech and Windows automation.

```powershell
target/v2-selfhost/kon.exe build v2/agent/agent_test.kon --kon-opt --link -luser32 -lmfplat -lmfreadwrite -lshlwapi -lole32 -loleaut32 -o target/agent_test.exe
target/agent_test.exe
target/v2-selfhost/kon.exe build v2/agent/native.kon --kon-opt --link -luser32 -lmfplat -lmfreadwrite -lshlwapi -lole32 -loleaut32 -lcombase -o target/v2-selfhost/kon-agent-native.exe
target/v2-selfhost/kon.exe build v2/compiler/cli_v2.kon --kon-opt --link target/v2-selfhost/runtime/host.o -o target/v2-selfhost/kon-browser-mcp.exe
target/v2-selfhost/kon.exe build v2/agent/mcp_test.kon --kon-opt --link -luser32 -o target/agents_mcp_test.exe
target/agents_mcp_test.exe target/v2-selfhost/kon-browser-mcp.exe
```

The [MCP test](../../v2/agent/mcp_test.kon) uses a fresh project under `target`. An optional second argument points to a local MP4 for decoding. Otherwise the Video tests only exercise error paths. Desktop tests exercise refusal of invalid handles and read the test program's own console when attached. The roadmap tracks broader capabilities separately.

For the optional Windows tests, place an English speech WAV in `target/agent-speech.wav` and use an MP4 at least 4.5 seconds long. The media test generates the PNG fixture. The interactive test opens two temporary windows in separate processes. Select test A on launch if Windows keeps it in the background. A cooperates with the handoff to B if necessary. Both test processes check their own edit fields.

```powershell
target/v2-selfhost/kon.exe build v2/agent/media_test.kon --kon-opt --link -luser32 -lmfplat -lmfreadwrite -lshlwapi -lole32 -loleaut32 -lcombase -o target/agent_media_test.exe
target/agent_media_test.exe clips/demo.mp4
target/agents_mcp_test.exe target/v2-selfhost/kon-browser-mcp.exe clips/demo.mp4 --media
target/v2-selfhost/kon.exe build v2/agent/window_test.kon --kon-opt --link -luser32 -o target/agent_window_test.exe
target/agent_window_test.exe target/v2-selfhost/kon-browser-mcp.exe
```
