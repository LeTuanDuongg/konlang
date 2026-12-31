'use strict';
// "KonLang: Replay Timeline": scrub the ticks of a .ktr trace written by a --trace-failure build. Each tick shown is
// one run of `kon replay TRACE --step N --inspect --json`; values that differ from the tick before are marked.
const cp = require('child_process');
const crypto = require('crypto');
const path = require('path');

// One stop as an object. Exit 0 is the recorded path and 1 a replay that left it; both print JSON.
function replay(compiler, trace, tick) {
  const args = ['replay', trace, ...(tick === null ? [] : ['--step', String(tick), '--inspect']), '--json'];
  return new Promise((resolve, reject) => {
    cp.execFile(compiler, args, { cwd: path.dirname(trace), maxBuffer: 64 << 20, timeout: 60000, windowsHide: true },
      (error, stdout, stderr) => {
        const line = String(stdout).split(/\r?\n/).filter(l => l.startsWith('{')).pop();
        if (line && (!error || error.code === 1)) {
          try { return resolve(JSON.parse(line)); } catch (bad) { return reject(new Error('kon replay: ' + bad.message)); }
        }
        reject(new Error(String(stderr).trim() || (error && error.message) || 'kon replay printed nothing'));
      });
  });
}

// The values of a state as [path, text] pairs, in order.
function flatten(value, at = '', out = []) {
  if (value !== null && typeof value === 'object') {
    const entries = Array.isArray(value) ? value.map((v, i) => [`${at}[${i}]`, v])
      : Object.keys(value).map(k => [at ? `${at}.${k}` : k, value[k]]);
    if (!entries.length) out.push([at, Array.isArray(value) ? '[]' : '{}']);
    for (const [name, v] of entries) flatten(v, name, out);
  } else {
    out.push([at, JSON.stringify(value)]);
  }
  return out;
}

// Rows for the table: every value of `now`, and every value of `before` that is gone. changed: '' 'new' 'changed' 'gone'.
function compare(before, now) {
  const old = new Map(before === undefined ? [] : flatten(before));
  const rows = flatten(now).map(([name, value]) => {
    const change = before === undefined || old.get(name) === value ? '' : old.has(name) ? 'changed' : 'new';
    return { name, value, before: change === 'changed' ? old.get(name) : '', change };
  });
  const present = new Set(rows.map(r => r.name));
  for (const [name, value] of old) if (!present.has(name)) rows.push({ name, value: '', before: value, change: 'gone' });
  return rows;
}

// Everything the panel shows for one tick. `cache` maps a tick to its stop.
async function view(compiler, trace, tick, cache) {
  const at = async n => {
    if (!cache.has(n)) cache.set(n, await replay(compiler, trace, n));
    return cache.get(n);
  };
  const stop = await at(tick);
  const before = tick > 0 ? await at(tick - 1) : undefined;
  return {
    tick, stopped: stop.stopped, events: stop.events,
    state: compare(before && before.state, stop.state),
    frames: (stop.frames || []).map(f => ({ title: `${f.function}  ${f.file}:${f.line}`,
      locals: flatten(f.locals).map(([name, value]) => ({ name, value })) })),
  };
}

// The page holds no data of its own; everything arrives as a message and is written with textContent.
function html(nonce) {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
  body { font-family: var(--vscode-font-family, sans-serif); padding: 8px 12px; }
  #bar { display: flex; gap: 8px; align-items: center; position: sticky; top: 0; background: var(--vscode-editor-background, inherit); padding: 6px 0; }
  #tick { flex: 1; }
  table { border-collapse: collapse; margin: 6px 0 14px; }
  td { padding: 1px 12px 1px 0; font-family: var(--vscode-editor-font-family, monospace); vertical-align: top; }
  tr.changed td, tr.new td { background: var(--vscode-diffEditor-insertedTextBackground, #2ea04333); }
  tr.gone td { background: var(--vscode-diffEditor-removedTextBackground, #f8514933); }
  td.before { opacity: .65; }
  #error { color: var(--vscode-errorForeground, #f85149); white-space: pre-wrap; }
</style></head><body>
<div id="bar"><button id="back">&#9664;</button><input id="tick" type="range" min="0" max="0" value="0" aria-label="tick">
<button id="next">&#9654;</button><span id="label"></span></div>
<div id="error"></div><h3>State after the tick</h3><table id="state"></table><div id="frames"></div>
<script nonce="${nonce}">
  const api = acquireVsCodeApi();
  const get = id => document.getElementById(id);
  const slider = get('tick');
  const go = n => {
    slider.value = Math.max(0, Math.min(Number(slider.max), n));
    get('label').textContent = 'tick ' + slider.value + ' of ' + slider.max;
    api.postMessage({ tick: Number(slider.value) });
  };
  slider.addEventListener('input', () => go(Number(slider.value)));
  get('back').addEventListener('click', () => go(Number(slider.value) - 1));
  get('next').addEventListener('click', () => go(Number(slider.value) + 1));
  const row = (table, cells, kind) => {
    const tr = table.appendChild(document.createElement('tr'));
    tr.className = kind || '';
    for (const [text, name] of cells) {
      const td = tr.appendChild(document.createElement('td'));
      td.textContent = text;
      if (name) td.className = name;
    }
  };
  window.addEventListener('message', event => {
    const m = event.data;
    if (m.last !== undefined) { slider.max = m.last; go(m.last); return; }
    if (m.error) { get('error').textContent = m.error; return; }
    if (m.tick !== Number(slider.value)) return;   // an answer for a tick already left
    get('error').textContent = '';
    get('label').textContent = 'tick ' + m.tick + ' of ' + slider.max + ' \\u00b7 ' + m.stopped + ', ' + m.events + ' events';
    get('state').replaceChildren();
    for (const r of m.state) row(get('state'), [[r.name], [r.value], [r.before ? 'was ' + r.before : '', 'before']], r.change);
    get('frames').replaceChildren();
    for (const f of m.frames) {
      get('frames').appendChild(document.createElement('h4')).textContent = f.title;
      const table = get('frames').appendChild(document.createElement('table'));
      for (const l of f.locals) row(table, [[l.name], [l.value]]);
    }
  });
  api.postMessage({ ready: true });
</script></body></html>`;
}

async function open(vscode, compiler) {
  // Replaying runs the program the trace names, so only in a folder the user trusts.
  if (vscode.workspace.isTrusted === false) {
    vscode.window.showWarningMessage('Kon replay runs the traced program. Trust this workspace first.');
    return;
  }
  const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Kon trace': ['ktr'] },
    openLabel: 'Replay' });
  if (!picked || !picked.length) return;
  const trace = picked[0].fsPath;
  const panel = vscode.window.createWebviewPanel('konReplay', `Replay: ${path.basename(trace)}`,
    vscode.ViewColumn.Beside, { enableScripts: true, retainContextWhenHidden: true });
  const cache = new Map();
  // One replay at a time; while one runs only the newest request is kept, so dragging the slider does not queue runs.
  let busy = false, wanted = null;
  const show = async () => {
    if (busy) return;
    busy = true;
    while (wanted !== null) {
      const tick = wanted;
      wanted = null;
      try { panel.webview.postMessage(await view(compiler, trace, tick, cache)); }
      catch (error) { panel.webview.postMessage({ error: error.message }); }
    }
    busy = false;
  };
  panel.webview.onDidReceiveMessage(async message => {
    if (message.ready) {
      try {
        const end = await replay(compiler, trace, null);
        if (end.tick === null) throw new Error('This trace has no ticks: nothing named step(state, tick: u64) ran.');
        panel.webview.postMessage({ last: end.tick });
      } catch (error) {
        panel.webview.postMessage({ error: error.message });
      }
    } else if (Number.isSafeInteger(message.tick) && message.tick >= 0) {
      wanted = message.tick;
      show();
    }
  });
  panel.webview.html = html(crypto.randomBytes(16).toString('hex'));
}

module.exports = { open, view, replay, compare, flatten, html };
