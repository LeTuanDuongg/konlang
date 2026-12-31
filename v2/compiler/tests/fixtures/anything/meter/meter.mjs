// A running mean over a window, as a class: a session of a Node module.
export class Meter {
    constructor(window) { this.window = window; this.values = []; }
    put(value) { this.values.push(value); if (this.values.length > this.window) this.values.shift(); }
    mean() { return this.values.length ? this.values.reduce((sum, value) => sum + value, 0) / this.values.length : null; }
}
