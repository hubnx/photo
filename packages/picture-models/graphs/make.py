"""Makes birefnet-lite-512.bin: the background model's steps, arranged anew so that they need a fifth of the memory.

As published the model samples 49 points around each of 128 × 128 places in one go: five tensors of 98 MB at a time, and
twice that on a processor, which counts in 32 bits. That is 2.1 GB in all, more than a phone with 4 GB gives a page. Here

- what depends on nothing but the picture's fixed size is worked out once and for all (onnxslim),
- a deformable convolution works through a few rows at a time, and
- where long lists of layers were joined to be weighed, each part is weighed before the next is made.

The weights are the model's own, read from its own file at the places noted here: a browser downloads that file as before.
Rounding apart the answers are the same, as the last lines printed here show for one made-up picture.

    pip install onnx==1.24.0 onnxruntime==1.32.0 onnxslim==0.1.101
    python make.py model_fp16.onnx birefnet-lite-512.bin
"""
import gzip
import hashlib
import sys

import numpy as np
import onnx
import onnxruntime
import onnxslim
from onnx import TensorProto, helper, numpy_helper

ROOM = 8 * 2**20  # the most a tensor inside a deformable convolution may take, in 16 bits
OUTSIDE = 256  # a weight of this many bytes or more is read from the model's own file

half, long = np.float16, np.int64


class Graph:
    """The folded graph, and the steps that take the place of some of its own: whoever makes an output last counts."""

    def __init__(self, model):
        self.model = model
        graph = onnx.shape_inference.infer_shapes(model).graph
        self.inputs, self.outputs = list(graph.input), list(graph.output)
        self.shape = {v.name: [d.dim_value for d in v.type.tensor_type.shape.dim]
                      for v in [*graph.value_info, *graph.input, *graph.output]}
        self.steps = list(graph.node)
        self.named = {step.name: step for step in self.steps}
        self.maker = {name: step for step in self.steps for name in step.output}
        self.weights = {tensor.name: tensor for tensor in graph.initializer}

    def value(self, name):
        return numpy_helper.to_array(self.weights[name])

    def constant(self, values, kind):
        array = np.asarray(values, kind)
        name = 'c/' + hashlib.sha256(f'{array.dtype}{array.shape}'.encode() + array.tobytes()).hexdigest()[:12]
        self.weights[name] = numpy_helper.from_array(array, name)
        return name

    def step(self, kind, inputs, output, **attributes):
        """Adds a step, named after its one output."""
        self.maker[output] = helper.make_node(kind, inputs, [output], name=output, **attributes)
        return output

    def reshape(self, tensor, shape, output):
        return self.step('Reshape', [tensor, self.constant(shape, long)], output)

    def cut(self, tensor, start, end, axis, output):
        return self.step('Slice', [tensor, *(self.constant([n], long) for n in (start, end, axis))], output)

    def finished(self):
        """A model of the steps the output still needs, each after the ones it needs itself."""
        order, seen, waiting = [], set(), [(self.maker[output.name], False) for output in self.outputs]
        while waiting:
            step, is_ready = waiting.pop()
            if is_ready:
                order.append(step)
            elif step.name not in seen:
                seen.add(step.name)
                waiting.append((step, True))
                waiting.extend((self.maker[name], False) for name in reversed(step.input) if name in self.maker)
        # Numbers for names make the file a third smaller. Weights that are alike get the same one.
        names = {name: name for name in ('', *(tensor.name for tensor in (*self.inputs, *self.outputs)))}
        weights = {}
        for step in order:
            step.name = ''
            for i, name in enumerate(step.input):
                weight = self.weights.get(name)
                key = name if weight is None else (weight.data_type, *weight.dims, self.value(name).tobytes())
                step.input[i] = names.setdefault(key, str(len(names)))
                if weight is not None:
                    weights[step.input[i]] = weight
            step.output[:] = [names.setdefault(name, str(len(names))) for name in step.output]
        for name, weight in weights.items():
            weight.name = name
        graph = helper.make_graph(order, 'background', self.inputs, self.outputs, list(weights.values()))
        return helper.make_model(graph, opset_imports=self.model.opset_import, ir_version=self.model.ir_version)


def attributes(step):
    return {a.name: helper.get_attribute_value(a) for a in step.attribute}


def convolve_by_rows(graph, block):
    """A deformable convolution. Each place of the output, H × W of them, has N = K × K points of its own in the input:
    the places of an ordinary K × K filter, each moved by an offset and multiplied by a strength. A point between pixels is
    the weighted sum of the four around it. The points then lie side by side, K × K a place, under a filter that takes steps
    of K. Every tensor in between has N × H × W × C numbers, so they are made for a few of the H rows at a time."""
    steps = {name.removeprefix(block): step for name, step in graph.named.items() if name.startswith(block)}
    offset, strength, filter_ = steps['offset_conv/Conv'].output[0], steps['Mul'].output[0], steps['Conv']
    pad = graph.maker[steps['GatherND'].input[0]]
    while pad.op_type != 'Pad':  # two blocks of one place may share theirs
        pad = graph.maker[pad.input[0]]
    picture, border = pad.input[0], graph.value(pad.input[1]).tolist()
    (_, two_n, H, W), C, P = graph.shape[offset], graph.shape[picture][1], border[2]
    N = two_n // 2
    K = round(N**0.5)
    height, width = H + 2 * P, W + 2 * P
    places = graph.value(next(name for name in steps['Add'].input if name in graph.weights))
    down, right = places[0, 0, :, 0, :, 0], places[0, 0, :, 1, 0, :]  # the unmoved points' rows, N × H, and columns, N × W

    # What is relied on below, so that another model stops here.
    filtering = attributes(filter_)
    assert filtering['kernel_shape'] == filtering['strides'] == [K, K] and len(filter_.input) == 2
    assert border == [0, 0, P, P, 0, 0, P, P] and P > 0 and graph.shape[strength] == [1, N, H, W] and places.shape == (1, 1, N, 2, H, W)
    assert (places[0, 0, :, 0] == down[:, :, None]).all() and (places[0, 0, :, 1] == right[:, None, :]).all()
    limits = [[graph.value(name).item() for name in step.input[1:]] for step in steps.values() if step.op_type == 'Clip']
    assert limits == [[0, height - 1]] * 4 and height == width

    # The input as one list of pixels, C numbers each, so that one number finds a pixel.
    padded = graph.step('Pad', [picture, pad.input[1]], f'{block}padded', mode='constant')
    pixels = graph.step('Transpose', [padded], f'{block}pixels', perm=[0, 2, 3, 1])
    pixels = graph.reshape(pixels, [height * width, C], f'{block}list')

    rows = H  # halved, so that all pieces are alike: a graphics card then prepares each step once
    while rows > 1 and N * rows * W * C * 2 > ROOM:
        rows //= 2
    assert H % rows == 0
    one, zero, last = (graph.constant(n, half) for n in (1, 0, height - 1))
    pieces = []
    for top in range(0, H, rows):
        at = f'{block}{top}/'
        moves, power = (tensor if rows == H else graph.cut(tensor, top, top + rows, 2, f'{at}{name}')
                        for tensor, name in ((offset, 'offset'), (strength, 'strength')))
        moves = graph.reshape(moves, [N, 2, rows, W], f'{at}moves')
        power = graph.reshape(power, [N, 1, rows, W], f'{at}power')
        pixel, share = {}, {}  # by axis and side: the pixel's row (as its first number in the list) or column; its share
        for axis, unmoved in enumerate((down[:, None, top:top + rows, None], right[:, None, None, :])):
            way = at + ('row' if axis == 0 else 'column')
            move = graph.cut(moves, axis, axis + 1, 1, f'{way}/move')
            point = graph.step('Add', [move, graph.constant(unmoved, half)], f'{way}/point')
            before = graph.step('Floor', [point], f'{way}/before')
            share[axis, 1] = graph.step('Sub', [point, before], f'{way}/share1')
            share[axis, 0] = graph.step('Sub', [one, share[axis, 1]], f'{way}/share0')
            for side, whole in enumerate((before, graph.step('Add', [before, one], f'{way}/after'))):
                inside = graph.step('Clip', [whole, zero, last], f'{way}/inside{side}')
                number = graph.step('Cast', [inside], f'{way}/number{side}', to=TensorProto.INT32)
                if axis == 0:
                    number = graph.step('Mul', [number, graph.constant(width, np.int32)], f'{way}/first{side}')
                pixel[axis, side] = number
        total = None
        for r, c in ((0, 0), (1, 1), (1, 0), (0, 1)):
            corner = f'{at}corner{r}{c}/'
            number = graph.step('Add', [pixel[0, r], pixel[1, c]], f'{corner}sum')
            number = graph.reshape(number, [N, rows, W], f'{corner}number')
            found = graph.step('Gather', [pixels, number], f'{corner}pixel', axis=0)
            weight = graph.step('Mul', [share[0, r], share[1, c]], f'{corner}share')
            weight = graph.step('Mul', [weight, power], f'{corner}strength')
            weight = graph.reshape(weight, [N, rows, W, 1], f'{corner}weight')
            weighed = graph.step('Mul', [found, weight], f'{corner}weighed')
            total = weighed if total is None else graph.step('Add', [total, weighed], f'{corner}total')
        points = graph.reshape(total, [K, K, rows, W, C], f'{at}points')
        points = graph.step('Transpose', [points], f'{at}aside', perm=[4, 2, 0, 3, 1])
        points = graph.reshape(points, [1, C, rows * K, W * K], f'{at}side by side')
        pieces.append(graph.step('Conv', [points, filter_.input[1]], f'{at}out', **filtering))

    while len(pieces) > 1:  # four at a time, since a graphics card's step takes only so many inputs
        pieces = [graph.step('Concat', pieces[i:i + 4], f'{block}joined {len(pieces)}/{i}', axis=2)
                  for i in range(0, len(pieces), 4)]
    graph.step('Identity', pieces, filter_.output[0])


def weigh_in_parts(graph, join, weigh):
    """A 1 × 1 convolution of several tensors joined: the sum of one of each, made one after another."""
    join, weigh = graph.named[join], graph.named[weigh]
    assert list(weigh.input[:1]) == list(join.output) and attributes(join)['axis'] == 1
    assert attributes(weigh)['kernel_shape'] == [1, 1]
    (layers, given), bias = graph.value(weigh.input[1]).shape[:2], list(weigh.input[2:])
    total, start = None, 0
    for i, part in enumerate(join.input):
        out, end = f'{weigh.name}/{i}', start + graph.shape[part][1]
        own = graph.cut(weigh.input[1], start, end, 1, f'{out}/weights')
        scaled = graph.maker.get(part)
        if scaled is not None and scaled.op_type == 'Resize':  # weigh its 96 layers first, then scale the one that is left
            small = graph.step('Conv', [scaled.input[0], own], f'{out}/small', kernel_shape=[1, 1])
            size = graph.constant([1, layers, *graph.shape[part][2:]], long)
            weighed = graph.step('Resize', [small, '', '', size], f'{out}/weighed', **attributes(scaled))
        else:
            weighed = graph.step('Conv', [part, own, *bias], f'{out}/weighed', kernel_shape=[1, 1])
            bias = []  # it counts once
        total = weighed if total is None else graph.step('Add', [total, weighed], f'{out}/total')
        start = end
    assert start == given and not bias
    graph.step('Identity', [total], weigh.output[0])


def leave_weights_out(model, file):
    """Notes in each larger weight's place where the model's own file holds the same bytes."""
    left = 0
    for tensor in model.graph.initializer:
        data = numpy_helper.to_array(tensor).tobytes()
        place = file.find(data) if len(data) >= OUTSIDE else -1
        if place < 0:
            continue
        name, kind, shape = tensor.name, tensor.data_type, list(tensor.dims)
        tensor.Clear()
        tensor.name, tensor.data_type, tensor.data_location = name, kind, TensorProto.EXTERNAL
        tensor.dims.extend(shape)
        for key, value in (('location', 'weights'), ('offset', place), ('length', len(data))):
            tensor.external_data.add(key=key, value=str(value))
        left += len(data)
    return left


def answer(model, file=None):
    """The model's opacities, 0 to 255, for a bright disc on a dark ground."""
    options = onnxruntime.SessionOptions()
    options.log_severity_level = 3
    if file:
        options.add_external_initializers_from_files_in_memory(['weights'], [file], [len(file)])
    session = onnxruntime.InferenceSession(model, options, providers=['CPUExecutionProvider'])
    y, x = np.mgrid[:512, :512]
    disc = np.where(np.hypot(y - 250, x - 270) < 140, 2, -1.5).astype(np.float32)
    out = session.run(None, {session.get_inputs()[0].name: np.broadcast_to(disc, (1, 3, 512, 512))})[-1]
    return 255 / (1 + np.exp(-out.astype(np.float64)))


def main(source, target):
    with open(source, 'rb') as opened:
        file = opened.read()
    graph = Graph(onnxslim.slim(onnx.load_from_string(file), skip_optimizations=['graph_fusion']))
    for block in sorted({name.rsplit('/', 1)[0] + '/' for name, step in graph.named.items() if step.op_type == 'GatherND'}):
        convolve_by_rows(graph, block)
    weigh_in_parts(graph, '/decoder/decoder_block1/dec_att/Concat_1', '/decoder/decoder_block1/dec_att/conv1/Conv')
    weigh_in_parts(graph, '/decoder/Concat_27', '/decoder/conv_out1/conv_out1.0/Conv')
    model = graph.finished()
    outside = leave_weights_out(model, file)
    made = model.SerializeToString()
    packed = gzip.compress(made, 9, mtime=0)
    with open(target, 'wb') as opened:
        opened.write(packed)
    print(f'{source}: SHA-256 {hashlib.sha256(file).hexdigest()}')
    print(f'{len(model.graph.node)} steps, {outside / 1e6:.1f} MB of weights left in that file')
    print(f'{len(made)} bytes, SHA-256 {hashlib.sha256(made).hexdigest()}, {len(packed)} packed')
    before, after = answer(file), answer(made, file)
    print(f'opacities {before.min():.1f} to {before.max():.1f}, at most {np.abs(before - after).max():.2f} apart')


if __name__ == '__main__':
    main(*sys.argv[1:])
