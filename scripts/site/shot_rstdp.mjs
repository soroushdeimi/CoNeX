// Capture the RSTDP hero + weight plot at several real-time moments (the live
// player runs continuously, so a burst over ~2 periods covers the pairing, the
// reward, and the gap). Drives headless Chrome over the DevTools protocol.
//   node scripts/site/shot_rstdp.mjs <outPrefix> [width] [theme]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE_URL || 'http://localhost:8137';
const outPrefix = process.argv[2] || '/tmp/rstdp';
const width = Number(process.argv[3]) || 1440;
const theme = process.argv[4] || 'light';
const hash = process.argv[5] || '';
const HEIGHT = 1000;
const PORT = 9500 + Math.floor(Math.random() * 100);

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run',
  '--no-default-browser-check', `--user-data-dir=/tmp/shot_rstdp_${process.pid}`, 'about:blank',
], { stdio: 'ignore' });

async function getJSON(path) { const r = await fetch(`http://127.0.0.1:${PORT}${path}`); return r.json(); }
async function waitTargets() {
  for (let i = 0; i < 60; i++) {
    try { const t = await getJSON('/json'); if (Array.isArray(t) && t.length) return t; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('no target');
}
let idc = 0; const pending = new Map();
function send(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++idc; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const targets = await waitTargets();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  }
};
await send(ws, 'Page.enable');
await send(ws, 'Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
await send(ws, 'Page.addScriptToEvaluateOnNewDocument', {
  source: theme === 'dark' ? "localStorage.setItem('conex-theme','dark');" : "localStorage.removeItem('conex-theme');",
});
await send(ws, 'Page.navigate', { url: `${BASE}/atlas/plate.html?id=syn-rstdp${hash ? '#' + hash : ''}` });
await new Promise((r) => setTimeout(r, 2500));

// Find the hero canvas and the weight plot canvas (the first two <canvas> in
// the figures column: hero, then weight plot).
async function shotCanvas(idx, name) {
  const { result } = await send(ws, 'Runtime.evaluate', {
    expression: `(() => {
      const cs = [...document.querySelectorAll('.plate-figures canvas, figure canvas')];
      const c = cs[${idx}];
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height });
    })()`,
    returnByValue: true,
  });
  if (!result.value) { console.log(`no canvas ${idx}`); return; }
  const b = JSON.parse(result.value);
  const { data } = await send(ws, 'Page.captureScreenshot', {
    format: 'png',
    clip: { x: b.x, y: b.y, width: b.w, height: b.h, scale: 1 },
  });
  writeFileSync(`${outPrefix}_${width}_${theme}_${name}.png`, Buffer.from(data, 'base64'));
  console.log(`saved ${outPrefix}_${width}_${theme}_${name}.png`);
}

// Burst: capture the hero (idx 0) and weight plot (idx 1) at several moments.
const moments = [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750];
for (const ms of moments) {
  await new Promise((r) => setTimeout(r, ms === 0 ? 0 : 250));
  await shotCanvas(0, `hero_t${ms}`);
  await shotCanvas(1, `weight_t${ms}`);
}

ws.close(); chrome.kill();
process.exit(0);
