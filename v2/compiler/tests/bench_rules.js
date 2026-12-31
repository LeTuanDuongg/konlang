'use strict';
// Speed measurements by the rules of spec 20 item 6 (docs/v3/roadmap/QUEUED_SPECS.md): every result names the harness,
// the machine, its load during the runs and the sample count, and a difference within the noise is "inconclusive".
//
// On Windows each run goes through one PowerShell host that this module starts once. The host pins itself, and with it
// every program it starts, to the fastest cores (EfficiencyClass from GetSystemCpuSetInformation; KON_BENCH_CPUS=0,9
// names them instead), starts the program at high priority and reports its wall and CPU time. Before and after each run
// the per-CPU times of the machine are read (os.cpus()): what the pinned cores spent beyond the program's own CPU time
// is other work. A run during which other work kept more than KON_BENCH_MAX_LOAD pinned cores busy (default 1; a browser
// and Defender alone keep 0.5 to 0.8 of the four P-cores of the Ultra 5 225H busy), or
// more than KON_BENCH_MAX_MACHINE cores of the whole machine (default 4), is thrown away and made again once the cores
// are quiet; if quiet does not come within KON_BENCH_WAIT seconds (default 900) the measurement is refused.
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const maxLoad = Number(process.env.KON_BENCH_MAX_LOAD ?? 1);
const maxMachine = Number(process.env.KON_BENCH_MAX_MACHINE ?? 4);
const waitLimit = Number(process.env.KON_BENCH_WAIT ?? 900) * 1000;


function quote(arg) {
    if (arg !== '' && !/[\s"]/.test(arg)) return arg;
    return '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}

function cpuTimes() {
    return os.cpus().map(c => ({ busy: c.times.user + c.times.sys + c.times.irq + c.times.nice,
        total: c.times.user + c.times.sys + c.times.irq + c.times.nice + c.times.idle }));
}

// Busy cores between two readings, over the given CPUs and over the machine, in units of one core.
function busyBetween(a, b, cpus) {
    const cores = list => list.reduce((sum, i) => {
        const total = b[i].total - a[i].total;
        return sum + (total > 0 ? (b[i].busy - a[i].busy) / total : 0);
    }, 0);
    return { pinned: cores(cpus), machine: cores(a.map((_, i) => i)) };
}

class Bench {
    constructor() {
        this.lines = [];
        this.waiters = [];
        this.discarded = 0;
        this.loads = [];
        this.child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'bench_host.ps1')],
            { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
        let rest = '';
        this.child.stdout.setEncoding('utf8');
        this.child.stdout.on('data', text => {
            rest += text;
            let at;
            while ((at = rest.indexOf('\n')) >= 0) {
                const line = rest.slice(0, at).replace(/\r$/, '');
                rest = rest.slice(at + 1);
                if (!/^[HRES]\t/.test(line)) continue;
                const waiter = this.waiters.shift();
                if (waiter) waiter(line); else this.lines.push(line);
            }
        });
    }
    next() {
        return this.lines.length ? Promise.resolve(this.lines.shift()) : new Promise(resolve => this.waiters.push(resolve));
    }
    async start() {
        const [, pick, classes] = (await this.next()).split('\t');
        this.cpus = pick.split(',').map(Number);
        this.classes = classes;
        return this;
    }
    async quiet(cpus = this.cpus) {
        const started = Date.now();
        for (;;) {
            const a = cpuTimes();
            await new Promise(resolve => setTimeout(resolve, 500));
            const load = busyBetween(a, cpuTimes(), cpus);
            if (load.pinned <= maxLoad && load.machine <= maxMachine) return;
            if (Date.now() - started > waitLimit) {
                throw new Error(`REFUSED: the machine stayed busy for ${waitLimit / 1000} s (pinned cores ` +
                    `${load.pinned.toFixed(2)} busy, limit ${maxLoad}; machine ${load.machine.toFixed(2)}, limit ${maxMachine})`);
            }
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }
    // One clean run: { wall, cpu, stdout, stderr, load }.
    async run(exe, args = [], { cwd = process.cwd(), timeout = 120000 } = {}) {
        for (;;) {
            await this.quiet();
            const job = Buffer.from(JSON.stringify({ exe: path.resolve(exe), args: args.map(quote).join(' '), cwd, timeout })).toString('base64');
            const a = cpuTimes();
            this.child.stdin.write(job + '\n');
            const line = await this.next();
            const b = cpuTimes();
            if (line.startsWith('E\t')) throw new Error(Buffer.from(line.split('\t')[1], 'base64').toString('utf8'));
            const [, code, wall, cpu, out, err] = line.split('\t');
            const result = { code: Number(code), wall: Number(wall), cpu: Number(cpu),
                stdout: Buffer.from(out, 'base64').toString('utf8'), stderr: Buffer.from(err, 'base64').toString('utf8') };
            if (result.code !== 0) throw new Error(`${exe} exit ${code}\n${result.stdout}\n${result.stderr}`);
            const busy = busyBetween(a, b, this.cpus);
            const mine = result.cpu / result.wall;
            result.load = { pinned: Math.max(0, busy.pinned - mine), machine: Math.max(0, busy.machine - mine) };
            if (result.load.pinned <= maxLoad && result.load.machine <= maxMachine) {
                this.loads.push(result.load);
                return result;
            }
            this.discarded++;
        }
    }
    // Short programs in turns on one fast core: per program, the processor cycles of each of the rounds. The load is read
    // over all the rounds together, since one short run is shorter than what the machine's clocks can tell. The machine must
    // be quiet before the rounds and after them. Between them each start of a program costs Windows and Defender some 18 ms
    // on that core (an empty program keeps it 0.55 busy that way), so while they run 0.75 of it may go to others.
    async series(exes, args, { cwd = process.cwd(), rounds = 15, timeout = 120000, cpu = this.cpus.at(-1) } = {}) {
        for (;;) {
            await this.quiet([cpu]);
            const job = Buffer.from(JSON.stringify({ series: exes.map(e => path.resolve(e)), args: args.map(quote).join(' '), cwd, rounds, cpu, timeout })).toString('base64');
            const a = cpuTimes(), from = performance.now();
            this.child.stdin.write(job + '\n');
            const line = await this.next();
            const b = cpuTimes(), wall = performance.now() - from;
            if (line.startsWith('E\t')) throw new Error(Buffer.from(line.split('\t')[1], 'base64').toString('utf8'));
            const [, spent, text] = line.split('\t');
            const busy = busyBetween(a, b, [cpu]), mine = Number(spent) / wall;
            const load = { pinned: Math.max(0, busy.pinned - mine), machine: Math.max(0, busy.machine - mine) };
            await new Promise(resolve => setTimeout(resolve, 400));
            const after = busyBetween(b, cpuTimes(), [cpu]);
            if (load.pinned <= 0.75 && load.machine <= 4 && after.pinned <= maxLoad && after.machine <= maxMachine) {
                this.loads.push(load);
                const list = text.split(';').map(r => r.split(',').map(Number));
                return exes.map((_, k) => list.map(r => r[k]));
            }
            this.discarded++;
        }
    }
    close() {
        this.child.stdin.end('quit\n');
    }
    machine() {
        const average = key => this.loads.reduce((s, l) => s + l[key], 0) / Math.max(1, this.loads.length);
        const most = key => Math.max(0, ...this.loads.map(l => l[key]));
        return { cpu: os.cpus()[0].model, logical: os.cpus().length, pinned: this.cpus, classes: this.classes,
            limits: { pinned: maxLoad, machine: maxMachine }, kept: this.loads.length, discarded: this.discarded,
            other_load: { pinned_mean: +average('pinned').toFixed(3), pinned_max: +most('pinned').toFixed(3),
                machine_mean: +average('machine').toFixed(3), machine_max: +most('machine').toFixed(3) } };
    }
}

const median = list => {
    const s = [...list].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

// Speed of `mode` against `base` from rounds that ran both one after the other: per round base/mode (above 1 = mode is
// faster). The median of those ratios, their range, and a 95% bootstrap interval of the median (seeded, so reruns of
// the same samples give the same text). Inconclusive when the interval holds 1 (or comes within `margin` of it).
function compare(baseSamples, modeSamples, margin = 0) {
    const ratios = baseSamples.map((b, i) => b / modeSamples[i]);
    let seed = 0x2545f491;
    const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
    const medians = [];
    for (let k = 0; k < 2000; k++) medians.push(median(ratios.map(() => ratios[Math.floor(random() * ratios.length)])));
    medians.sort((a, b) => a - b);
    const low = medians[Math.floor(0.025 * medians.length)];
    const high = medians[Math.floor(0.975 * medians.length)];
    const verdict = low > 1 + margin ? 'faster' : high < 1 - margin ? 'slower' : 'inconclusive';
    return { percent: +(100 * median(ratios)).toFixed(1), range: [+(100 * Math.min(...ratios)).toFixed(1), +(100 * Math.max(...ratios)).toFixed(1)],
        interval95: [+(100 * low).toFixed(1), +(100 * high).toFixed(1)], rounds: ratios.length, verdict };
}

module.exports = { Bench, compare, median };
