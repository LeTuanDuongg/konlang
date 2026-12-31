# Text on standard input (X4.13)

Run from the repository root with a Windows compiler whose adjacent standard
library and Kon runtime archive include this change.

```powershell
$examples = 'v2/compiler/tests/fixtures/shell-input'
kon build "$examples/reader.kon" --kon-opt -o target/shell-input-reader.exe
kon build "$examples/script.kon" --shell --kon-opt -o target/shell-input-script.exe
target/shell-input-script.exe
kon check "$examples/direct.kon" --shell
```

The script must exit 0. The reader writes more than a pipe buffer before
reading 8,192 lines of UTF-8. The script also checks immediate EOF, exit 7
without consuming input, and ordinary output capture after that failure.
The last command must fail with K2-SHELL-003 for direct access to the
process launcher.
