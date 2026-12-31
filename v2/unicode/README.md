# Unicode 17.0.0 data

The files under data/ are exact upstream source bytes, including the Unicode license. manifest.json pins their URLs, byte lengths and SHA-256 values. Builds use these local files without network access or host ICU.

Run the offline data build from the repository root with a new output directory:

    node v2/unicode/generate.js new-output-directory

The build checks source integrity and produces grapheme-break, Indic-conjunct-break and Extended_Pictographic ranges, a C table header, and the upstream expected grapheme boundaries. generated/ contains 2,385 ranges, their C representation and 766 expected cases.

Generating these files does not run a grapheme implementation. `test.js` does, for std/unicode and `.graphemeCount()`.

## Normal forms and case folding

`generated/normal.json` holds the combining classes, decompositions, compositions and case folding. The files of the Unicode database that define them are not in data/, so they were taken from utf8proc 2.12.0 with

    node v2/unicode/from_utf8proc.js clang target/absorb/src/utf8proc

utf8proc knows Unicode 18.0.0. The 13,007 characters 18 added are left out, so that all of Kon speaks of 17.0.0. The script checks every normal form of every scalar with Node's ICU when that is Unicode 17.

    node v2/unicode/std_tables.js              writes v2/lib/unicode_tables.kon from the two JSON files
    node v2/unicode/test.js kon.exe            checks std/unicode in three builds

## Lines and words

`generated/breaks.json` holds what decides where lines and words may end, and `generated/break-cases.txt` the 21,282 official
cases for both. These files of the Unicode database are not in data/ either, so they were taken from libunibreak 8.0.1 with

    node v2/unicode/from_libunibreak.js target/absorb/src/libunibreak/src

It reads the files as text, and compiles and runs nothing. `std_tables.js` writes `v2/lib/breaks_tables.kon` from it, and
`test.js` runs the cases on std/breaks.

To move to another Unicode version, change the data for clusters, normal forms, lines and words together.
