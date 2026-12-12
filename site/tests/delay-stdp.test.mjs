// Tests for site/assets/js/models/delay-stdp.js, the browser model of the
// syn-delay-stdp plate. The golden numbers come from the real CoNeX classes
// (scripts/site/golden_delay_stdp.py): C=8 channels x K=8 delay taps onto one
// post LIF with SimpleSTDP, 200 scripted steps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  createDelayNetwork,
  createDelayRun,
  bestTapPerChannel,
  bestArrivals,
  arrivalStats,
  selectedTapStats,
} from '../assets/js/models/delay-stdp.js';

const here = dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(readFileSync(join(here, 'golden', 'delay_stdp.json'), 'utf8'));

function netFromParams(p) {
  return createDelayNetwork({
    C: p.C, K: p.K, step: p.step_ms, dt: p.dt,
    w0: p.w0, a_plus: p.a_plus, a_minus: p.a_minus, tau_s: p.tau_s,
    w_min: p.w_min, w_max: p.w_max, current_coef: p.current_coef,
    R: p.R, tau: p.tau, threshold: p.threshold,
    v_reset: p.v_reset, v_rest: p.v_rest, initV: p.init_v,
  });
}

test('golden: the JS model replays the real CoNeX network within 1e-6', () => {
  const p = golden.params;
  const net = netFromParams(p);
  for (let t = 0; t < p.steps; t++) {
    const out = net.step(golden.pre_spikes[t]);
    assert.equal(out.postSpike, golden.post_spikes[t], `post spike mismatch at step ${t}`);
    assert.ok(Math.abs(out.v - golden.v[t]) <= 1e-6, `v mismatch at step ${t}: ${out.v} vs ${golden.v[t]}`);
    assert.ok(Math.abs(net.postTrace() - golden.post_trace[t][0]) <= 1e-6,
      `post_trace mismatch at step ${t}`);
    for (let i = 0; i < net.weights.length; i++) {
      assert.ok(Math.abs(net.weights[i] - golden.weights[t][i]) <= 1e-6,
        `weight ${i} mismatch at step ${t}: ${net.weights[i]} vs ${golden.weights[t][i]}`);
      assert.ok(Math.abs(net.preTrace[i] - golden.pre_trace[t][i]) <= 1e-6,
        `pre_trace ${i} mismatch at step ${t}`);
    }
  }
});

test('golden: the final weight vector matches (1e-6)', () => {
  const p = golden.params;
  const net = netFromParams(p);
  for (let t = 0; t < p.steps; t++) net.step(golden.pre_spikes[t]);
  for (let i = 0; i < net.weights.length; i++) {
    assert.ok(Math.abs(net.weights[i] - golden.final_weights[i]) <= 1e-6,
      `final weight ${i} differs: ${net.weights[i]} vs ${golden.final_weights[i]}`);
  }
});

test('default run: 0 coincidences at t=0, 18+ after 8000 steps, with a clear weight separation', () => {
  const run = createDelayRun({ C: 20, K: 11, step: 2, w0: 0.5, noiseRate: 5, seed: 0 });
  const t0 = selectedTapStats(run.net.weights, run.tC, 20, 11, 2);
  assert.equal(t0.count, 0, 'equal weights must not count as a selected tap');
  assert.equal(t0.selectedMean, 0.5);
  assert.equal(t0.otherMean, 0.5);
  let postSpikes = 0;
  for (let t = 0; t < 8000; t++) if (run.step().postSpike) postSpikes++;
  assert.ok(postSpikes >= 10, `only ${postSpikes} post spikes: the pattern never drove the neuron`);
  const s = selectedTapStats(run.net.weights, run.tC, 20, 11, 2);
  assert.ok(s.count >= 18, `only ${s.count}/20 channels select a clearly winning tap within 2 ms`);
  assert.ok(s.selectedMean > 0.7, `selected taps only reached ${s.selectedMean.toFixed(2)}`);
  assert.ok(s.otherMean < 0.4, `the other taps stayed at ${s.otherMean.toFixed(2)}`);
  assert.ok(s.margins.some((m) => m > 0.1), 'no channel has a clear winner');
});

test('w0 = 0.25 does not bootstrap: no post spike, so STDP cannot learn', () => {
  const run = createDelayRun({ C: 20, K: 11, step: 2, w0: 0.25, noiseRate: 5, seed: 0 });
  let postSpikes = 0;
  for (let t = 0; t < 4000; t++) if (run.step().postSpike) postSpikes++;
  assert.equal(postSpikes, 0, 'the weak initial drive must leave the post neuron silent');
  // no post spike means no weight update (both STDP terms need a post spike)
  for (const w of run.net.weights) assert.equal(w, 0.25);
  const taps = bestTapPerChannel(run.net.weights, run.net.params.C, run.net.params.K);
  assert.deepEqual(taps, new Array(20).fill(0), 'flat weights keep the first (zero) tap');
});

test('arrivalStats: population std, mode and the within-2 ms count', () => {
  const st = arrivalStats([10, 10, 11, 10, 13]);
  assert.equal(st.mode, 10);
  assert.equal(st.n, 5);
  assert.equal(st.within, 4); // 13 is 3 ms away
  assert.ok(st.withinFrac > 0.79 && st.withinFrac < 0.81);
  // ties go to the smaller arrival time
  assert.equal(arrivalStats([5, 6]).mode, 5);
});

test('selectedTapStats needs a clear winner: equal or near-equal taps count 0', () => {
  const flat = selectedTapStats(new Array(6).fill(0.5), [0, 2], 2, 3, 1);
  assert.equal(flat.count, 0);
  assert.deepEqual(flat.margins.map((m) => Math.round(m * 1e6) / 1e6), [0, 0]);
  // a 0.01 winner is noise, not selection
  const near = selectedTapStats([0.51, 0.5, 0.5, 0.5, 0.5, 0.51], [0, 2], 2, 3, 1);
  assert.equal(near.count, 0);
  // both channels align at 2 ms (t_c=0 + tap 2; t_c=2 + tap 0), with a 0.8 margin
  const clear = selectedTapStats([0.1, 0.1, 0.9, 0.9, 0.1, 0.1], [0, 2], 2, 3, 1);
  assert.equal(clear.count, 2);
  assert.equal(clear.mode, 2);
  assert.ok(Math.abs(clear.selectedMean - 0.9) < 1e-12);
  assert.ok(Math.abs(clear.otherMean - 0.1) < 1e-12);
});
