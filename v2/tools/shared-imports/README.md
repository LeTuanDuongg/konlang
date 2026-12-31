# Shared imports

Find the source files two Kon programs have in common before splitting work.
From the repository root on Windows, run

```powershell
target/v2-selfhost/kon.exe build v2/tools/shared-imports/main.kon --kon-opt -o target/shared-imports.exe
target/shared-imports.exe v2/tools/common/imports.kon v2/tools/common/files.kon
```

This example lists `sys.kon`, `bytes.kon`, `files.kon` and `process.kon`.
Both entry files count. The tool follows direct and transitive source imports
in the first program's traversal order. It prints one absolute path per line,
ignoring ASCII case when comparing Windows paths.

Pass a third argument such as `v2/lib` to resolve standard library imports.
Otherwise the tool skips nonlocal `std/` imports. A packed library counts as
one file. The import reader looks at source text, so this list does not tell
you which functions survive compilation.

Exit 0 means the scan finished. Empty output means no shared paths were
found. Exit 1 indicates an unreadable file and exit 2 indicates invalid usage.
