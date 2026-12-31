'use strict';
// Reads what the compiler prints. Kept free of the editor so it can be tested by itself.
//
//     K2-OWN-001: value was moved or is not initialized at \\?\C:\a\game.kon:4:11
//     K2-RELATED: related ownership location at \\?\C:\a\game.kon:3:13
//     K2-TYPE-002: type at \\?\C:\a\game.kon:7:13
//     K2-LINK: linking failed

const LOCATED = /^(K2-[A-Z0-9-]+):\s*(.*?)\s+at\s+(?:\\\\\?\\)?(.+):(\d+):(\d+)\s*$/;
const UNLOCATED = /^(K2-[A-Z0-9-]+):\s*(.*?)\s*$/;

// Many errors say one word; these are what it means.
const WORDS = {
  syntax: 'Syntax error',
  name: 'Unknown name',
  type: 'Type mismatch',
  unsupported: 'The compiler does not support this yet',
  frontend: 'The compiler could not read this',
  match: 'This match does not cover every case',
  unsafe: 'A foreign call has to be inside unsafe',
  interface: 'This type does not do everything its interface asks',
  const: 'This constant cannot be worked out when compiling',
  alias: 'This type alias is a duplicate, or refers to itself',
  ffi: 'C cannot take this type',
};

function explain(message) {
  return WORDS[message] || message;
}

// Errors in the order printed, each with its related places.
function parseErrors(output) {
  const errors = [];
  for (const line of output.split(/\r?\n/)) {
    const located = LOCATED.exec(line);
    if (located) {
      const place = { file: located[3], line: Number(located[4]), column: Number(located[5]) };
      if (located[1] === 'K2-RELATED') {
        if (errors.length) errors[errors.length - 1].related.push(place);
        continue;
      }
      errors.push({ code: located[1], message: explain(located[2]), ...place, related: [] });
      continue;
    }
    const plain = UNLOCATED.exec(line);
    if (plain) errors.push({ code: plain[1], message: plain[2], file: null, line: 0, column: 0, related: [] });
  }
  return errors;
}

// A build error that only repeats a problem already located says nothing new.
function withoutRepeats(errors) {
  const located = errors.some(error => error.file !== null);
  return located ? errors.filter(error => error.file !== null) : errors;
}

// The compiler to use: the setting, then where the one-file kon.exe is kept, then PATH.
function chooseCompiler(setting, localAppData, exists) {
  if (setting && exists(setting)) return setting;
  if (localAppData) {
    const kept = localAppData.replace(/[\\/]+$/, '') + '\\Kon\\kon.exe';
    if (exists(kept)) return kept;
  }
  return 'kon';
}

module.exports = { parseErrors, withoutRepeats, chooseCompiler };
