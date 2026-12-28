"""The table of the words' numbers is in the exported decoder twice: rounded to 8 bits for the end, and
whole for the start, which makes the file three times as large. This lets the start read the rounded one.

    python share.py DECODER.onnx        (changes the file)
"""
import sys

import numpy as np
import onnx
from onnx import AttributeProto, helper, numpy_helper

path = sys.argv[1]
model = onnx.load(path)


def graphs(graph):
    yield graph
    for node in graph.node:
        for attribute in node.attribute:
            if attribute.type == AttributeProto.GRAPH:
                yield from graphs(attribute.g)


every = list(graphs(model.graph))
stored = {one.name: one for graph in every for one in graph.initializer}
gathers = [(graph, node) for graph in every for node in graph.node if node.op_type == "Gather" and len(stored[node.input[0]].dims if node.input[0] in stored else []) == 2]
tables = {node.input[0] for _, node in gathers if stored[node.input[0]].dims[0] > 50000}
assert tables, "there is no table of words"

for name in sorted(tables):
    whole = numpy_helper.to_array(stored[name])
    assert whole.dtype == np.float32, f"{name} is {whole.dtype} already"
    # The rounded one lies the other way round, and is the only one of its shape.
    found = [one for one in stored.values() if tuple(one.dims) == whole.shape[::-1] and one.name.endswith("_quantized")]
    assert len(found) == 1, [one.name for one in found]
    rounded = found[0].name
    scale, zero = (rounded[: -len("_quantized")] + end for end in ("_scale", "_zero_point"))
    step = numpy_helper.to_array(stored[scale]).item()
    back = (numpy_helper.to_array(found[0]).astype(np.float32) - numpy_helper.to_array(stored[zero]).item()) * step
    off = np.abs(back.T - whole).max()
    assert off <= 0.51 * step, f"{rounded} is not the same table: {off} off, a step is {step}"
    print(f"{name} is read from {rounded}, at most {off:.5f} off")
    for place, (graph, node) in enumerate(gathers):
        if node.input[0] != name:
            continue
        own = f"words_{place}"
        at = list(graph.node).index(node)
        end = node.output[0]
        new = [
            helper.make_node("Gather", [rounded, node.input[1]], [f"{own}_picked"], name=f"{own}_pick", axis=1),
            # [numbers, texts, words] to [texts, words, numbers]
            helper.make_node("Transpose", [f"{own}_picked"], [f"{own}_turned"], name=f"{own}_turn", perm=[1, 2, 0]),
            helper.make_node("DequantizeLinear", [f"{own}_turned", scale, zero], [end], name=f"{own}_back"),
        ]
        graph.node.remove(node)
        for more, one in enumerate(new):
            graph.node.insert(at + more, one)
    for graph in every:
        assert not any(name in node.input for node in graph.node), f"{name} is still read"
        for one in [one for one in graph.initializer if one.name == name]:
            graph.initializer.remove(one)

onnx.save(model, path)
onnx.checker.check_model(path)
