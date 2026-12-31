
// ---- WebGPU: the other side of std/web.kon's gpu functions ----
// `kon build --web` adds this part to app.js only when app.wasm imports a kon_wgpu_ function, so other bundles do
// not carry it. It changes KonHost in place: load first asks the browser for a device, which comes only with a
// promise, and imports gains the functions below. The page's code above has only started (it waits for app.wasm)
// when this runs, so its load is already this one.

/** GPUBufferUsage for std/web.kon's STORAGE, UNIFORM, VERTEX and INDEX, always with COPY_SRC and COPY_DST. */
const gpuUsage = flags => (flags & 1 ? 0x80 : 0) | (flags & 2 ? 0x40 : 0) | (flags & 4 ? 0x20 : 0) | (flags & 8 ? 0x10 : 0) | 0x0c;
const MAX_TICKETS = 256;

function gpuImports(host) {
    const things = new Map(), tickets = new Map();
    let next = 1, frame = null;
    const keep = value => { things.set(next, value); return next++; };
    // Numbers are never used again, so a freed one cannot name something else.
    const get = (handle, kind) => { const thing = host.device && things.get(handle); return thing && thing.kind === kind ? thing : null; };
    const list = (Type, at, count) => new Type(host.memory.buffer, at >>> 0, Number(count)).slice();
    const write = (handle, offset, at, count) => {
        const buffer = get(handle, 'buffer'), from = offset >>> 0, size = Number(count) * 4;
        if (buffer && from % 4 === 0 && from + size <= buffer.value.size) host.device.queue.writeBuffer(buffer.value, from, host.memory.buffer, at >>> 0, size);
    };
    const readDone = (ticket, at, count) => {
        const held = tickets.get(ticket);
        if (!held) return -1;
        if (held.state === 0) return 0;
        tickets.delete(ticket);
        if (held.state < 0) return -1;
        const size = Math.min(held.data.length, Number(count) * 4);
        host.bytes(at, size).set(held.data.subarray(0, size));
        return 1;
    };
    /** The canvas' texture in a page; elsewhere one of the canvas' size, which a test can read. */
    const target = () => {
        if (host.glCanvas) {
            if (!host.gpuContext) {
                host.gpuContext = host.glCanvas.getContext('webgpu');
                if (!host.gpuContext) { host.write('kon: the canvas already has WebGL; WebGPU cannot draw on it'); return null; }
                host.gpuContext.configure({ device: host.device, format: host.format, alphaMode: 'opaque' });
            }
            return host.gpuContext.getCurrentTexture();
        }
        const [width, height] = host.size;
        if (!host.gpuTarget || host.gpuTarget.width !== width || host.gpuTarget.height !== height) {
            host.gpuTarget?.destroy();
            host.gpuTarget = host.device.createTexture({ size: [width, height], format: host.format, usage: 0x11 });
        }
        return host.gpuTarget;
    };
    const present = () => {
        if (!frame) return;
        frame.pass.end();
        host.device.queue.submit([frame.encoder.finish()]);
        frame = null;
    };
    const drawing = (pipeline, bind, vertices, act) => {
        const held = get(pipeline, 'render'), group = get(bind, 'bind'), corners = get(vertices, 'buffer');
        if (!frame || !held) return;
        frame.pass.setPipeline(held.value);
        if (group) frame.pass.setBindGroup(group.group, group.value);
        if (corners) frame.pass.setVertexBuffer(0, corners.value);
        act(frame.pass);
    };
    const functions = {
        kon_wgpu_ready: () => host.device ? 1 : 0,
        kon_wgpu_buffer: (bytes, flags) => {
            // Rounded up to 16 bytes, which a uniform block may need.
            const size = Math.max(Math.ceil((bytes >>> 0) / 16) * 16, 16);
            if (!host.device || size > host.device.limits.maxBufferSize) return 0;
            return keep({ kind: 'buffer', value: host.device.createBuffer({ size, usage: gpuUsage(flags) }) });
        },
        kon_wgpu_write: write,
        kon_wgpu_write_words: write,
        kon_wgpu_free: handle => {
            const thing = things.get(handle);
            if (thing && thing.kind === 'buffer') thing.value.destroy();
            things.delete(handle);
        },
        kon_wgpu_shader: (at, length) => host.device ? keep({ kind: 'shader', value: host.device.createShaderModule({ code: host.text(at, length) }) }) : 0,
        kon_wgpu_compute: (shader, at, length) => {
            const module = get(shader, 'shader');
            if (!module) return 0;
            return keep({ kind: 'compute', value: host.device.createComputePipeline({ layout: 'auto', compute: { module: module.value, entryPoint: host.text(at, length) } }) });
        },
        kon_wgpu_render: (shader, vertexAt, vertexLength, fragmentAt, fragmentLength, sizesAt, sizesCount, blend) => {
            const module = get(shader, 'shader'), sizes = module ? [...list(Uint32Array, sizesAt, sizesCount)] : [];
            if (!module || sizes.some(size => size < 1 || size > 4)) return 0;
            let offset = 0;
            const attributes = sizes.map((size, place) => {
                const attribute = { shaderLocation: place, offset: offset * 4, format: size === 1 ? 'float32' : `float32x${size}` };
                offset += size;
                return attribute;
            });
            const mix = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
            return keep({ kind: 'render', value: host.device.createRenderPipeline({
                layout: 'auto',
                vertex: { module: module.value, entryPoint: host.text(vertexAt, vertexLength), buffers: sizes.length ? [{ arrayStride: offset * 4, attributes }] : [] },
                fragment: { module: module.value, entryPoint: host.text(fragmentAt, fragmentLength), targets: [blend ? { format: host.format, blend: mix } : { format: host.format }] },
                primitive: { topology: 'triangle-list' },
            }) });
        },
        kon_wgpu_bind: (pipeline, group, at, count) => {
            const held = get(pipeline, 'compute') || get(pipeline, 'render');
            if (!held) return 0;
            const entries = [];
            for (const [binding, handle] of list(Int32Array, at, count).entries()) {
                const buffer = get(handle, 'buffer');
                if (!buffer) return 0;
                entries.push({ binding, resource: { buffer: buffer.value } });
            }
            return keep({ kind: 'bind', group, value: host.device.createBindGroup({ layout: held.value.getBindGroupLayout(group), entries }) });
        },
        kon_wgpu_dispatch: (pipeline, bind, x, y, z) => {
            const held = get(pipeline, 'compute'), group = get(bind, 'bind');
            if (!held) return;
            const encoder = host.device.createCommandEncoder(), pass = encoder.beginComputePass();
            pass.setPipeline(held.value);
            if (group) pass.setBindGroup(group.group, group.value);
            pass.dispatchWorkgroups(x >>> 0, y >>> 0, z >>> 0);
            pass.end();
            host.device.queue.submit([encoder.finish()]);
        },
        kon_wgpu_frame: (red, green, blue) => {
            if (!host.device) return;
            present();
            const texture = target();
            if (!texture) return;
            const encoder = host.device.createCommandEncoder();
            const pass = encoder.beginRenderPass({ colorAttachments: [{ view: texture.createView(), clearValue: { r: red, g: green, b: blue, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
            frame = { encoder, pass };
        },
        kon_wgpu_draw: (pipeline, bind, vertices, count, instances) =>
            drawing(pipeline, bind, vertices, pass => pass.draw(count >>> 0, Math.max(instances >>> 0, 1))),
        kon_wgpu_draw_indexed: (pipeline, bind, vertices, indices, count, instances) => drawing(pipeline, bind, vertices, pass => {
            const order = get(indices, 'buffer');
            if (!order) return;
            pass.setIndexBuffer(order.value, 'uint32');
            pass.drawIndexed(count >>> 0, Math.max(instances >>> 0, 1));
        }),
        kon_wgpu_present: present,
        kon_wgpu_read: (handle, offset, bytes) => {
            const buffer = get(handle, 'buffer'), from = offset >>> 0, size = Math.ceil((bytes >>> 0) / 4) * 4;
            // Tickets nobody collects would keep their bytes forever, so there is a limit.
            if (!buffer || from % 4 || !size || from + size > buffer.value.size || tickets.size >= MAX_TICKETS) return 0;
            const staging = host.device.createBuffer({ size, usage: 0x09 }); // MAP_READ | COPY_DST
            const encoder = host.device.createCommandEncoder();
            encoder.copyBufferToBuffer(buffer.value, from, staging, 0, size);
            host.device.queue.submit([encoder.finish()]);
            const held = { state: 0, data: null }, ticket = next++;
            tickets.set(ticket, held);
            staging.mapAsync(1).then(() => {
                held.data = new Uint8Array(staging.getMappedRange()).slice();
                held.state = 1;
                staging.destroy();
            }, () => { held.state = -1; staging.destroy(); });
            return ticket;
        },
        kon_wgpu_read_done: readDone,
        kon_wgpu_read_done_words: readDone,
    };
    // A browser throws for some wrong uses; the program goes on, as after the errors WebGPU only reports.
    for (const [name, act] of Object.entries(functions)) {
        functions[name] = (...given) => {
            try { return act(...given); } catch (error) { host.write(`kon: webgpu: ${error.message}`); return 0; }
        };
    }
    return functions;
}

{
    const plainImports = KonHost.prototype.imports, plainLoad = KonHost.prototype.load;
    KonHost.prototype.imports = function () {
        const all = plainImports.call(this);
        Object.assign(all.env, gpuImports(this));
        return all;
    };
    /** `gpu` is navigator.gpu, or a stand-in in a test. */
    KonHost.prototype.load = async function (module, gpu = globalThis.navigator?.gpu) {
        try {
            const adapter = gpu ? await gpu.requestAdapter() : null;
            this.device = adapter ? await adapter.requestDevice() : null;
        } catch { this.device = null; }
        if (this.device) {
            this.format = gpu.getPreferredCanvasFormat ? gpu.getPreferredCanvasFormat() : 'rgba8unorm';
            this.device.addEventListener('uncapturederror', event => this.write(`kon: webgpu: ${event.error.message}`));
        } else {
            this.write('kon: this browser gave no WebGPU device');
        }
        return plainLoad.call(this, module);
    };
}
