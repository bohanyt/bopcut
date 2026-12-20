import { afterAll, beforeAll, expect, test } from "bun:test";
import { COMPRESSOR_PROCESSOR, DEFAULT_COMPRESSOR } from "./audio-compressor";
import { connectClipAudio } from "./clip-audio-chain";
import { readEq } from "./audio-eq";
import { DYNAMICS_SPECS, defaultDynamics, dynamicsWorkletSettings } from "./audio-dynamics";
import { DEFAULT_REVERB, REVERB_PROCESSOR } from "./audio-reverb";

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
	const chain = connectClipAudio({ context, params: { eqMid2Db: 6 }, destination: destination as never, worklets: true });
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
	const chain = connectClipAudio({ context, params: { compOn: true, compRatio: 6 }, destination: new FakeNode() as never, worklets: true });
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
	const chain = connectClipAudio({ context, params: { compOn: true, compThreshold: -20, compRatio: 4, compKnee: 0, compAutoMakeup: true }, destination: new FakeNode() as never, worklets: true });
	const [node] = FakeWorkletNode.made;
	expect(node.options.processorOptions.settings).toMatchObject({ makeup: 15, autoMakeup: false });
	chain.setCompressor({ ...squeeze, threshold: -24, knee: 0, autoMakeup: true });
	expect(node.port.sent).toEqual([{ settings: { ...squeeze, threshold: -24, knee: 0, makeup: 20, autoMakeup: false } }]);
});

class FakeIIR extends FakeNode {}
class FakeGain extends FakeNode {
	silencedAt: number | null = null;
	gain = {
		value: 1,
		setValueAtTime: (value: number, time: number) => { if (value === 0) this.silencedAt = time; },
		cancelScheduledValues: () => {},
		setTargetAtTime: (value: number) => { this.gain.value = value; },
	};
}
const fullContext = {
	...context,
	createGain: () => new FakeGain(),
	createBiquadFilter: () => new FakeFilter(),
	createIIRFilter: () => new FakeIIR(),
	createAnalyser: () => new FakeNode(),
} as unknown as BaseAudioContext;

test("preview runs the parts in the clip's chain order", () => {
	FakeWorkletNode.made = [];
	const chain = connectClipAudio({
		context: fullContext,
		params: { audioChain: "fx,comp,eq", audioEffect: "muffled", compOn: true, compRatio: 6, eqMid2Db: 6 },
		destination: new FakeNode() as never,
		worklets: true,
	});
	const nodes = path(chain.input as unknown as FakeNode);
	const effect = nodes.findIndex((node) => node instanceof FakeIIR);
	const compressor = nodes.indexOf(FakeWorkletNode.made[0] as never);
	const eq = nodes.findIndex((node) => node instanceof FakeFilter);
	expect(effect).toBeGreaterThanOrEqual(0);
	expect(effect).toBeLessThan(compressor);
	expect(compressor).toBeLessThan(eq);
});

test("an equalizer turned on while playing joins in its place in the chain", () => {
	FakeWorkletNode.made = [];
	const chain = connectClipAudio({
		context: fullContext,
		params: { audioChain: "comp,eq", compOn: true, compRatio: 6 },
		destination: new FakeNode() as never,
		worklets: true,
	});
	expect(path(chain.input as unknown as FakeNode).some((node) => node instanceof FakeFilter)).toBe(false);
	chain.setEq({ ...readEq({ eqMid2Db: 6 }) });
	const nodes = path(chain.input as unknown as FakeNode);
	expect(nodes.indexOf(FakeWorkletNode.made[0] as never)).toBeLessThan(nodes.findIndex((node) => node instanceof FakeFilter));
});

test("bypassed, the dry sound fades in and the effects out; they keep running, so coming back is in step", () => {
	FakeWorkletNode.made = [];
	const destination = new FakeNode();
	const chain = connectClipAudio({ context: fullContext, params: { compOn: true, compRatio: 6, eqMid2Db: 6 }, destination: destination as never, worklets: true });
	const input = chain.input as unknown as FakeNode;
	const output = path(input).at(-2) as unknown as FakeGain;
	expect(input.outputs).toHaveLength(1);
	chain.setBypass(true);
	// Through the effects to `wet`, and straight to `dry`; both into the output.
	const effects = path(input);
	const wet = effects.at(-3) as unknown as FakeGain;
	const dry = input.outputs[1] as unknown as FakeGain;
	expect(effects.includes(FakeWorkletNode.made[0] as never)).toBe(true);
	expect(effects.at(-2)).toBe(output as never);
	expect(dry.outputs[0]).toBe(output as never);
	expect([dry.gain.value, wet.gain.value]).toEqual([1, 0]);
	// A part changed while bypassed keeps both paths.
	chain.setEq(readEq({ eqMid2Db: -3 }));
	expect(input.outputs[1]).toBe(dry as never);
	chain.setBypass(false);
	expect([dry.gain.value, wet.gain.value]).toEqual([0, 1]);
	chain.setBypass(false);
	expect([dry.gain.value, wet.gain.value]).toEqual([0, 1]);
});

test("the clip's end silences the whole chain, so an echo stops there wherever it sits", () => {
	const chain = connectClipAudio({ context: fullContext, params: { audioChain: "fx,eq", audioEffect: "muffled", eqMid2Db: 6 }, destination: new FakeNode() as never });
	chain.end(3.5);
	const nodes = path(chain.input as unknown as FakeNode);
	const output = nodes.at(-2) as unknown as FakeGain;
	expect(output.silencedAt).toBe(3.5);
});

test("with a reverb the clip goes silent once that has faded, also when its length changes while it plays", () => {
	FakeWorkletNode.made = [];
	const params = { audioChain: "rev,limit", revOn: true, revDecay: 2, revPreDelay: 50, limitOn: true };
	const chain = connectClipAudio({ context: fullContext, params, destination: new FakeNode() as never, worklets: true });
	const nodes = path(chain.input as unknown as FakeNode) as unknown as FakeWorkletNode[];
	const output = nodes.at(-2) as unknown as FakeGain;
	expect(nodes.slice(0, 2).map((node) => node.name)).toEqual([REVERB_PROCESSOR, DYNAMICS_SPECS.limit.processor]);
	chain.end(3.5);
	expect(output.silencedAt).toBeCloseTo(5.7, 9);
	chain.setReverb({ ...DEFAULT_REVERB, on: true, decay: 1, preDelay: 0 });
	expect(output.silencedAt).toBeCloseTo(4.65, 9);
	chain.setReverb({ ...DEFAULT_REVERB, on: false, decay: 1, preDelay: 0 });
	expect(output.silencedAt).toBe(3.5);
	// Its end is past already: it fades from now on.
	chain.end(0);
	chain.setReverb({ ...DEFAULT_REVERB, on: true, decay: 3 });
	expect(output.silencedAt).toBeCloseTo(3.16, 9);
	expect(output.gain.value).toBe(1);
	chain.setReverb({ ...DEFAULT_REVERB, on: false });
	expect(output.gain.value).toBe(0);
	chain.dispose();
	expect(nodes[0].port.sent.at(-1)).toEqual({ stop: true });

	// Where preview cannot run it, the clip ends at its end.
	const without = connectClipAudio({ context: fullContext, params, destination: new FakeNode() as never });
	without.end(3.5);
	expect((path(without.input as unknown as FakeNode).at(-2) as unknown as FakeGain).silencedAt).toBe(3.5);
});

test("a gate, de-esser and limiter join in the chain's order the first time each is on, and meter while read", () => {
	FakeWorkletNode.made = [];
	const destination = new FakeNode();
	const chain = connectClipAudio({
		context,
		params: { audioChain: "limit,gate", limitOn: true, gateOn: true, gateReduction: 0 },
		destination: destination as never,
		worklets: true,
	});
	// The gate turns down by 0 dB: it does nothing yet, so only the limiter is there.
	expect(FakeWorkletNode.made.map((node) => node.name)).toEqual([DYNAMICS_SPECS.limit.processor]);
	const limiter = FakeWorkletNode.made[0];
	expect(limiter.options.processorOptions.settings).toEqual({ active: true, values: [-1, 50] });

	const gate = { ...defaultDynamics("gate"), on: true };
	chain.setDynamics("gate", gate);
	const gateNode = FakeWorkletNode.made[1];
	expect(gateNode.name).toBe(DYNAMICS_SPECS.gate.processor);
	// input → limiter → gate → the chain's output → the mix, as the clip's chain says.
	const nodes = path(chain.input as unknown as FakeNode);
	expect(nodes.slice(0, 2)).toEqual([limiter, gateNode] as never);
	expect(nodes.at(-1)).toBe(destination);

	// The same settings send nothing; a change is sent once; off keeps the node, passing the sound through.
	chain.setDynamics("gate", { ...gate });
	expect(gateNode.port.sent).toEqual([]);
	chain.setDynamics("gate", { ...gate, on: false });
	expect(gateNode.port.sent).toEqual([{ settings: dynamicsWorkletSettings("gate", { ...gate, on: false }) }]);

	expect(chain.dynamicsReading("gate")).toBeNull();
	expect(gateNode.port.sent.at(-1)).toEqual({ meter: true });
	gateNode.port.onmessage?.({ data: { reduction: -24, level: -50 } });
	expect(chain.dynamicsReading("gate")).toEqual({ reduction: -24, level: -50 });
	expect(chain.dynamicsReading("deess")).toBeNull();

	chain.dispose();
	expect(limiter.port.sent.at(-1)).toEqual({ stop: true });
	expect(gateNode.port.sent.at(-1)).toEqual({ stop: true });
});

test("without the worklet module, a gate, de-esser or limiter is not played in preview", () => {
	FakeWorkletNode.made = [];
	const chain = connectClipAudio({ context, params: { gateOn: true, deessOn: true, limitOn: true }, destination: new FakeNode() as never });
	expect(FakeWorkletNode.made).toHaveLength(0);
	expect(chain.dynamicsReading("limit")).toBeNull();
});
