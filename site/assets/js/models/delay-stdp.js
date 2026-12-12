// Pure model + metrics for the syn-delay-stdp plate. No DOM.
//
// Mirrors the update order the installed pymonntorch/CoNeX actually executes
// (checked step by step against the real network, see
// scripts/site/golden_delay_stdp.py):
//   axon roll, dendrite roll, computation, LIF, Fire,
//   SimpleDendriticInput (uses the PREVIOUS step's caught spikes),
//   post axon roll, PreSpikeCatcher (arrival_k = pre spike_{k - delay}),
//   PostSpikeCatcher, PreTrace/PostTrace, SimpleSTDP (weights += dw).
// So the current that reaches the LIF at step k is the dendritic input computed
// TWO steps earlier, from the weights as they were before that step's STDP.
// All time in ms, weights dimensionless, current in the plate's pA-like units.

import { mulberry32 } from './plasticity.js';

export const DELAY_DEFAULTS = {
  C: 20, K: 11, step: 2,      // 20 channels x 11 taps, delays 0..20 ms in 2 ms steps
  dt: 1,
  w0: 0.5, a_plus: 0.1, a_minus: 0.2,
  tau_s: 10, w_min: 0, w_max: 1, current_coef: 4,
  R: 1, tau: 10, threshold: -50, v_reset: -65, v_rest: -65, initV: -65,
};

// One network: C channels x K delay taps onto one post LIF with SimpleSTDP.
export function createDelayNetwork(cfg = {}) {
  const p = { ...DELAY_DEFAULTS, ...cfg };
  const N = p.C * p.K;
  const weights = new Array(N).fill(p.w0);
  const preTrace = new Array(N).fill(0);
  const arrivals = new Array(N).fill(0);
  let prevArrivals = new Array(N).fill(0);
  const maxDelay = (p.K - 1) * p.step;
  // history[0] is the current step's channel spikes (the axon ring buffer)
  const history = Array.from({ length: maxDelay + 1 }, () => new Array(p.C).fill(0));
  let postTrace = 0;
  let v = p.initV;
  let iNext = 0; // the dendritic current the next LIF step will use

  function step(preCh) {
    // LIF integrates the dendritic current computed two steps ago
    const I = iNext;
    v += ((p.v_rest - v) + p.R * I) * p.dt / p.tau;
    const postSpike = v >= p.threshold ? 1 : 0;
    if (postSpike) v = p.v_reset;

    // axon delay: at this step the catcher sees the spike from `delay` steps ago
    history.pop();
    history.unshift(preCh.slice());
    for (let c = 0; c < p.C; c++) {
      for (let tap = 0; tap < p.K; tap++) {
        arrivals[c * p.K + tap] = history[tap * p.step][c];
      }
    }

    // SimpleDendriticInput of THIS step: the previous step's caught spikes with
    // the weights before this step's STDP; the LIF will use it next step.
    let sum = 0;
    for (let i = 0; i < N; i++) if (prevArrivals[i]) sum += weights[i];
    iNext = p.current_coef * sum;

    postTrace = postTrace + postSpike;
    postTrace -= (postTrace / p.tau_s) * p.dt;

    const soft = (w) => (w - p.w_min) * (p.w_max - w);
    const dw = new Array(N).fill(0);
    for (let i = 0; i < N; i++) {
      preTrace[i] = preTrace[i] + arrivals[i];
      preTrace[i] -= (preTrace[i] / p.tau_s) * p.dt;
      dw[i] = preTrace[i] * postSpike * p.a_plus * soft(weights[i])
        - arrivals[i] * postTrace * p.a_minus * soft(weights[i]);
      weights[i] += dw[i];
    }

    const out = { v, postSpike, arrivals: arrivals.slice(), dw };
    prevArrivals = arrivals.slice();
    return out;
  }

  return {
    params: p,
    weights,
    preTrace,
    step,
    v: () => v,
    postTrace: () => postTrace,
  };
}

// Firing pattern: one spike time per channel inside [0, maxT] ms, seeded.
export function makePattern(rng, C, maxT) {
  const t = new Array(C);
  for (let c = 0; c < C; c++) t[c] = Math.floor(rng.next() * (maxT + 1));
  return t;
}

// The pattern's spike for channel c at model time t (one presentation every
// second `period`), 0/1.
export function patternSpikeAt(t, c, { tC, period }) {
  return t % period === tC[c] && Math.floor(t / period) % 2 === 0 ? 1 : 0;
}

// A complete default run: the network plus its Poisson noise + embedded pattern.
// The plate and the tests use this, so the tested driver is the shown one.
export function createDelayRun(cfg = {}) {
  const p = {
    ...DELAY_DEFAULTS, seed: 0, noiseRate: 5, patternOn: true,
    patternPeriod: 100, patternMaxMs: 20, ...cfg,
  };
  const rng = mulberry32(p.seed);
  const tC = makePattern({ next: rng }, p.C, p.patternMaxMs);
  const net = createDelayNetwork(p);
  let t = 0;
  function step() {
    const pre = new Array(p.C);
    for (let c = 0; c < p.C; c++) {
      const noise = rng() < (p.noiseRate * p.dt) / 1000;
      const pat = p.patternOn && patternSpikeAt(t, c, { tC, period: p.patternPeriod }) === 1;
      pre[c] = noise || pat ? 1 : 0;
    }
    const out = net.step(pre);
    t += p.dt;
    return { ...out, pre, t };
  }
  return { params: p, tC, net, step, t: () => t };
}

// The strongest tap (0..K-1) for each channel, from the current weights.
export function bestTapPerChannel(weights, C, K) {
  const best = new Array(C).fill(0);
  for (let c = 0; c < C; c++) {
    let wBest = -Infinity;
    for (let tap = 0; tap < K; tap++) {
      const w = weights[c * K + tap];
      if (w > wBest) { wBest = w; best[c] = tap; }
    }
  }
  return best;
}

// Arrival times (ms) of the strongest tap of each channel: t_c + tap * step.
export function bestArrivals(tC, bestTaps, step) {
  return tC.map((t, c) => t + bestTaps[c] * step);
}

// Mode, population std and the fraction within +-2 ms of the mode of a list of
// arrival times. The common time is the mode (ties: the smallest value).
export function arrivalStats(arrivals, tol = 2) {
  const counts = new Map();
  for (const a of arrivals) counts.set(a, (counts.get(a) || 0) + 1);
  let mode = Infinity, modeCount = -1;
  for (const [a, n] of counts) {
    if (n > modeCount || (n === modeCount && a < mode)) { mode = a; modeCount = n; }
  }
  const mean = arrivals.reduce((s, a) => s + a, 0) / arrivals.length;
  const std = Math.sqrt(arrivals.reduce((s, a) => s + (a - mean) ** 2, 0) / arrivals.length);
  const within = arrivals.filter((a) => Math.abs(a - mode) <= tol).length;
  return { mode, std, within, n: arrivals.length, withinFrac: within / arrivals.length };
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Delay selection from the weights. A channel counts as selected only when its
// strongest tap wins by more than `minMargin` on the ABSOLUTE weight scale
// (near-equal weights would otherwise give a meaningless "best" tap). The
// coincidence count is the selected channels whose arrival is within `tol` ms
// of the common (modal) arrival. Also returns the mean selected/other weight.
export function selectedTapStats(weights, tC, C, K, step, { minMargin = 0.1, tol = 2 } = {}) {
  const taps = bestTapPerChannel(weights, C, K);
  const bestWeights = new Array(C);
  const margins = new Array(C);
  let bestSum = 0;
  for (let c = 0; c < C; c++) {
    const row = weights.slice(c * K, c * K + K);
    const best = row[taps[c]];
    bestWeights[c] = best;
    bestSum += best;
    margins[c] = best - median(row);
  }
  const arrivals = bestArrivals(tC, taps, step);
  const { mode } = arrivalStats(arrivals, tol);
  let count = 0;
  for (let c = 0; c < C; c++) {
    if (margins[c] > minMargin && Math.abs(arrivals[c] - mode) <= tol) count++;
  }
  const otherMean = (weights.reduce((s, w) => s + w, 0) - bestSum) / (C * (K - 1));
  return {
    taps, margins, arrivals, mode, count, n: C,
    selectedMean: bestSum / C,
    otherMean,
  };
}
