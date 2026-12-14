import { afterAll, beforeAll, expect, test } from "bun:test";
import { COMPRESSOR_PROCESSOR, DEFAULT_COMPRESSOR } from "./audio-compressor";
import { connectClipAudio } from "./clip-audio-chain";

class FakeNode {
	outputs: FakeNode[] = [];
	connect(node: FakeNode) { this.outputs.push(node); return node; }
	disconnect() { this.outputs = []; }
}
class FakeParam {
	value = 0;
	cancelScheduledValues() {}
	setTargetAtTime(value: number) { this.value = value; }
}
class FakeFilter extends FakeNode {
	type = "peaking";
	frequency = new FakeParam();
	Q = new FakeParam();
	gain = new FakeParam();
}
class FakePort {
	sent: unknown[] = [];
	onmessage: ((event: { data: unknown }) => void) | null = null;
	postMessage(data: unknown) { this.sent.push(data); }
}
class FakeWorkletNode extends FakeNode {
	static made: FakeWorkletNode[] = [];
	port = new FakePort();
	constructor(public context: unknown, public name: string, public options: { processorOptions: { settings: unknown } }) {
		super();
		FakeWorkletNode.made.push(this);
	}
}

const context = {
	sampleRate: 48_000,
	currentTime: 0,
	createGain: () => new FakeNode(),
	createBiquadFilter: () => new FakeFilter(),
	createAnalyser: () => new FakeNode(),
} as unknown as BaseAudioContext;
const original = Object.getOwnPropertyDescriptor(globalThis, "AudioWorkletNode");

beforeAll(() => {
	Object.defineProperty(globalThis, "AudioWorkletNode", { configurable: true, writable: true, value: FakeWorkletNode });
});
afterAll(() => {
	if (original) Object.defineProperty(globalThis, "AudioWorkletNode", original);
	else delete (globalThis as Record<string, unknown>).AudioWorkletNode;
});

/** The nodes the sound passes through from `node`, in order. */
function path(node: FakeNode): FakeNode[] {
	const out: FakeNode[] = [];
	for (let at = node.outputs[0]; at; at = at.outputs[0]) out.push(at);
	return out;
}

const squeeze = { ...DEFAULT_COMPRESSOR, on: true, threshold: -24, ratio: 6 };

test("a clip's compressor joins the chain the first time it is on, after the equalizer", () => {
	FakeWorkletNode.made = [];
	const destination = new FakeNode();
	const chain = connectClipAudio({ context, params: { eqMid2Db: 6 }, destination: destination as never, compressor: true });
	const input = chain.input as unknown as FakeNode;
	expect(path(input).filter((node) => node instanceof FakeFilter).length).toBeGreaterThan(0);
	expect(FakeWorkletNode.made).toHaveLength(0);
	// Off, or without the worklet module: nothing joins.
	chain.setCompressor({ ...squeeze, on: false });
	expect(FakeWorkletNode.made).toHaveLength(0);

	chain.setCompressor(squeeze);
	const [node] = FakeWorkletNode.made;
	expect(node.name).toBe(COMPRESSOR_PROCESSOR);
	// Its first settings come with it, so the first sample is already compressed.
	expect(node.options.processorOptions.settings).toEqual(squeeze);
	// input → the equalizer's filters → compressor → the chain's output → the mix.
	const nodes = path(input);
	expect(nodes.indexOf(node as never)).toBe(nodes.length - 3);
	expect(nodes.at(-1)).toBe(destination);
	expect(nodes.slice(0, -3).every((filter) => filter instanceof FakeFilter)).toBe(true);

	// The same settings again send nothing; a change sends them once; off keeps the node, passing the sound through.
	chain.setCompressor({ ...squeeze });
	expect(node.port.sent).toEqual([]);
	chain.setCompressor({ ...squeeze, ratio: 8 });
	chain.setCompressor({ ...squeeze, on: false });
	expect(node.port.sent).toEqual([{ settings: { ...squeeze, ratio: 8 } }, { settings: { ...squeeze, on: false } }]);
	expect(FakeWorkletNode.made).toHaveLength(1);

	chain.dispose();
	expect(node.port.sent.at(-1)).toEqual({ stop: true });
	expect(node.outputs).toEqual([]);
});

test("a context without the worklet module plays the clip without a compressor", () => {
	FakeWorkletNode.made = [];
	const destination = new FakeNode();
	const chain = connectClipAudio({ context, params: { compOn: true, compRatio: 6 }, destination: destination as never });
	expect(FakeWorkletNode.made).toHaveLength(0);
	const nodes = path(chain.input as unknown as FakeNode);
	expect(nodes).toHaveLength(2);
	expect(nodes[1]).toBe(destination);
	expect(chain.compressorReading()).toBeNull();
});

test("the meter runs only while it is read", async () => {
	FakeWorkletNode.made = [];
	const chain = connectClipAudio({ context, params: { compOn: true, compRatio: 6 }, destination: new FakeNode() as never, compressor: true });
	const [node] = FakeWorkletNode.made;
	expect(node.port.sent).toEqual([]);
	expect(chain.compressorReading()).toBeNull();
	expect(node.port.sent).toEqual([{ meter: true }]);
	node.port.onmessage?.({ data: { reduction: -4, level: -10 } });
	expect(chain.compressorReading()).toEqual({ reduction: -4, level: -10 });
	expect(node.port.sent).toEqual([{ meter: true }]);
	// Unread for a while, the next reading turns it off.
	await new Promise((resolve) => setTimeout(resolve, 520));
	node.port.onmessage?.({ data: { reduction: -2, level: -12 } });
	expect(node.port.sent).toEqual([{ meter: true }, { meter: false }]);
	chain.compressorReading();
	expect(node.port.sent.at(-1)).toEqual({ meter: true });
});

test("auto make-up reaches the worklet as the gain it chose", () => {
	FakeWorkletNode.made = [];
	const chain = connectClipAudio({ context, params: { compOn: true, compThreshold: -20, compRatio: 4, compKnee: 0, compAutoMakeup: true }, destination: new FakeNode() as never, compressor: true });
	const [node] = FakeWorkletNode.made;
	expect(node.options.processorOptions.settings).toMatchObject({ makeup: 15, autoMakeup: false });
	chain.setCompressor({ ...squeeze, threshold: -24, knee: 0, autoMakeup: true });
	expect(node.port.sent).toEqual([{ settings: { ...squeeze, threshold: -24, knee: 0, makeup: 20, autoMakeup: false } }]);
});
