"""Golden data for the delay-STDP plate (site/assets/js/models/delay-stdp.js).

A small, fully scripted CoNeX network: C input channels, K axonal-delay taps per
channel, one post LIF with SimpleSTDP and soft bounds. The input spikes are
scripted here (no RNG), so the browser model can replay the exact same scenario.

The delay machinery is the real library:
  conex/behaviors/synapses/specs.py:45-105   DelayInitializer -> synapse.src_delay
  conex/behaviors/neurons/axon.py:16,41,46   NeuronAxon(max_delay=D+1) ring buffer
  conex/behaviors/synapses/specs.py:296-308  PreSpikeCatcher -> axon.get_spike(src, src_delay)

Writes site/tests/golden/delay_stdp.json.
"""

import json
import os
import sys

import torch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

from pymonntorch import Network, NeuronGroup, SynapseGroup

from conex.behaviors.neurons import NeuronAxon
from conex.behaviors.synapses import (
    DelayInitializer,
    PostSpikeCatcher,
    PostTrace,
    PreSpikeCatcher,
    PreTrace,
    SimpleDendriticInput,
    SimpleSTDP,
    SynapseInit,
    WeightInitializer,
)
from conex.behaviors.neurons import (
    Fire,
    LIF,
    SimpleDendriteComputation,
    SimpleDendriteStructure,
)
from conex.behaviors.network import TimeResolution

OUT = os.path.join(
    os.path.dirname(__file__), "..", "..", "site", "tests", "golden", "delay_stdp.json"
)

C, K, STEP = 8, 8, 1          # channels, delay taps, ms between taps
N = C * K
MAXD = (K - 1) * STEP + 1      # largest delay is (K-1)*STEP; buffer needs D+1
STEPS = 200                    # ms of model time
PERIOD = 40                    # ms between pattern onsets

PARAMS = {
    "C": C, "K": K, "step_ms": STEP, "dt": 1.0, "steps": STEPS,
    # the plate's learning rates; current_coef is raised only so this small
    # 8-channel network crosses threshold (the plate uses 4 with 20 channels)
    "w0": 0.5, "a_plus": 0.1, "a_minus": 0.2,
    "tau_s": 10.0, "current_coef": 20.0,
    "w_min": 0.0, "w_max": 1.0,
    "R": 1.0, "tau": 10.0, "threshold": -50.0, "v_reset": -65.0,
    "v_rest": -65.0, "init_v": -65.0,
}

T_C = [0, 1, 2, 3, 4, 5, 6, 7]  # pattern emission time of each channel


def pre_spike_table():
    """T x C list of 0/1: the pattern on even 40 ms periods, scripted noise."""
    table = [[0] * C for _ in range(STEPS)]
    for t in range(STEPS):
        if (t // PERIOD) % 2 == 0:          # pattern presentation
            for c in range(C):
                if t % PERIOD == T_C[c]:
                    table[t][c] = 1
        # fixed "noise" spikes in the quiet periods (exercise depression/decay)
        for c in range(C):
            if t in (20 + c, 60 + c, 100 + c, 140 + c):
                table[t][c] = 1
    return table


def v(tensor):
    return [float(x) for x in tensor.reshape(-1)]


def main():
    torch.manual_seed(0)
    net = Network(synapse_mode="SxD", dtype=torch.float64, device="cpu")
    net.add_behavior(1, TimeResolution(dt=PARAMS["dt"]))

    # neuron i = channel i // K, tap (i % K); the K copies of a channel carry
    # the same spike train and differ only by their axonal delay.
    pre = NeuronGroup(size=N, net=net, tag="pre", behavior=[NeuronAxon(max_delay=MAXD)])
    post = NeuronGroup(
        size=1, net=net, tag="post",
        behavior=[
            SimpleDendriteStructure(),
            SimpleDendriteComputation(),
            LIF(R=PARAMS["R"], threshold=PARAMS["threshold"], tau=PARAMS["tau"],
                v_reset=PARAMS["v_reset"], v_rest=PARAMS["v_rest"],
                init_v=PARAMS["init_v"]),
            Fire(),
            NeuronAxon(),
        ],
    )
    delays = torch.arange(K).repeat(C) * STEP
    syn = SynapseGroup(
        net=net, src=pre, dst=post, tag="Proximal",
        behavior=[
            SynapseInit(),
            WeightInitializer(mode=PARAMS["w0"], density=1.0),
            DelayInitializer(delays=delays),
            SimpleDendriticInput(current_coef=PARAMS["current_coef"]),
            PreSpikeCatcher(),
            PostSpikeCatcher(),
            PreTrace(tau_s=PARAMS["tau_s"]),
            PostTrace(tau_s=PARAMS["tau_s"]),
            SimpleSTDP(a_plus=PARAMS["a_plus"], a_minus=PARAMS["a_minus"],
                       w_min=PARAMS["w_min"], w_max=PARAMS["w_max"],
                       positive_bound="soft_bound", negative_bound="soft_bound"),
        ],
    )
    net.initialize(info=False)
    syn = net.SynapseGroups[0]

    table = pre_spike_table()
    rec = {"weights": [], "pre_trace": [], "post_trace": [], "v": [], "post_spikes": []}
    for t in range(STEPS):
        ch = table[t]
        pre.spikes = torch.tensor([ch[i // K] for i in range(N)], dtype=torch.bool)
        net.simulate_iteration()
        rec["weights"].append(v(syn.weights))
        rec["pre_trace"].append(v(syn.pre_trace))
        rec["post_trace"].append(v(syn.post_trace))
        rec["v"].append(float(post.v.item()))
        rec["post_spikes"].append(int(bool(post.spikes.item())))

    out = {
        "params": PARAMS,
        "t_c": T_C,
        "delays_ms": [int(x) for x in delays],
        "pre_spikes": table,
        "weights": rec["weights"],
        "pre_trace": rec["pre_trace"],
        "post_trace": rec["post_trace"],
        "v": rec["v"],
        "post_spikes": rec["post_spikes"],
        "final_weights": rec["weights"][-1],
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(out, f)
    print("post spikes:", sum(rec["post_spikes"]), "of", STEPS)
    print("weights final min/max:", min(out["final_weights"]), max(out["final_weights"]))
    print("wrote", os.path.normpath(OUT))


if __name__ == "__main__":
    main()
