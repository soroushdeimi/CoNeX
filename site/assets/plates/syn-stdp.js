// Plate: Spike-timing dependent plasticity (SimpleSTDP).
// Live mode: the model is stepped each frame like an oscilloscope.
// Hero: a "pairing timeline" — two lanes (pre top, post bottom) over a
// ±60 ms window around the current pairing, a moving time cursor, a spike
// tick on each lane, each neuron's real trace drawn under its lane, an
// explicit Δt double-arrow, the read-out point (a spike reads the OTHER
// neuron's trace) with the real numbers, and a synapse bar whose thickness
// and opacity follow the weight. The quiet gap between pairings is
// fast-forwarded. A "Sweep Δt" toggle builds the STDP window from measured
// Δw dots (the classic Bi & Poo 1998 experiment).
import * as M from '../js/models/plasticity.js';
import * as P from '../js/models/stdp-pairing.js';
import * as A from '../js/anim.js';

export const meta = {
  id: 'syn-stdp',
  title: 'Spike-timing dependent plasticity',
  conex: ['SimpleSTDP', 'PreTrace', 'PostTrace'],
  source: 'conex/behaviors/synapses/learning.py',
};

export function mount(root, ui) {
  const { controls, figures, notes } = ui.layout(root);
  const state = {
    a_plus: 0.01, a_minus: 0.0105, tau_s: 10,
    w_min: 0, w_max: 1, w0: 0.5, bound: 'no_bound', offset: 10, window: 60,
    sweep: false,
  };
  const DT = 1; // ms of model time per step
  const PERIOD = 200; // ms between pairings, >> tau_s, so each pairing is isolated
  const WIN = P.PAIR_WINDOW_MS; // ±60 ms window around each pairing
  const PRE_ROLL = PERIOD - WIN; // pre-roll to the first window start (140 ms)

  ui.tryThis(figures, 'Try this: change the post offset and watch the weight rise (pre first) or fall (post first). Turn on <b>Sweep Δt</b> to build the STDP window from measured Δw dots.');

  const hero = ui.hero(figures, { height: 300 });
  const tracePlot = ui.plot(figures, { height: 200, xLabel: 'time', xUnit: 'ms', yLabel: 'trace / weight', yUnit: 'a.u.' });
  const weightPlot = ui.plot(figures, { height: 160, xLabel: 'time', xUnit: 's', yLabel: 'weight', yUnit: 'a.u.' });
  const windowPlot = ui.plot(figures, { height: 200, xLabel: 'delta t', xUnit: 'ms', yLabel: 'dw', yUnit: 'a.u.' });

  // Live model state (one dt per step). hist[i].t === i (stepped from t=0).
  let t = 0;
  let preT = 0, postT = 0, w = state.w0;
  const hist = []; // every step since start: {t, preT, postT, w, preS, postS, dw}
  let windowBase = null; // [[deltaT, unbounded dw], ...]
  let sweepDots = []; // [{dt, dw}] measured in sweep mode
  let ff = false; // fast-forwarding through the quiet gap

  function computeWindowBase() {
    const maxT = 60;
    windowBase = [];
    for (let d = -maxT; d <= maxT; d++) {
      windowBase.push([d, P.analyticDwAtOffset(d, { a_plus: state.a_plus, a_minus: state.a_minus, tau_s: state.tau_s, dt: DT })]);
    }
  }

  // In sweep mode the post spike of pairing j (pre at j*PERIOD) is at
  // j*PERIOD + sweepOffsetAt(j). Return the pre/post spikes at model time t and
  // the offset of the pairing whose SECOND spike (the one that reads the other
  // trace) lands at t, or null.
  function sweepSpikesAt(t) {
    const preS = t % PERIOD === 0 ? 1 : 0;
    let postS = 0, secondOffset = null;
    for (let j = Math.floor((t - 40) / PERIOD); j <= Math.floor((t + 40) / PERIOD); j++) {
      if (j < 0) continue;
      const off = P.sweepOffsetAt(j);
      if (j * PERIOD + off === t) postS = 1;
      if (j * PERIOD + Math.max(0, off) === t) secondOffset = off;
    }
    return { preS, postS, secondOffset };
  }

  function step() {
    let preS, postS, secondOffset = null;
    if (state.sweep) {
      const s = sweepSpikesAt(t);
      preS = s.preS; postS = s.postS; secondOffset = s.secondOffset;
    } else {
      const s = M.stdpPairingSpikes(t, { period: PERIOD, offset: state.offset });
      preS = s.pre; postS = s.post;
    }
    preT = M.stepTrace(preT, preS, { tau_s: state.tau_s, dt: DT });
    postT = M.stepTrace(postT, postS, { tau_s: state.tau_s, dt: DT });
    const dw = M.stdpDw({
      weights: [w], pre_spike: [preS], post_spike: [postS], pre_trace: [preT], post_trace: [postT],
      a_plus: state.a_plus, a_minus: state.a_minus, w_min: state.w_min, w_max: state.w_max,
      positive_bound: state.bound, negative_bound: state.bound,
    })[0];
    w += dw;
    hist.push({ t, preT, postT, w, preS, postS, dw });
    // In sweep mode the second spike's dw is the measured Δw for that offset.
    if (state.sweep && secondOffset !== null && Math.abs(dw) > 1e-6) sweepDots.push({ dt: secondOffset, dw });
    t += DT;
  }

  function reset() {
    t = 0; preT = 0; postT = 0; w = state.w0; hist.length = 0; sweepDots.length = 0;
  }

  // Advance the model to the model time that corresponds to real playback time
  // rt (ms). modelTimeFromReal is continuous and strictly increasing, so the
  // slow window and the fast-forwarded gap never skip or repeat a step.
  function advanceTo(rt) {
    const target = Math.floor(P.modelTimeFromReal(rt, { period: PERIOD }));
    while (t < target) step();
  }

  // The pairing timeline state for the hero at the current model time.
  function timeline() {
    const center = P.activePairingCenter(t, { period: PERIOD, windowMs: WIN });
    const j = center / PERIOD; // pairing index (pre at j*PERIOD)
    const off = state.sweep ? P.sweepOffsetAt(j) : state.offset;
    return P.pairingTimelineState(t, hist, { center, offset: off, windowMs: WIN });
  }

  function drawHero() {
    const ctx = hero.ctx, W = hero.width, H = hero.height;
    const c1 = ui.color('c1'), c2 = ui.color('c2'), c3 = ui.color('c3');
    const c4 = ui.color('c4'), c5 = ui.color('c5');
    const ink = ui.color('ink'), muted = ui.color('muted');
    ctx.clearRect(0, 0, W, H);
    const tl = timeline();
    if (!tl) return;
    const { preT: preSpikeT, postT: postSpikeT, dt, windowStart, windowEnd, readout } = tl;
    const span = windowEnd - windowStart;
    const mL = 14, mR = 14;
    const sx = (tt) => mL + ((tt - windowStart) / span) * (W - mL - mR);
    const inWin = (tt) => tt >= windowStart && tt <= windowEnd;

    // lane geometry
    const preY = 52, postY = 140, traceH = 44;

    // --- time cursor ---
    if (inWin(t)) {
      ctx.strokeStyle = ink; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(sx(t), 44); ctx.lineTo(sx(t), 204); ctx.stroke();
      ctx.fillStyle = ink;
      ctx.beginPath(); ctx.moveTo(sx(t), 44); ctx.lineTo(sx(t) - 4, 37); ctx.lineTo(sx(t) + 4, 37); ctx.closePath(); ctx.fill();
    }

    // --- lanes, traces, spike ticks ---
    const lane = (y, color, traceKey, label) => {
      ctx.strokeStyle = muted; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(mL, y); ctx.lineTo(W - mR, y); ctx.stroke();
      ctx.fillStyle = color; ctx.font = '12px system-ui, sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(label, mL, y - 10);
      // trace under the lane (real model values, up to the cursor)
      const i0 = Math.max(0, Math.ceil(windowStart));
      const i1 = Math.min(hist.length - 1, Math.floor(Math.min(windowEnd, t)));
      if (i1 >= i0) {
        ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.85;
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          const r = hist[i];
          const x = sx(r.t), yy = y + 8 + (1 - r[traceKey]) * traceH;
          i === i0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
        }
        ctx.stroke(); ctx.globalAlpha = 1;
      }
      // spike ticks
      for (let i = i0; i <= i1; i++) {
        const r = hist[i];
        if (traceKey === 'preT' ? r.preS : r.postS) {
          ctx.strokeStyle = color; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(sx(r.t), y - 12); ctx.lineTo(sx(r.t), y + 12); ctx.stroke();
        }
      }
    };
    lane(preY, c1, 'preT', 'pre');
    lane(postY, c2, 'postT', 'post');

    // --- synapse bar between the lanes at the pre spike (thickness + opacity = w) ---
    const sw = A.stdpSynapsePx(w, state.w_min, state.w_max);
    const wFrac = state.w_max > state.w_min ? (w - state.w_min) / (state.w_max - state.w_min) : 0.5;
    if (inWin(preSpikeT)) {
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.65 * Math.max(0, Math.min(1, wFrac));
      ctx.fillStyle = c3;
      ctx.fillRect(sx(preSpikeT) - sw / 2, preY, sw, postY - preY);
      ctx.restore();
    }

    // --- Δt double-arrow between the pre and post ticks ---
    const ay = 30;
    if (inWin(preSpikeT) && inWin(postSpikeT) && preSpikeT !== postSpikeT) {
      const x0 = sx(Math.min(preSpikeT, postSpikeT)), x1 = sx(Math.max(preSpikeT, postSpikeT));
      ctx.strokeStyle = ink; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, ay); ctx.lineTo(x1, ay); ctx.stroke();
      const dir = x1 > x0 ? 1 : -1;
      for (const [x, s] of [[x0, -dir], [x1, dir]]) {
        ctx.beginPath();
        ctx.moveTo(x, ay); ctx.lineTo(x + 5 * s, ay - 3); ctx.moveTo(x, ay); ctx.lineTo(x + 5 * s, ay + 3);
        ctx.stroke();
      }
    }
    const dtLabel = `Δt = t_post − t_pre = ${dt >= 0 ? '+' : ''}${dt} ms`;
    ctx.fillStyle = ink; ctx.font = '12px ui-monospace, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(dtLabel, ui.fitText(ctx, dtLabel, W / 2, W, 'center'), ay - 4);

    // --- read-out: the second spike reads the OTHER trace ---
    if (readout && inWin(readout.t)) {
      const rx = sx(readout.t);
      const ry = readout.kind === 'post' ? preY : postY; // dot on the OTHER trace
      const ryTrace = ry + 8 + (1 - readout.trace) * traceH;
      ctx.save();
      ctx.setLineDash([4, 3]); ctx.strokeStyle = ink; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(rx, 44); ctx.lineTo(rx, 204); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = readout.kind === 'post' ? c1 : c2;
      ctx.beginPath(); ctx.arc(rx, ryTrace, 4, 0, Math.PI * 2); ctx.fill();
      // the Δw pop, two distinct colours (c5 potentiate, c4 depress), top-right
      // so it never collides with the centred Δt label
      const popAge = t - readout.t;
      if (popAge < 40) {
        ctx.fillStyle = readout.dw >= 0 ? c5 : c4;
        ctx.font = '12px ui-monospace, monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
        const pop = `${readout.dw >= 0 ? '+' : ''}${P.fmt4(readout.dw)}`;
        ctx.fillText(pop, W - mR, 46);
      }
    }

    // --- read-out label with the real numbers (two lines so it fits at 390 px) ---
    if (readout) {
      let l1, l2;
      if (readout.kind === 'post') {
        l1 = `post spike reads pre_trace = ${P.fmt4(readout.trace)}`;
        l2 = `Δw = +a₊·${P.fmt4(readout.trace)} = ${readout.dw >= 0 ? '+' : ''}${P.fmt4(readout.dw)}`;
      } else if (readout.kind === 'pre') {
        l1 = `pre spike reads post_trace = ${P.fmt4(readout.trace)}`;
        l2 = `Δw = −a₋·${P.fmt4(readout.trace)} = ${P.fmt4(readout.dw)}`;
      } else {
        l1 = 'pre and post fire together';
        l2 = `Δw = ${readout.dw >= 0 ? '+' : ''}${P.fmt4(readout.dw)}`;
      }
      ctx.fillStyle = ink; ctx.font = '11px ui-monospace, monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(l1, ui.fitText(ctx, l1, mL, W, 'left'), 224);
      ctx.fillText(l2, ui.fitText(ctx, l2, mL, W, 'left'), 240);
    }

    // --- fast-forward label while skipping the quiet gap ---
    if (ff) {
      ctx.fillStyle = muted; ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      ctx.fillText('fast-forward ⏩', W - mR, 6);
    }

    // --- x-axis: model time in the window ---
    ctx.strokeStyle = muted; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(mL, 204); ctx.lineTo(W - mR, 204); ctx.stroke();
    ctx.fillStyle = muted; ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let d = Math.ceil(windowStart / 20) * 20; d <= windowEnd; d += 20) {
      if (!inWin(d)) continue;
      ctx.beginPath(); ctx.moveTo(sx(d), 204); ctx.lineTo(sx(d), 208); ctx.stroke();
      ctx.fillText(String(d), sx(d), 210);
    }
    ctx.fillText('time (ms)', ui.fitText(ctx, 'time (ms)', W / 2, W, 'center'), 258);
  }

  function drawPlots() {
    if (!hist.length) return;
    const ring = hist.slice(-state.window);
    const xs = ring.map((r) => r.t);
    let yMin = Infinity, yMax = -Infinity;
    for (const r of ring) {
      yMin = Math.min(yMin, r.preT, r.postT, r.w);
      yMax = Math.max(yMax, r.preT, r.postT, r.w);
    }
    yMin = Math.min(yMin, state.w_min); yMax = Math.max(yMax, state.w_max);
    tracePlot.draw([
      { x: xs, y: ring.map((r) => r.preT), label: 'pre_trace', color: 'c1' },
      { x: xs, y: ring.map((r) => r.postT), label: 'post_trace', color: 'c2' },
      { x: xs, y: ring.map((r) => r.w), label: 'weight', color: 'c3' },
    ], { xRange: [t - state.window, t], yRange: [yMin, yMax * 1.05], hlines: [{ y: state.w_min, label: 'w_min' }, { y: state.w_max, label: 'w_max' }] });
    const b = (M.BOUNDS[state.bound] || M.noBound)(w, state.w_min, state.w_max);
    const winSeries = [{ x: windowBase.map((p) => p[0]), y: windowBase.map((p) => p[1] * b), label: 'STDP window', color: 'c1' }];
    if (state.sweep && sweepDots.length) {
      winSeries.push({ x: sweepDots.map((d) => d.dt), y: sweepDots.map((d) => d.dw), label: 'measured Δw', color: 'c5', style: 'dots' });
    }
    windowPlot.draw(winSeries, { xRange: [-60, 60], hlines: [{ y: 0, label: '0' }] });
    // whole-run weight: every step since start, x in seconds, w0 as a dashed line
    const runX = hist.map((r) => r.t / 1000);
    const runY = hist.map((r) => r.w);
    let rMin = Math.min(state.w0, ...runY), rMax = Math.max(state.w0, ...runY);
    const rPad = Math.max(0.002, (rMax - rMin) * 0.15);
    weightPlot.draw([{ x: runX, y: runY, label: 'weight', color: 'c3' }], { xRange: [0, Math.max(0.5, t / 1000)], yRange: [rMin - rPad, rMax + rPad], hlines: [{ y: state.w0, label: 'w0' }] });
  }

  function onFrame(rt) {
    ff = P.playbackPhase(rt, { period: PERIOD }) === 'gap';
    advanceTo(rt);
    drawHero();
    drawPlots();
    const tl = timeline();
    hero.narration(tl ? P.pairingNarration(tl) : 'waiting for the next pairing');
  }

  const sec = ui.section(controls, 'STDP rule');
  const cAPlus = ui.slider(sec, { key: 'a_plus', label: 'a_plus', unit: 'a.u.', min: 0, max: 0.05, step: 0.001, value: state.a_plus, onInput: (v) => { state.a_plus = v; computeWindowBase(); } });
  const cAMinus = ui.slider(sec, { key: 'a_minus', label: 'a_minus', unit: 'a.u.', min: 0, max: 0.05, step: 0.0005, value: state.a_minus, onInput: (v) => { state.a_minus = v; computeWindowBase(); } });
  const cTau = ui.slider(sec, { key: 'tau_s', label: 'tau_s', unit: 'ms', min: 1, max: 50, step: 1, value: state.tau_s, onInput: (v) => { state.tau_s = v; computeWindowBase(); } });
  const cW0 = ui.slider(sec, { key: 'w0', label: 'w0 (initial weight)', unit: 'a.u.', min: 0, max: 1, step: 0.05, value: state.w0, onInput: (v) => { state.w0 = v; liveHandle && liveHandle.reset(); } });
  const cOffset = ui.slider(sec, { key: 'offset', label: 'post offset (t_post − t_pre)', unit: 'ms', min: -40, max: 40, step: 5, value: state.offset, onInput: (v) => { state.offset = v; } });
  const cWindow = ui.slider(sec, { key: 'window', label: 'rolling window', unit: 'ms', min: 20, max: 120, step: 10, value: state.window, onInput: (v) => { state.window = v; } });
  const cBound = ui.select(sec, { key: 'bound', label: 'bound', value: state.bound, options: [{ value: 'no_bound', label: 'no_bound' }, { value: 'hard_bound', label: 'hard_bound' }, { value: 'soft_bound', label: 'soft_bound' }], onInput: (v) => { state.bound = v; } });
  const cSweep = ui.toggle(sec, { key: 'sweep', label: 'Sweep Δt (−40…+40 ms, 5 ms steps)', value: state.sweep, onInput: (v) => { state.sweep = v; liveHandle && liveHandle.reset(); } });

  // A URL hash (e.g. #offset=-10&sweep=1) is applied to the controls above via
  // control.set, which updates the display but not the plate's state. Sync
  // state from the controls so the model matches the restored values, then
  // restart the run.
  state.a_plus = cAPlus.get(); state.a_minus = cAMinus.get(); state.tau_s = cTau.get();
  state.w0 = cW0.get(); state.offset = cOffset.get(); state.window = cWindow.get();
  state.bound = cBound.get(); state.sweep = cSweep.get();
  computeWindowBase();
  reset();
  for (let i = 0; i < PRE_ROLL / DT; i++) step();
  onFrame(0);

  let liveHandle = null;
  // The live runner's own clock is REAL playback time (modelPerSecond = 1000,
  // dt = 1 ms -> one no-op step per real ms). onFrame maps that real time to
  // model time with the slow-window / fast-gap schedule and steps the model.
  liveHandle = ui.live(controls, {
    dt: DT, unit: 'ms', modelPerSecond: 1000, windowSize: state.window,
    step: () => {}, reset, onFrame,
    readoutFn: (rt) => `t = ${Math.floor(P.modelTimeFromReal(rt, { period: PERIOD }))} ms`,
  });

  hero.onResize(onFrame);
  ui.onTheme(onFrame);

  ui.note(notes, `STDP changes a synapse weight depending on the timing of pre- and post-synaptic spikes. If the pre neuron fires just before the post neuron (causal pairing) the weight is potentiated; if the post fires first (anti-causal) it is depressed. The hero is a pairing timeline: the top lane is the pre neuron, the bottom lane the post neuron, over a ±60 ms window around the current pairing. Each spike is a tick; the curve under each lane is that neuron's real trace; the double-arrow is Δt = t_post − t_pre. At the second spike of the pair the rule reads the OTHER neuron's trace (the dot) and changes the weight by the labelled amount; the bar between the lanes is the synapse (thickness and opacity follow w).`);
  ui.equation(notes, `<var>dw</var> = <var>a</var><sub>+</sub>·<var>pre_trace</var>·<var>post_spike</var> − <var>a</var><sub>−</sub>·<var>pre_spike</var>·<var>post_trace</var>`);
  ui.note(notes, `The traces decay with time constant tau_s (ms); the weight is dimensionless (a.u.). The window curve simulates single spike pairs to show dw versus the timing offset. With <b>Sweep Δt</b> on, each pairing uses the next offset from −40 to +40 ms in 5 ms steps and the measured Δw is added as a dot, so the window is built from measurements (the classic Bi & Poo 1998 experiment). ML analogy: this is like a Hebbian "fire together, wire together" update, but gated by precise timing. The analogy breaks because classical Hebbian learning uses rates, not spike timing, and has no depression term.`);
  ui.note(notes, `CoNeX's SimpleSTDP takes a_plus and a_minus as required arguments (no defaults), so this plate chooses them. The default a_minus = 1.05 * a_plus follows the classic asymmetric window of Song, Miller & Abbott (2000, Nat. Neurosci. 3:919), where depression slightly exceeds potentiation (A-/A+ = 1.05); with the older a_minus = 0.002 the depression was 5x weaker than the potentiation and the weight barely fell.`);
  ui.code(notes, () => `from conex import SimpleSTDP, PreTrace, PostTrace, PreSpikeCatcher, PostSpikeCatcher
SimpleSTDP(a_plus=${state.a_plus}, a_minus=${state.a_minus}, w_min=${state.w_min}, w_max=${state.w_max},
           positive_bound="${state.bound}", negative_bound="${state.bound}")
PreTrace(tau_s=${state.tau_s}); PostTrace(tau_s=${state.tau_s})`);
  return { destroy() { if (liveHandle) liveHandle.pause(); } };
}
