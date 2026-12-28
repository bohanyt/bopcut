"""The table of the words' numbers is in the exported decoder twice: rounded to 8 bits for the words that go
in, and whole for those that come out, which makes the file three times as large. This lets both read the
rounded one.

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
for one in stored.values():
    if np.prod(one.dims) > 10_000_000:
        print(one.name, list(one.dims), onnx.TensorProto.DataType.Name(one.data_type))
large = [one for one in stored.values() if len(one.dims) == 2 and max(one.dims) > 50000]
whole = [one for one in large if one.data_type == onnx.TensorProto.FLOAT]
rounded = [one for one in large if one.name.endswith("_quantized")]
assert whole and rounded, "there are not two tables of words"


def back(one):
    """A rounded table as numbers again, and the names it takes for that."""
    names = [one.name] + [one.name[: -len("_quantized")] + end for end in ("_scale", "_zero_point")]
    step = numpy_helper.to_array(stored[names[1]]).item()
    zero = numpy_helper.to_array(stored[names[2]]).item()
    return (numpy_helper.to_array(one).astype(np.float32) - zero) * step, step, names


for place, table in enumerate(whole):
    numbers = numpy_helper.to_array(table)
    twin = None
    for one in rounded:
        again, step, names = back(one)
        for turned in (False, True):
            same = again.T if turned else again
            if same.shape == numbers.shape and np.abs(same - numbers).max() <= 0.51 * step:
                twin = (names, turned)
    assert twin, f"{table.name} has no rounded table that is the same"
    names, turned = twin
    print(f"{table.name} is read from {names[0]}{', turned' if turned else ''}")
    for level, graph in enumerate(every):
        users = [node for node in graph.node if table.name in node.input]
        if not users:
            continue
        own = f"words_{place}_{level}"
        new = [helper.make_node("DequantizeLinear", names, [f"{own}_back"], name=f"{own}_whole")]
        if turned:
            new.append(helper.make_node("Transpose", [f"{own}_back"], [f"{own}_turned"], name=f"{own}_turn", perm=[1, 0]))
        for node in users:
            for i, name in enumerate(node.input):
                if name == table.name:
                    node.input[i] = new[-1].output[0]
        for at, node in enumerate(new):
            graph.node.insert(at, node)
    for graph in every:
        for one in [one for one in graph.initializer if one.name == table.name]:
            graph.initializer.remove(one)

onnx.save(model, path)
onnx.checker.check_model(path)
