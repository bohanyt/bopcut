# What the models of the cutouts take and give, and the numbers of the follower that its graphs leave to who runs them.
import base64
import collections
import pathlib
import sys

import numpy
import onnx
import torch

folder = pathlib.Path(sys.argv[1])


def shape(value):
    kind = value.type.tensor_type
    return f"{onnx.TensorProto.DataType.Name(kind.elem_type)} {[d.dim_param or d.dim_value for d in kind.shape.dim]}"


for path in sorted(folder.glob("*.onnx")):
    graph = onnx.load(path).graph
    print(f"\n== {path.name}: {len(graph.node)} nodes")
    held = {one.name for one in graph.initializer}
    for value in graph.input:
        if value.name not in held:
            print("  in ", value.name, shape(value))
    for value in graph.output:
        print("  out", value.name, shape(value))
    print("  ", dict(collections.Counter(node.op_type for node in graph.node).most_common()))
    for node in graph.node:
        for given in node.attribute:
            if given.name == "ceil_mode" and given.i:
                print("   ceil", node.op_type, node.name)
    # The first use of each input says what the graph does to it.
    for value in graph.input:
        for node in graph.node:
            if value.name in node.input:
                print("   first", value.name, "->", node.op_type, list(node.input), list(node.output))
                break

state = torch.load(folder / "edgetam.pt", map_location="cpu", weights_only=True)
state = state.get("model", state)
for name, value in state.items():
    if value.numel() <= 1024 and any(part in name for part in ("tpos", "no_mem", "no_obj", "point_embed", "not_a_point", "no_mask")):
        numbers = value.detach().to(torch.float32).numpy()
        print(f"\n{name} {list(value.shape)} from {numbers.min():.5f} to {numbers.max():.5f}")
        print(base64.b64encode(numpy.ascontiguousarray(numbers, dtype="<f4").tobytes()).decode())
