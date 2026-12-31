// The host side of a Kon program built with `kon build --target wasm32 --web`: what it imports (std/web.kon,
// std/play.kon, print and mathematics), and in a page the canvas, input, sound and frame loop. No dependencies.
// `new KonHost()` also runs in Node without a canvas: drawing is then kept in `host.calls` and `host.frame`.

const TICK = 1 / 60;
const utf8 = new TextDecoder('utf-8');

const scratch = new DataView(new ArrayBuffer(8));
/** The first `digits` figures of a number and its power of ten. Exact: a number halfway between two goes to the even
    one, as C does, where toExponential goes up. */
function figuresOf(value, digits) {
    scratch.setFloat64(0, Math.abs(value));
    const bits = scratch.getBigUint64(0), field = Number(bits >> 52n), fraction = bits & 0xfffffffffffffn;
    const mantissa = field ? fraction | 0x10000000000000n : fraction, power = (field || 1) - 1075;
    let exponent = Number(Math.abs(value).toExponential(100).split('e')[1]);
    const shift = digits - 1 - exponent;
    const above = mantissa * 10n ** BigInt(Math.max(shift, 0)) << BigInt(Math.max(power, 0));
    const below = 10n ** BigInt(Math.max(-shift, 0)) << BigInt(Math.max(-power, 0));
    let whole = above / below;
    const rest = (above % below) * 2n;
    if (rest > below || (rest === below && whole & 1n)) whole++;
    let text = String(whole);
    if (text.length > digits) { text = text.slice(0, digits); exponent++; }
    return [text, exponent];
}

/** The text of `print`: the fewest figures that read back as the same number, an f64 for `digits` 17 and an f32 for 9. From 10^digits
    on and below 0.0001 with a power of ten, as C's %g writes it. */
export function floatText(value, digits) {
    if (!Number.isFinite(value)) return value !== value ? 'nan' : value < 0 ? '-inf' : 'inf';
    if (value === 0) return Object.is(value, -0) ? '-0' : '0';
    const back = digits === 9 ? Math.fround : x => x;
    const same = (figures, exponent) => back(Number(`${figures}e${exponent - figures.length + 1}`)) === Math.abs(value);
    let [figures, exponent] = figuresOf(value, digits);
    // A number of 15 figures (6 for an f32) that is right is the only one, but the smallest of all have fewer that count.
    const small = Math.abs(value) < (digits === 9 ? 1.1754943508222875e-38 : 2.2250738585072014e-308);
    for (let count = small ? 1 : digits === 9 ? 6 : 15; count < digits; count++) {
        const [fewer, power] = figuresOf(value, count);
        // Above a power of two the next one up may do where the nearest does not.
        const above = fewer.slice(0, -1) + Math.min(9, Number(fewer.at(-1)) + 1);
        if (!same(fewer, power) && !same(above, power)) continue;
        [figures, exponent] = [same(fewer, power) ? fewer : above, power];
        break;
    }
    figures = figures.replace(/0+$/, '').padEnd(exponent >= 0 && exponent < digits ? exponent + 1 : 1, '0');
    const sign = value < 0 ? '-' : '';
    if (exponent < -4 || exponent >= digits) {
        return `${sign}${figures[0]}${figures.length > 1 ? '.' : ''}${figures.slice(1)}e${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
    }
    const body = exponent < 0 ? `0.${'0'.repeat(-exponent - 1)}${figures}`
        : exponent + 1 >= figures.length ? figures : `${figures.slice(0, exponent + 1)}.${figures.slice(exponent + 1)}`;
    return sign + body;
}

const css = color => `rgba(${color >>> 24},${(color >>> 16) & 255},${(color >>> 8) & 255},${(color & 255) / 255})`;

export class KonHost {
    /** options: canvas and glCanvas (elements), gl (a WebGL2 context to use instead), print (a function). */
    constructor(options = {}) {
        this.canvas = options.canvas || null;
        this.glCanvas = options.glCanvas || null;
        this.context = this.canvas ? this.canvas.getContext('2d') : null;
        this.gl = options.gl || null;
        this.write = options.print || (text => console.log(text));
        this.memory = null;
        this.size = [960, 540];
        this.calls = [];          // without a canvas: what was drawn since the last frame
        this.frame = null;        // the last whole picture a game presented: { width, height, pixels }
        this.keys = new Uint8Array(256);
        this.typing = [];         // menu keys (std/play.kon's UI_ bits) and typed characters (their bytes), as they came
        this.menuKeys = 0;        // this step's menu key
        this.typed = [];          // and the text typed after it
        this.widgets = null;      // what std/play_ui.kon's publish told last, as bytes
        this.mouse = { x: -1, y: -1, buttons: 0, tapped: 0, dx: 0, dy: 0, wheel: 0, lines: 0 };
        this.input = null;        // a fixed input for the next steps, in place of keys and mouse
        this.tick = 0;
        this.drawing = 0;
        this.events = [];
        this.event = [];
        this.rows = [];
        this.numbers = new Float64Array(16);
        this.state = 0n;
        this.audio = null;
        this.sounds = 0;
        this.started = globalThis.performance.now();
        this.programs = [null];
        this.buffers = [null];
        this.textures = [null];
    }

    bytes(at, length) { return new Uint8Array(this.memory.buffer, at >>> 0, length); }
    text(at, length) { return utf8.decode(this.bytes(at, Number(length)).slice()); }
    floats(at, count) { return new Float32Array(this.memory.buffer, at >>> 0, Number(count)); }

    /** Every function a program may import. An import that is not here does not link (runtime/web/imports.txt). */
    imports() {
        const host = this;
        const draw = (name, act) => (...given) => {
            if (host.context) act(host.context, ...given); else host.calls.push([name, ...given]);
        };
        const env = {
            kon_web_print: (at, length) => host.write(host.text(at, length)),
            kon_web_float_text: (value, digits, out) => {
                const text = floatText(value, digits);
                const bytes = host.bytes(out, text.length);
                for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
                return text.length;
            },

            // ---- std/web.kon: 2D ----
            kon_web_canvas: (width, height) => {
                host.size = [Math.min(Math.max(width, 1), 8192), Math.min(Math.max(height, 1), 8192)];
                for (const canvas of [host.canvas, host.glCanvas]) if (canvas) [canvas.width, canvas.height] = host.size;
                if (host.gl) host.gl.viewport(0, 0, ...host.size);
            },
            kon_web_width: () => host.size[0],
            kon_web_height: () => host.size[1],
            kon_web_clear: draw('clear', (c, color) => {
                c.clearRect(0, 0, ...host.size);
                if (color & 255) { c.fillStyle = css(color >>> 0); c.fillRect(0, 0, ...host.size); }
            }),
            kon_web_rect: draw('rect', (c, x, y, width, height, color) => { c.fillStyle = css(color >>> 0); c.fillRect(x, y, width, height); }),
            kon_web_circle: draw('circle', (c, x, y, radius, color) => {
                c.fillStyle = css(color >>> 0); c.beginPath(); c.arc(x, y, Math.max(radius, 0), 0, 2 * Math.PI); c.fill();
            }),
            kon_web_line: draw('line', (c, x0, y0, x1, y1, width, color) => {
                c.strokeStyle = css(color >>> 0); c.lineWidth = width; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
            }),
            kon_web_text: (at, length, x, y, size, color) => {
                const text = host.text(at, length);
                if (!host.context) { host.calls.push(['text', text, x, y, size, color]); return; }
                const c = host.context;
                c.fillStyle = css(color >>> 0); c.textBaseline = 'top'; c.font = `${size}px system-ui, sans-serif`;
                c.fillText(text, x, y);
            },
            kon_web_text_width: (at, length, size) => {
                const text = host.text(at, length);
                // Without a canvas there is no font: half the size for each character.
                if (!host.context) return [...text].length * size * 0.5;
                host.context.font = `${size}px system-ui, sans-serif`;
                return host.context.measureText(text).width;
            },
            kon_web_image: (at, length, width, height, x, y, scale) => host.picture(at, length, width, height, x, y, scale),

            // ---- Input and time ----
            kon_web_key: code => code >= 0 && code < 256 ? host.keys[code] : 0,
            kon_web_mouse_x: () => host.mouse.x,
            kon_web_mouse_y: () => host.mouse.y,
            kon_web_mouse_buttons: () => host.mouse.buttons | host.mouse.tapped,
            kon_web_wheel: () => { const turned = host.mouse.wheel; host.mouse.wheel = 0; return turned; },
            kon_web_millis: () => globalThis.performance.now() - host.started,

            // ---- Sound ----
            kon_web_tone: (hertz, seconds, volume, shape) => {
                host.sounds++;
                const audio = host.audio;
                if (!audio || audio.state !== 'running' || !(hertz > 0) || !(seconds > 0)) return;
                const source = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime, length = Math.min(seconds, 60);
                source.type = ['sine', 'square', 'sawtooth', 'triangle'][shape] || 'sine';
                source.frequency.value = Math.min(hertz, 20000);
                // Short ramps, so a tone starts and ends without a click.
                gain.gain.setValueAtTime(0, now);
                gain.gain.linearRampToValueAtTime(Math.min(Math.max(volume, 0), 1), now + Math.min(0.005, length / 4));
                gain.gain.linearRampToValueAtTime(0, now + length);
                source.connect(gain).connect(audio.destination);
                source.start(now);
                source.stop(now + length);
            },
            kon_web_samples: (at, count, rate, channels, volume) => {
                host.sounds++;
                const audio = host.audio, wide = channels === 2 ? 2 : 1, frames = Math.floor(Number(count) / wide);
                if (!audio || audio.state !== 'running' || !frames || rate < 3000 || rate > 768000) return;
                const samples = host.floats(at, count), buffer = audio.createBuffer(wide, frames, rate);
                for (let c = 0; c < wide; c++) {
                    const out = buffer.getChannelData(c);
                    for (let i = 0; i < frames; i++) out[i] = samples[i * wide + c];
                }
                const source = audio.createBufferSource(), gain = audio.createGain();
                source.buffer = buffer;
                gain.gain.value = Math.min(Math.max(volume, 0), 1);
                source.connect(gain).connect(audio.destination);
                source.start();
            },

            // ---- std/play.kon, as play.c gives it to a native game ----
            kon_gp_hosted: () => 1,
            kon_gp_input_tick: () => BigInt(host.tick),
            kon_gp_input_buttons: () => BigInt(host.current().buttons),
            kon_gp_input_move_x: () => host.current().moveX,
            kon_gp_input_move_y: () => host.current().moveY,
            kon_gp_input_look_dx: () => host.current().lookDx,
            kon_gp_input_look_dy: () => host.current().lookDy,
            kon_gp_input_mouse: () => host.current().mouse,
            kon_gp_input_draw: () => host.drawing,
            kon_gp_pointer_x: () => Math.floor(host.mouse.x),
            kon_gp_pointer_y: () => Math.floor(host.mouse.y),
            kon_gp_wheel: () => -Math.trunc(host.mouse.lines),
            kon_gp_ui_keys: () => host.menuKeys | (host.keys[16] ? 4096 : 0),
            kon_gp_typed_length: () => Math.min(host.typed.length, 64),
            kon_gp_typed_at: at => host.typed[at] ?? 0,
            kon_gp_widgets: (at, length) => { host.widgets = host.bytes(at, Number(length)).slice(); return 0; },
            kon_gp_present: (at, length, width, height) => {
                if (width <= 0 || height <= 0 || BigInt(length) !== BigInt(width) * BigInt(height) * 4n) return 1;
                if (host.size[0] !== width || host.size[1] !== height) env.kon_web_canvas(width, height);
                // A small software picture stays sharp, as in `kon play`'s window.
                if (host.canvas) host.canvas.style.imageRendering = 'pixelated';
                host.picture(at, length, width, height, 0, 0, 1);
                return 0;
            },
            kon_gp_event_reset: () => { host.event = []; },
            kon_gp_event_byte: value => { if (host.event.length < 119) host.event.push(value & 255); },
            kon_gp_event_push: () => {
                host.events.push(utf8.decode(new Uint8Array(host.event)));
                if (host.events.length > 64) host.events.shift();
            },
            kon_gp_inspect: (at, count) => {
                const kept = Math.min(Number(count), 256), view = new DataView(host.memory.buffer, at >>> 0, kept * 32);
                host.rows = Array.from({ length: kept }, (_, i) => ({
                    entityId: view.getUint32(i * 32, true), generation: view.getUint32(i * 32 + 4, true), kind: view.getUint32(i * 32 + 8, true),
                    hp: view.getInt32(i * 32 + 12, true), x: view.getFloat32(i * 32 + 16, true), y: view.getFloat32(i * 32 + 20, true),
                    z: view.getFloat32(i * 32 + 24, true), tag: view.getUint32(i * 32 + 28, true),
                }));
                return kept;
            },
            kon_gp_set_state: hash => { host.state = BigInt.asUintN(64, hash); },
            kon_gp_set_number: (which, value) => { if (which >= 0 && which < 16) host.numbers[which] = value; },
        };
        // The C library's names for what LLVM does not do itself. A browser's results may differ from Windows' in the
        // last bits; + - * / and sqrt do not.
        for (const name of ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'exp', 'log', 'log2', 'log10', 'pow', 'cbrt', 'hypot']) {
            env[name] = Math[name];
            env[`${name}f`] = Math[name];
        }
        env.exp2 = env.exp2f = x => 2 ** x;
        env.fmod = env.fmodf = (a, b) => a % b;
        Object.assign(env, host.glImports());
        return { env };
    }

    /** Draws RGBA pixels of the program's memory, and keeps the last whole picture. */
    picture(at, length, width, height, x, y, scale) {
        const pixels = new Uint8ClampedArray(this.memory.buffer, at >>> 0, Number(length)).slice();
        this.frame = { width, height, pixels };
        if (!this.context) { this.calls.push(['image', width, height, x, y, scale]); return; }
        const image = new ImageData(pixels, width, height);
        if (scale === 1 && Number.isInteger(x) && Number.isInteger(y) && x === 0 && y === 0 && width === this.size[0]) {
            this.context.putImageData(image, 0, 0);
            return;
        }
        // putImageData neither scales nor mixes, so a second canvas carries the picture.
        this.scratch ||= document.createElement('canvas');
        [this.scratch.width, this.scratch.height] = [width, height];
        this.scratch.getContext('2d').putImageData(image, 0, 0);
        this.context.imageSmoothingEnabled = false;
        this.context.drawImage(this.scratch, x, y, width * scale, height * scale);
    }

    /** The WebGL2 context, made at first use. */
    need() {
        if (!this.gl && this.glCanvas) {
            this.gl = this.glCanvas.getContext('webgl2', { antialias: true });
            if (!this.gl) this.write('kon: this browser has no WebGL2');
            else this.gl.viewport(0, 0, ...this.size);
        }
        return this.gl;
    }

    glImports() {
        const host = this;
        const keep = (list, value) => { list.push(value); return list.length - 1; };
        const using = (program, act) => {
            const gl = host.need(), held = host.programs[program];
            if (gl && held) { gl.useProgram(held.program); act(gl, held); }
        };
        const uniformAt = (gl, held, name) => {
            if (!held.uniforms.has(name)) held.uniforms.set(name, gl.getUniformLocation(held.program, name));
            return held.uniforms.get(name);
        };
        const makeBuffer = (target, data) => {
            const gl = host.need();
            if (!gl) return 0;
            const buffer = gl.createBuffer();
            gl.bindBuffer(target(gl), buffer);
            gl.bufferData(target(gl), data, gl.STATIC_DRAW);
            return keep(host.buffers, buffer);
        };
        return {
            kon_web_gl_program: (vertexAt, vertexLength, fragmentAt, fragmentLength) => {
                const gl = host.need();
                if (!gl) return 0;
                const program = gl.createProgram();
                for (const [type, source] of [[gl.VERTEX_SHADER, host.text(vertexAt, vertexLength)], [gl.FRAGMENT_SHADER, host.text(fragmentAt, fragmentLength)]]) {
                    const shader = gl.createShader(type);
                    gl.shaderSource(shader, source.trimStart());
                    gl.compileShader(shader);
                    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                        host.write(`kon: shader: ${gl.getShaderInfoLog(shader)}`);
                        return 0;
                    }
                    gl.attachShader(program, shader);
                }
                gl.linkProgram(program);
                if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { host.write(`kon: shader: ${gl.getProgramInfoLog(program)}`); return 0; }
                return keep(host.programs, { program, array: gl.createVertexArray(), uniforms: new Map() });
            },
            kon_web_gl_buffer: (at, count) => makeBuffer(gl => gl.ARRAY_BUFFER, host.floats(at, count)),
            kon_web_gl_update: (buffer, at, count) => {
                const gl = host.need();
                if (!gl || !host.buffers[buffer]) return;
                gl.bindBuffer(gl.ARRAY_BUFFER, host.buffers[buffer]);
                gl.bufferData(gl.ARRAY_BUFFER, host.floats(at, count), gl.DYNAMIC_DRAW);
            },
            kon_web_gl_indices: (at, count) => {
                // Bound to no vertex array, so it changes none that is in use.
                if (host.need()) host.gl.bindVertexArray(null);
                return makeBuffer(gl => gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(host.memory.buffer, at >>> 0, Number(count)));
            },
            kon_web_gl_attribute: (program, at, length, buffer, size, stride, offset) => using(program, (gl, held) => {
                const place = gl.getAttribLocation(held.program, host.text(at, length));
                if (place < 0 || !host.buffers[buffer]) return;
                gl.bindVertexArray(held.array);
                gl.bindBuffer(gl.ARRAY_BUFFER, host.buffers[buffer]);
                gl.enableVertexAttribArray(place);
                gl.vertexAttribPointer(place, size, gl.FLOAT, false, stride * 4, offset * 4);
            }),
            kon_web_gl_uniform: (program, at, length, valuesAt, count) => using(program, (gl, held) => {
                const place = uniformAt(gl, held, host.text(at, length)), values = host.floats(valuesAt, count).slice();
                if (!place) return;
                if (values.length === 16) gl.uniformMatrix4fv(place, false, values);
                else if (values.length === 9) gl.uniformMatrix3fv(place, false, values);
                else if (values.length >= 1 && values.length <= 4) gl[`uniform${values.length}fv`](place, values);
            }),
            kon_web_gl_texture: (at, length, width, height, smooth) => {
                const gl = host.need();
                if (!gl) return 0;
                const texture = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, host.bytes(at, Number(length)));
                for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, smooth ? gl.LINEAR : gl.NEAREST);
                for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE);
                return keep(host.textures, texture);
            },
            kon_web_gl_bind_texture: (program, at, length, texture, unit) => using(program, (gl, held) => {
                if (!host.textures[texture] || unit < 0 || unit > 15) return;
                gl.activeTexture(gl.TEXTURE0 + unit);
                gl.bindTexture(gl.TEXTURE_2D, host.textures[texture]);
                gl.uniform1i(uniformAt(gl, held, host.text(at, length)), unit);
            }),
            kon_web_gl_clear: (red, green, blue) => {
                const gl = host.need();
                if (!gl) return;
                gl.clearColor(red, green, blue, 1);
                gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            },
            kon_web_gl_state: (depth, blend, cull) => {
                const gl = host.need();
                if (!gl) return;
                for (const [on, what] of [[depth, gl.DEPTH_TEST], [blend, gl.BLEND], [cull, gl.CULL_FACE]]) if (on) gl.enable(what); else gl.disable(what);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            },
            kon_web_gl_draw: (program, mode, first, count) => using(program, (gl, held) => { gl.bindVertexArray(held.array); gl.drawArrays(mode, first, count); }),
            kon_web_gl_draw_indexed: (program, indices, count) => using(program, (gl, held) => {
                if (!host.buffers[indices]) return;
                gl.bindVertexArray(held.array);
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, host.buffers[indices]);
                gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
            }),
        };
    }

    /** One step's input, from the keys as `kon play` reads them. */
    current() {
        if (this.input) return { buttons: 0, moveX: 0, moveY: 0, lookDx: 0, lookDy: 0, mouse: 0, ...this.input };
        const held = (...codes) => codes.some(code => this.keys[code]), { dx, dy } = this.mouse, mouse = this.mouse.buttons | this.mouse.tapped;
        return {
            buttons: (held(32) ? 1 : 0) | (held(74) || mouse & 1 ? 2 : 0) | (held(75) || mouse & 2 ? 4 : 0) | (held(69) ? 8 : 0) | (held(16) ? 16 : 0) | (held(9) ? 32 : 0),
            moveX: (held(68, 39) ? 1 : 0) - (held(65, 37) ? 1 : 0), moveY: (held(87, 38) ? 1 : 0) - (held(83, 40) ? 1 : 0),
            lookDx: dx / 100, lookDy: dy / 100, mouse,
        };
    }

    /** Connects a program. Its module may be a WebAssembly.Module or its bytes. */
    async load(module) {
        const compiled = module instanceof WebAssembly.Module ? module : await WebAssembly.compile(module);
        this.instance = await WebAssembly.instantiate(compiled, this.imports());
        this.exports = this.instance.exports;
        this.memory = this.exports.memory;
        this.game = 0;
        return this;
    }

    /** Runs `main`, or makes the state of a program with init and step. Gives main's result, or null. */
    start() {
        if (!this.exports.kon_web_start) return this.exports.main(0, 0);
        this.game = this.exports.kon_web_start();
        return null;
    }

    /** One fixed step. `last` says that a picture follows, so the program should draw. */
    step(last = true) {
        this.drawing = last ? 1 : 0;
        // At most one key in a step, then the text after it: input methods erase and write again in one burst.
        for (let first = true; this.typing.length && (first || typeof this.typing[0] !== 'number') && this.typed.length <= 60; first = false) {
            const next = this.typing.shift();
            if (typeof next === 'number') this.menuKeys |= next;
            else this.typed.push(...next);
        }
        // The state's address may change with each call.
        this.game = this.exports.kon_web_step(this.game, TICK);
        this.tick++;
        this.mouse.dx = this.mouse.dy = this.mouse.lines = this.mouse.tapped = this.menuKeys = 0;
        this.typed = [];
    }

    render() { if (this.exports.kon_web_render) this.game = this.exports.kon_web_render(this.game); }

    /** Frees the state; afterwards `exports.kon_web_live_blocks()` is what the program leaked. */
    stop() {
        if (this.game) this.exports.kon_web_stop(this.game);
        this.game = 0;
    }
}

// ---- In a page ----

const CODES = {
    Space: 32, Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ShiftLeft: 16, ShiftRight: 16,
    ControlLeft: 17, ControlRight: 17, AltLeft: 18, AltRight: 18, Delete: 46, Insert: 45, Home: 36, End: 35, PageUp: 33, PageDown: 34, Minus: 189, Equal: 187,
    Comma: 188, Period: 190, Slash: 191, Semicolon: 186, Quote: 222, BracketLeft: 219, BracketRight: 221, Backslash: 220, Backquote: 192,
};
const keyCode = event => CODES[event.code] ?? (/^Key[A-Z]$/.test(event.code) ? event.code.charCodeAt(3)
    : /^Digit\d$/.test(event.code) ? event.code.charCodeAt(5) : /^F\d+$/.test(event.code) ? 111 + Number(event.code.slice(1)) : 0);

async function page() {
    const canvas = document.getElementById('kon-2d'), glCanvas = document.getElementById('kon-gl'), log = document.getElementById('kon-log');
    const print = text => { console.log(text); log.textContent += `${text}\n`; log.hidden = false; };
    const host = new KonHost({ canvas, glCanvas, print });
    globalThis.kon = host;
    const fail = error => {
        host.failed = error;
        print(error instanceof WebAssembly.RuntimeError ? `The program stopped: ${error.message}` : String(error));
        console.error(error);
    };
    const listen = (target, names, act, options) => { for (const name of names) target.addEventListener(name, act, options); };
    listen(window, ['keydown', 'keyup'], event => {
        const code = keyCode(event);
        if (!code) return;
        host.keys[code] = event.type === 'keydown' ? 1 : 0;
        if (event.type === 'keydown') {
            const menu = [37, 39, 38, 40, 36, 35, 8, 46, 13, 27, -1, 9].indexOf(code);
            if (menu >= 0) host.typing.push(1 << menu);
            if (code === 65 && event.ctrlKey) { host.typing.push(1024); event.preventDefault(); }
            if ([...event.key].length === 1 && !event.ctrlKey && !event.metaKey && host.typing.length < 256) host.typing.push(new TextEncoder().encode(event.key));
        }
        // Keys a game uses must not scroll the page or leave the canvas; the browser's own shortcuts stay.
        if (!event.ctrlKey && !event.metaKey && !event.altKey && [8, 9, 32, 37, 38, 39, 40].includes(code)) event.preventDefault();
    });
    listen(window, ['blur'], () => { host.keys.fill(0); host.mouse.buttons = host.mouse.tapped = 0; });
    listen(canvas, ['pointermove', 'pointerdown', 'pointerup', 'pointercancel'], event => {
        const box = canvas.getBoundingClientRect(), mouse = host.mouse;
        // The picture keeps its shape inside the canvas (object-fit: contain), with bars beside it or above it.
        const scale = Math.min(box.width / host.size[0], box.height / host.size[1]);
        mouse.x = (event.clientX - box.left - (box.width - host.size[0] * scale) / 2) / scale;
        mouse.y = (event.clientY - box.top - (box.height - host.size[1] * scale) / 2) / scale;
        mouse.dx += event.movementX || 0;
        mouse.dy += event.movementY || 0;
        // The browser's bits are the same as std/web.kon's.
        mouse.buttons = event.type === 'pointercancel' ? 0 : event.buttons & 7;
        // A click may begin and end between two steps; the next one still sees it.
        mouse.tapped |= mouse.buttons;
        if (event.type === 'pointerdown') canvas.setPointerCapture(event.pointerId);
    });
    listen(canvas, ['contextmenu'], event => event.preventDefault());
    listen(canvas, ['wheel'], event => {
        host.mouse.wheel += event.deltaMode === 0 ? event.deltaY / 40 : event.deltaY;
        host.mouse.lines += event.deltaMode === 0 ? event.deltaY / 100 : event.deltaY;
        event.preventDefault();
    }, { passive: false });
    // Browsers allow sound only after the person has done something.
    listen(window, ['pointerdown', 'keydown'], () => {
        host.audio ||= new AudioContext();
        if (host.audio.state === 'suspended') host.audio.resume();
    });
    [canvas.width, canvas.height] = [glCanvas.width, glCanvas.height] = host.size;
    try {
        const response = await fetch('app.wasm');
        if (!response.ok) throw new Error(`app.wasm: ${response.status}`);
        await host.load(await response.arrayBuffer());
        const result = host.start();
        if (!host.game) {
            print(`main gave ${result}`);
            document.body.dataset.kon = 'done';
        } else {
            let last = performance.now(), carry = 0;
            document.body.dataset.kon = 'running';
            const frame = now => {
                if (host.failed) return;
                try {
                    // As in `kon play`: fixed steps, at most a quarter second of them after a pause.
                    carry = Math.min(carry + (now - last) / 1000, 0.25);
                    last = now;
                    let drew = false;
                    while (carry >= TICK) { carry -= TICK; host.step(carry < TICK); drew = true; }
                    if (drew) host.render();
                    requestAnimationFrame(frame);
                } catch (error) { fail(error); }
            };
            requestAnimationFrame(frame);
        }
    } catch (error) { fail(error); }
    reloads(print);
}

/** Under `kon play --web` a page loads again when the program was built again. Elsewhere the first question fails and
    none follows. */
async function reloads(print) {
    let first = null, said = '';
    for (;;) {
        try {
            const response = await fetch('/__kon/build', { cache: 'no-store' });
            if (!response.ok) return;
            const build = await response.json();
            first ??= build.number;
            if (build.number !== first) { location.reload(); return; }
            if (build.error !== said) { said = build.error; if (said) print(said); }
        } catch { if (first === null) return; }
        await new Promise(resolve => setTimeout(resolve, 500));
    }
}

if (typeof document !== 'undefined' && document.getElementById('kon-2d')) page();
