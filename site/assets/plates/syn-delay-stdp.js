// Plate: STDP with a population of axonal delays ("delay selection").
// One post LIF receives C input channels, each through K synapses with
// different axonal delays (0..20 ms). A spatiotemporal pattern is embedded in
// Poisson noise. STDP compares each delayed ARRIVAL with the post spike, so the
// taps that arrive just before the neuron fires are potentiated; after a few
// seconds the strongest tap of every channel lines up its arrival at one time,
// and the neuron has become a coincidence detector for the pattern.
//
// The JS model (models/delay-stdp.js) mirrors the real CoNeX order and is
// checked against scripts/site/golden_delay_stdp.py.
import {
  createDelayRun,
  selectedTapStats,
} from '../js/models/delay-stdp.js';

export const meta = {
  id: 'syn-delay-stdp',
  title: 'STDP with axonal delays',
  conex: ['DelayInitializer', 'NeuronAxon', 'SimpleSTDP', 'SimpleDendriticInput'],
  source: 'conex/behaviors/synapses/learning.py',
};

const PERIOD = 100;        // ms: the pattern every second period
const SHOW_MS = 200;       // two periods on the raster axes
const LEARNING_MS = 10000; // the learning curve keeps the last 10 s of model time
const METRIC_EVERY = 50;   // model ms between learning-curve samples
const MODEL_PER_SECOND = 400; // 8 s of model time in 20 s real at 1x

export function mount(root, ui) {
  const { controls, figures, notes } = ui.layout(root);
  const state = { w0: 0.5, noiseRate: 5, patternOn: true };

  ui.tryThis(figures, 'Try this: set <b>w0</b> to 0.25 — the neuron no longer fires, so STDP cannot learn. Back at 0.5, watch each channel keep one delay and every arrival line up before the post spike.');

  const hero = ui.hero(figures, { height: 560 });

  // --- live run state ---
  let run = null;
  let t = 0;
  let preLog = [];   // {t, pre[C]} for the last SHOW_MS
  let postLog = [];  // post-spike model times
  let metricLog = []; // {t, count, selectedMean, otherMean} for the learning curve

  function sampleMetrics(tt) {
    const s = selectedTapStats(run.net.weights, run.tC, run.params.C, run.params.K, run.params.step);
    metricLog.push({ t: tt, count: s.count, selectedMean: s.selectedMean, otherMean: s.otherMean });
    while (metricLog.length && metricLog[0].t < tt - LEARNING_MS) metricLog.shift();
  }

  function build() {
    run = createDelayRun({
      C: 20, K: 11, step: 2, w0: state.w0,
      noiseRate: state.noiseRate, patternOn: state.patternOn,
      seed: 0, patternPeriod: PERIOD,
    });
    t = 0;
    preLog = [];
    postLog = [];
    metricLog = [];
    sampleMetrics(0); // the naive state: no channel has a clear winner
  }

  function step() {
    const o = run.step();
    t = o.t;
    preLog.push({ t: t - 1, pre: o.pre });
    while (preLog.length && preLog[0].t < t - SHOW_MS - 2) preLog.shift();
    if (o.postSpike) postLog.push(t - 1);
    while (postLog.length > 500) postLog.shift();
    if ((t - 1) % METRIC_EVERY === 0) sampleMetrics(t - 1);
    return o;
  }

  function reset() {
    build();
  }

  // --- hero: four linked panels ---
  const mono = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  const sans = '11px system-ui, sans-serif';

  function panel(ctx, box, title) {
    ctx.strokeStyle = ui.color('rule'); ctx.lineWidth = 1;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = ui.color('muted'); ctx.font = sans;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(title, box.x + 4, box.y + 3);
  }

  function drawHero() {
    const W = hero.width, H = hero.height;
    if (!W || !run) return;
    const ctx = hero.ctx;
    ctx.clearRect(0, 0, W, H);
    const C = run.params.C, K = run.params.K, stepMs = run.params.step;
    const ink = ui.color('ink'), muted = ui.color('muted');
    const c1 = ui.color('c1'), c2 = ui.color('c2');

    // channel rows sorted by pattern time, so the pattern reads as a diagonal
    const order = run.tC.map((_, c) => c).sort((a, b) => run.tC[a] - run.tC[b] || a - b);
    const rowOf = new Array(C);
    order.forEach((c, k) => { rowOf[c] = k; });

    // geometry: two columns on wide screens, four stacked panels on phones
    const pad = 8, gap = 8;
    const narrow = W < 620;
    let inputBox, arrBox, wBox, postBox;
    if (narrow) {
      const h = (H - 2 * pad - 3 * gap) / 4;
      inputBox = { x: pad, y: pad, w: W - 2 * pad, h };
      arrBox = { x: pad, y: pad + h + gap, w: W - 2 * pad, h };
      wBox = { x: pad, y: pad + 2 * (h + gap), w: W - 2 * pad, h };
      postBox = { x: pad, y: pad + 3 * (h + gap), w: W - 2 * pad, h };
    } else {
      const colW = (W - 2 * pad - gap) / 2;
      const topH = (H - 2 * pad - gap) * 0.52;
      inputBox = { x: pad, y: pad, w: colW, h: (H - 2 * pad - gap) * 0.46 };
      arrBox = { x: pad, y: pad + inputBox.h + gap, w: colW, h: H - 2 * pad - inputBox.h - gap };
      wBox = { x: pad + colW + gap, y: pad, w: colW, h: topH };
      postBox = { x: pad + colW + gap, y: pad + topH + gap, w: colW, h: H - 2 * pad - topH - gap };
    }

    // shared time window: the last two periods
    const t1 = Math.max(SHOW_MS, t);
    const t0 = t1 - SHOW_MS;
    const timeX = (box, tt) => box.x + 4 + ((tt - t0) / SHOW_MS) * (box.w - 8);
    const rowY = (box, c) => box.y + 16 + ((rowOf[c] + 0.5) / C) * (box.h - 20);

    // 1. inputs: one tick per channel spike
    panel(ctx, inputBox, 'input spikes (rows sorted by pattern time)');
    for (const { t: st, pre } of preLog) {
      if (st < t0 || st > t1) continue;
      for (let c = 0; c < C; c++) {
        if (!pre[c]) continue;
        const x = timeX(inputBox, st), y = rowY(inputBox, c);
        ctx.fillStyle = c1;
        ctx.fillRect(x - 0.75, y - 2, 1.5, 4);
      }
    }

    // absolute weight scale: 0 and 1 are the real w_min/w_max of the model
    const wMin = run.params.w_min, wMax = run.params.w_max;
    const stats = selectedTapStats(run.net.weights, run.tC, C, K, stepMs);
    const wFrac = (w) => Math.max(0, Math.min(1, (w - wMin) / (wMax - wMin)));

    // 2. arrivals: every input spike shifted by its tap's delay; the tick
    // opacity is the ABSOLUTE weight, so a strong tap is dark on its own
    panel(ctx, arrBox, 'arrivals at the post neuron (spike + delay)');
    for (const { t: st, pre } of preLog) {
      for (let c = 0; c < C; c++) {
        if (!pre[c]) continue;
        for (let tap = 0; tap < K; tap++) {
          const at = st + tap * stepMs;
          if (at < t0 || at > t1) continue;
          const w = run.net.weights[c * K + tap];
          ctx.globalAlpha = 0.05 + 0.95 * wFrac(w);
          ctx.fillStyle = c1;
          ctx.fillRect(timeX(arrBox, at) - 0.75, rowY(arrBox, c) - 2, 1.5, 4);
        }
      }
    }
    // the selected tap of each channel (a clear winner only), full contrast:
    // after learning these are the ticks that form one vertical column
    ctx.fillStyle = ui.color('c5');
    for (const { t: st, pre } of preLog) {
      for (let c = 0; c < C; c++) {
        if (!pre[c] || stats.margins[c] <= 0.1) continue;
        const at = st + stats.taps[c] * stepMs;
        if (at < t0 || at > t1) continue;
        ctx.fillRect(timeX(arrBox, at) - 1, rowY(arrBox, c) - 3, 2, 6);
      }
    }
    ctx.globalAlpha = 1;
    // post spikes as the reference line the arrivals must line up before
    ctx.strokeStyle = c2; ctx.lineWidth = 1.5;
    for (const pt of postLog) {
      if (pt < t0 || pt > t1) continue;
      const x = timeX(arrBox, pt);
      ctx.beginPath(); ctx.moveTo(x, arrBox.y + 14); ctx.lineTo(x, arrBox.y + arrBox.h - 2); ctx.stroke();
    }

    // 3. weight heat-map on the ABSOLUTE 0..1 scale, with a numbered colour bar
    panel(ctx, wBox, 'synaptic weights (absolute 0..1; cols: delay)');
    const gx = wBox.x + 6, gy = wBox.y + 18;
    const barW = 8, barGap = 6, labelW = 16;
    const gw = wBox.w - 12 - barW - barGap - labelW;
    const gh = wBox.h - 58;
    const cw = gw / K, ch = gh / C;
    // neutral ramp: more contrast = stronger weight, in both themes
    const pa = hexToRgb(ui.color('paper')), pb = hexToRgb(ink);
    for (let r = 0; r < C; r++) {
      const c = order[r];
      for (let tap = 0; tap < K; tap++) {
        const f = wFrac(run.net.weights[c * K + tap]);
        ctx.fillStyle = `rgb(${Math.round(pa[0] + (pb[0] - pa[0]) * f)},${Math.round(pa[1] + (pb[1] - pa[1]) * f)},${Math.round(pa[2] + (pb[2] - pa[2]) * f)})`;
        ctx.fillRect(gx + tap * cw, gy + r * ch, cw + 0.5, ch + 0.5);
      }
    }
    // colour bar: the numbers are the real weight range, not the current data
    const barX = gx + gw + barGap;
    const grad = typeof ctx.createLinearGradient === 'function' ? ctx.createLinearGradient(0, gy + gh, 0, gy) : null;
    if (grad && typeof grad.addColorStop === 'function') {
      grad.addColorStop(0, ui.color('paper'));
      grad.addColorStop(1, ink);
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = ui.color('muted');
    }
    ctx.fillRect(barX, gy, barW, gh);
    ctx.strokeStyle = muted; ctx.lineWidth = 1; ctx.strokeRect(barX, gy, barW, gh);
    ctx.fillStyle = muted; ctx.font = mono;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(String(wMax), barX + barW + 2, gy + 4);
    ctx.fillText(String(wMin), barX + barW + 2, gy + gh - 4);
    ctx.textBaseline = 'bottom';
    ctx.fillText('w', barX, gy - 2);

    // 4. post spikes by phase (top) and the learning curve (bottom)
    panel(ctx, postBox, 'post spikes by phase; learning curve');
    const phaseW = Math.max(run.tC) + (K - 1) * stepMs; // arrivals from the pattern
    const bx = postBox.x + 6, bw = postBox.w - 12;
    const by = postBox.y + 16;
    const bh = Math.max(18, (postBox.h - 30) * 0.52);
    ctx.fillStyle = c1; ctx.globalAlpha = 0.12;
    ctx.fillRect(bx, by, (Math.min(phaseW, PERIOD) / PERIOD) * bw, bh);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = muted; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(bx, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.stroke();
    ctx.fillStyle = c2;
    const shown = postLog.slice(-80);
    for (const pt of shown) {
      const ph = ((pt % PERIOD) + PERIOD) % PERIOD;
      const x = bx + (ph / PERIOD) * bw;
      ctx.fillRect(x - 1, by + 4, 2, bh - 6);
    }
    ctx.fillStyle = muted; ctx.font = mono; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let ph = 0; ph <= PERIOD; ph += 25) {
      const x = bx + (ph / PERIOD) * bw;
      ctx.fillText(String(ph), x, by + bh + 2);
    }

    // learning curve: coincidence count / 20 and selected vs other mean weight
    const curveTop = by + bh + 20;
    const curveBot = postBox.y + postBox.h - 8;
    const curveH = Math.max(8, curveBot - curveTop);
    const tEnd = Math.max(LEARNING_MS, t);
    const tStart = tEnd - LEARNING_MS;
    const curveX = (tt) => bx + ((tt - tStart) / LEARNING_MS) * bw;
    const curveY = (f) => curveBot - Math.max(0, Math.min(1, f)) * curveH;
    ctx.strokeStyle = ui.color('rule'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(bx, curveY(0)); ctx.lineTo(bx + bw, curveY(0)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx, curveY(1)); ctx.lineTo(bx + bw, curveY(1)); ctx.stroke();
    const lineOf = (key, color, dash = []) => {
      ctx.save(); ctx.setLineDash(dash);
      ctx.strokeStyle = color; ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (const m of metricLog) {
        if (m.t < tStart) continue;
        const y = curveY(key === 'count' ? m.count / 20 : m[key]);
        const x = curveX(m.t);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke(); ctx.restore();
    };
    lineOf('otherMean', muted, [3, 3]);
    lineOf('selectedMean', ink);
    lineOf('count', ui.color('c5'));
    ctx.fillStyle = muted; ctx.font = mono; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('20', bx + 2, curveY(1) + 4);
    ctx.fillText('0', bx + 2, curveY(0) - 4);
    if (postBox.w > 260) {
      ctx.textAlign = 'right';
      ctx.fillText('coincidence / selected w / other w', bx + bw, curveY(1) + 4);
    }

    // read-out: a channel counts only when its best tap clearly wins
    const line = `coincidence: ${stats.count}/${stats.n} (margin > 0.1, ±2 ms)`;
    ctx.fillStyle = stats.count >= 18 ? ui.color('c5') : ink;
    ctx.font = sans; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(line, ui.fitText(ctx, line, wBox.x + 6, W, 'left'), wBox.y + wBox.h - 34);
  }

  function hexToRgb(s) {
    const m = /^#([0-9a-f]{6})$/i.exec(s);
    if (!m) return [128, 128, 128];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function frame() {
    drawHero();
    const stats = selectedTapStats(run.net.weights, run.tC, run.params.C, run.params.K, run.params.step);
    if (postLog.length < 3) {
      hero.narration('learning needs post spikes: the pattern arrivals must first cross threshold');
    } else if (stats.count >= 18) {
      hero.narration('delays aligned: for every channel STDP picked the delay at which its spike arrives just before the neuron fires');
    } else {
      hero.narration(`learning: ${stats.count}/20 channels have a clearly winning tap; the weights are still moving`);
    }
  }

  // --- controls ---
  const sec = ui.section(controls, 'Input & synapse (CoNeX names)');
  ui.slider(sec, {
    key: 'w0', label: 'w0 (initial weight)', unit: 'a.u.', min: 0, max: 0.75, step: 0.05, value: state.w0,
    onInput: (v) => { state.w0 = v; liveHandle && liveHandle.reset(); },
  });
  ui.slider(sec, {
    key: 'noiseRate', label: 'noise rate (per channel)', unit: 'Hz', min: 0, max: 20, step: 1, value: state.noiseRate,
    onInput: (v) => { state.noiseRate = v; if (run) run.params.noiseRate = v; },
  });
  ui.toggle(sec, {
    key: 'pattern', label: 'pattern on', value: state.patternOn,
    onInput: (v) => { state.patternOn = v; if (run) run.params.patternOn = v; },
  });
  const hint = document.createElement('div');
  hint.className = 'ui-hint';
  hint.style.cssText = 'font-size:0.8rem;color:var(--muted);margin:-0.2rem 0 0.3rem;';
  hint.textContent = 'w0 = 0.25: the post neuron stays silent and STDP cannot learn';
  sec.appendChild(hint);

  let liveHandle = null;
  const ffBtn = ui.button(sec, {
    label: 'fast-forward ×10',
    onClick: () => {
      if (!liveHandle) return;
      const on = !liveHandle.fastForwarding();
      liveHandle.setFastForward(on);
      ffBtn.textContent = on ? 'normal speed ×1' : 'fast-forward ×10';
    },
  });

  // --- notes ---
  ui.note(notes, `Each input channel reaches the post neuron through K synapses with different
  <b>axonal delays</b> (0..20 ms here). CoNeX stores one delay per source neuron:
  <code>DelayInitializer</code> writes <code>synapse.src_delay</code> (conex/behaviors/synapses/specs.py:45-105);
  <code>NeuronAxon(max_delay=D+1)</code> keeps a ring buffer of spikes (conex/behaviors/neurons/axon.py:41,46,67);
  <code>PreSpikeCatcher</code> reads the buffered spike at its delay (specs.py:296-308). Both the dendritic
  current (<code>SimpleDendriticInput</code>, dendrites.py:111-133) and <code>SimpleSTDP</code>
  (learning.py:98-110) then see the <i>arrival</i> time, not the emission time. In the browser model each
  channel has K copies (one per delay) carrying the same spike train, exactly as the CoNeX snippet does.
  The behaviors run in the order they are added to this network (as in the snippet), not in the library's
  priority numbers; because the dendritic input runs after the LIF, the current that reaches the LIF comes
  from the caught spikes two steps earlier. The browser model reproduces that order.
  The pattern (one spike per channel at its own time, every second 100 ms period) is embedded in 5 Hz Poisson
  noise. STDP potentiates the taps whose arrival precedes a post spike and depresses the rest, so over
  ~20 s of real time at 1x (8 s of model time) the selected tap of each channel lines up its arrival just
  before the neuron fires: the delays turned a time pattern into a coincidence. The plate uses
  a_plus = 0.1 and a_minus = 0.2 (A-/A+ = 2, larger than the classical 1.05) so one run separates the
  selected from the other taps; in a real-library run of this network the selected taps reach 0.80 and the
  others 0.31 after 8000 steps. This is delay selection (Gerstner et al. 1996; Izhikevich 2006,
  "Polychronization").`);
  ui.note(notes, `<b>Bootstrap:</b> STDP needs a post spike to learn from. At w0 = 0.25 the summed pattern
  arrivals do not reach threshold, the post neuron stays silent, and the weights never move (the model keeps
  the first tap, so the arrival picture stays spread out). At the default w0 = 0.5 the near-coincident
  arrivals cross threshold and learning starts. Turn <b>pattern off</b> to see that the learned delays are
  pattern-driven: the post spikes become rare and the selected taps no longer help.`);
  ui.code(notes, () => codeSnippet());

  function codeSnippet() {
    return `import torch
from pymonntorch import Network, NeuronGroup, SynapseGroup
from conex.behaviors.neurons import (LIF, Fire, NeuronAxon,
    SimpleDendriteStructure, SimpleDendriteComputation)
from conex.behaviors.synapses import (SynapseInit, WeightInitializer, DelayInitializer,
    SimpleDendriticInput, PreSpikeCatcher, PostSpikeCatcher, PreTrace, PostTrace, SimpleSTDP)
from conex.behaviors.network import TimeResolution

C, K, STEP = 20, 11, 2          # channels, delay taps, ms between taps
N = C * K
MAXD = (K - 1) * STEP + 1       # the axon buffer must hold the largest delay
net = Network(synapse_mode="SxD", dtype=torch.float64)
net.add_behavior(1, TimeResolution(dt=1.0))
pre = NeuronGroup(size=N, net=net, tag="pre", behavior=[NeuronAxon(max_delay=MAXD)])
post = NeuronGroup(size=1, net=net, tag="post", behavior=[
    SimpleDendriteStructure(), SimpleDendriteComputation(),
    LIF(R=1.0, threshold=-50.0, tau=10.0, v_reset=-65.0, v_rest=-65.0, init_v=-65.0),
    Fire(), NeuronAxon()])
delays = torch.arange(K).repeat(C) * STEP   # neuron i = channel i//K, delay (i%K)*STEP
syn = SynapseGroup(net=net, src=pre, dst=post, tag="Proximal", behavior=[
    SynapseInit(), WeightInitializer(mode=${state.w0}, density=1.0),
    DelayInitializer(delays=delays), SimpleDendriticInput(current_coef=4),
    PreSpikeCatcher(), PostSpikeCatcher(), PreTrace(tau_s=10.0), PostTrace(tau_s=10.0),
    SimpleSTDP(a_plus=0.1, a_minus=0.2, w_min=0.0, w_max=1.0,
               positive_bound="soft_bound", negative_bound="soft_bound")])
net.initialize(info=False)
syn = net.SynapseGroups[0]
t_c = torch.tensor([17, 13, 10, 5, 6, 0, 1, 0, 3, 17, 13, 19, 10, 12, 20, 15, 13, 11, 11, 19])
torch.manual_seed(0)
for t in range(4000):             # 4 s; the pattern on every second 100 ms period
    phase = t % 100
    ch = torch.rand(C) < 0.005    # 5 Hz Poisson noise per channel
    if (t // 100) % 2 == 0:
        ch |= phase == t_c
    pre.spikes = ch.repeat_interleave(K)
    net.simulate_iteration()
best = syn.weights.reshape(C, K).argmax(dim=1)
print("strongest tap per channel:", best.tolist())`;
  }

  build();
  liveHandle = ui.live(figures, {
    dt: 1, unit: 'ms', modelPerSecond: MODEL_PER_SECOND, windowSize: SHOW_MS,
    step, reset, onFrame: frame,
  });
  frame();
  hero.onResize(frame);
  ui.onTheme(frame);

  return { destroy() { if (liveHandle) liveHandle.pause(); } };
}
