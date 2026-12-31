// Writes the game's short sound effects into assets/. Run once; the results are kept in the repository.
const fs = require('fs');
const path = require('path');

const rate = 22050;
const folder = path.join(__dirname, 'assets');
fs.mkdirSync(folder, { recursive: true });

function wav(name, seconds, sample) {
  const count = Math.floor(rate * seconds);
  const data = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) {
    const value = sample(i / rate, i / count);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 26000), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path.join(folder, name), Buffer.concat([head, data]));
}

const fade = share => Math.pow(1 - share, 2);
wav('jump.wav', 0.18, (t, s) => Math.sin(2 * Math.PI * (260 + 500 * s) * t) * fade(s));
wav('gem.wav', 0.25, (t, s) => (Math.sin(2 * Math.PI * (s < 0.35 ? 880 : 1320) * t)) * fade(s));
wav('fall.wav', 0.5, (t, s) => Math.sin(2 * Math.PI * (420 - 320 * s) * t) * fade(s));
wav('gate.wav', 0.6, (t, s) => Math.sin(2 * Math.PI * [523, 659, 784, 1047][Math.min(3, Math.floor(s * 4))] * t) * fade(s));
