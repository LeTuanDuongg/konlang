'use strict';
// A trap report names a source from the project's folder, and one of the library as std/NAME.kon (the program holds no
// path of the machine that built it). These find the file again, so the terminal can open it.
const path = require('path');

// `trap: KIND at FILE:LINE` and the frames under it, `  FUNCTION at FILE:LINE`.
const PLACE = /^(?:trap: .+?|\s+\S.*?) at (.+\.kon):(\d+)\s*$/;

function placeIn(line) {
  const found = PLACE.exec(line);
  if (!found) return null;
  const text = `${found[1]}:${found[2]}`;
  return { start: line.lastIndexOf(text), length: text.length, file: found[1], line: Number(found[2]) };
}

// Where the file may be, the likeliest first: the open folders, then for std/ the library of the compiler in use.
// `toolchains`: the folders a one-file kon.exe has unpacked, newest first.
function candidates(file, folders, compiler, toolchains) {
  if (path.isAbsolute(file)) return [file];
  const places = folders.map(folder => path.join(folder, file));
  if (file.startsWith('std/')) {
    if (compiler && path.isAbsolute(compiler)) {
      const beside = path.dirname(compiler);
      places.push(path.join(beside, file), path.join(beside, '..', file));
    }
    places.push(...toolchains.map(folder => path.join(folder, file)));
  }
  return places;
}

module.exports = { placeIn, candidates };
