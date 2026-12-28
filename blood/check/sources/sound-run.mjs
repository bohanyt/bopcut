// Mixes the made-up sounds in Chrome and measures the result against what the points promise.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh> PACKAGES=<node_modules> node sound-run.mjs

import { open, serve, tally } from "./lib.mjs";

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("sound.html");
const AMP = 0.125;
const RMS = AMP / Math.SQRT2;
const db = (ratio) => 20 * Math.log10(ratio);
try {
	const offline = (c) => tab.evaluate((x) => window.check.offline(x), c);
	const tone = (points, more = {}) => ({ clip: "c1", name: "tone.wav", amp: AMP, points, ...more });
	const whole = { kind: "tones", from: 0, to: 2 };

	// Each of these promises a tone: the mix must be that tone, sample by sample.
	const plain = [
		["a tone as it is", [tone([[0, 1, 0], [2, 1, 2]])], 3e-4],
		["a sound that starts later, from the middle of its file", [tone([[0.5, 1, 1], [2, 1, 2.5]])], 3e-4],
		["a fade in and a fade down", [tone([[0, 0, 0], [1, 1, 1], [2, 0.25, 2]])], 3e-4],
		["twice as fast", [tone([[0, 1, 0], [2, 1, 4]])], 2e-3],
		["half as fast", [tone([[0, 1, 0], [2, 1, 1]])], 2e-3],
		["backwards", [tone([[0, 1, 2], [2, 1, 0]])], 2e-3],
		["a speed that changes", [tone([[0, 1, 0], [1, 1, 0.5], [2, 1, 2.5]])], 2e-3],
		["a file of 44,100 samples a second", [{ ...tone([[0, 1, 0], [2, 1, 2]]), name: "tone44.wav" }], 2e-3],
		["two sounds at once", [tone([[0, 0.5, 0], [2, 0.5, 2]]), { ...tone([[0.25, 0.5, 1], [2, 1, 2.75]]), clip: "c2" }], 4e-4],
	];
	for (const [name, sounds, most] of plain) {
		const out = await offline({ sounds, from: 0, to: 2, measures: [whole] });
		t.check(out.frames === 96000 && out.measures[0] <= most && out.notes.length === 0, name, `${out.frames} samples, at most ${out.measures[0].toExponential(1)} from the tone it should be (${most} allowed), ${out.ms} ms ${out.notes.join(" ")}`);
	}
	const left = await offline({ sounds: [{ clip: "c1", name: "left.wav", amp: 0.25, points: [[0, 1, 0], [1.5, 1, 1.5]] }], from: 0, to: 1.5, measures: [{ kind: "tones", from: 0, to: 1.5, leftOnly: true }, { kind: "peak", from: 0, to: 1.5, right: true }] });
	t.check(left.measures[0] < 3e-4 && left.measures[1] === 0, "a sound on the left stays on the left", `left ${left.measures[0].toExponential(1)} off, right at most ${left.measures[1]}`);

	// Clicks say where in time a file lands: every half second, to the sample for plain samples.
	const clicks = (name) => offline({ sounds: [{ clip: "c1", name, points: [[0.25, 1, 0], [2.25, 1, 2]] }], from: 0, to: 2.5, measures: [{ kind: "clicks", from: 0, to: 2.5, level: 0.5 }, { kind: "peak", from: 0, to: 0.24 }] });
	const exact = await clicks("clicks.wav");
	t.check(exact.measures[0].join(" ") === "12000 36000 60000 84000" && exact.measures[1] === 0, "clicks of a plain file land on their samples", exact.measures[0].join(" "));
	// A compressed file cannot hold a click in its very first samples, so that one is left out of the stretch.
	const packed = await offline({ sounds: [{ clip: "c1", name: "clicks.m4a", points: [[0, 1, 0.25], [2.5, 1, 2.75]] }], from: 0, to: 2.5, measures: [{ kind: "clicks", from: 0, to: 2.5, level: 0.4 }] });
	const off = packed.measures[0].map((at, i) => at - (12000 + 24000 * i));
	t.check(packed.measures[0].length === 5 && off.every((n) => Math.abs(n) <= 48), "clicks of a compressed file land within a millisecond", `${off.join(" ")} samples off (${packed.measures[0].join(" ")}) ${packed.notes.join(" ")}`);

	// Effects: the equalizer is built of the browser's filters, for a clip and for a track.
	const level = async (more, sounds = null) => (await offline({ sounds: sounds ?? [tone([[0, 1, 0], [2, 1, 2]], more)], from: 0, to: 2, measures: [{ kind: "rms", from: 1, to: 2 }], halving: more.halving })).measures[0];
	const dry = await level({});
	t.check(Math.abs(db(dry / RMS)) < 0.05, "the level of a tone is the level of its file", `${db(dry).toFixed(2)} dB of full level, the file has ${db(RMS).toFixed(2)}`);
	const bell = await level({ settings: { eqMid1Hz: 440, eqMid1Db: 12, eqMid1Q: 1 } });
	t.check(Math.abs(db(bell / dry) - 12) < 0.3, "a bell of 12 dB at the tone makes it 12 dB louder", `${db(bell / dry).toFixed(2)} dB`);
	const cut = await level({ settings: { eqLowCut: true, eqLowCutHz: 440, eqLowCutSlope: "24" } });
	t.check(Math.abs(db(cut / dry) + 3) < 0.3, "a low cut is 3 dB down at its frequency", `${db(cut / dry).toFixed(2)} dB`);
	const steep = await level({ settings: { eqLowCut: true, eqLowCutHz: 1760, eqLowCutSlope: "48" } });
	// The file has 16 bits: what is left is its own hiss, which lies above the cut.
	t.check(db(steep / dry) < -60, "a low cut of 48 dB an octave, two octaves above the tone", `${db(steep / dry).toFixed(1)} dB`);
	const off48 = await level({ settings: { eqBypass: true, eqMid1Hz: 440, eqMid1Db: 12 } });
	t.check(Math.abs(db(off48 / dry)) < 0.05, "an equalizer that is switched off changes nothing", `${db(off48 / dry).toFixed(2)} dB`);
	const bus = await level({ buses: [{ track: "t1", settings: { eqMid1Hz: 440, eqMid1Db: -6, eqMid1Q: 1 } }] });
	t.check(Math.abs(db(bus / dry) + 6) < 0.3, "the equalizer of a track works on the clips of the track", `${db(bus / dry).toFixed(2)} dB`);
	const waiting = await offline({ sounds: [tone([[0, 1, 0], [2, 1, 2]], { settings: { compOn: true, pitch: 3 }, keepsPitch: false })], from: 0, to: 2, measures: [{ kind: "rms", from: 1, to: 2 }] });
	t.check(Math.abs(db(waiting.measures[0] / dry)) < 0.05 && waiting.notes.length === 2, "an effect that has no place yet is not heard, and that is said", waiting.notes.join(" "));
	const placed = await level({ settings: { compOn: true }, halving: "comp" });
	t.check(Math.abs(db(placed / dry) + 6.02) < 0.05, "an effect that is given its place is heard", `${db(placed / dry).toFixed(2)} dB with a stand-in that halves`);

	const gone = await offline({ sounds: [tone([[0, 1, 0], [1, 1, 1]]), { clip: "c2", name: "missing.wav", points: [[0, 1, 0], [1, 1, 1]] }, { clip: "c3", name: "steady.mp4", points: [[0, 1, 0], [1, 1, 1]] }], from: 0, to: 1, measures: [{ kind: "tones", from: 0, to: 1 }] });
	t.check(gone.measures[0] < 3e-4 && gone.notes.length === 1 && gone.notes[0].startsWith("This sound cannot be played"), "a file that is gone is left out and named, a video without sound is no fault", gone.notes.join(" "));

	// A long mix is made in pieces: they join without a step, also behind an effect.
	const long = await offline({ sounds: [{ clip: "c1", name: "long.wav", amp: AMP, points: [[0, 1, 0], [65, 1, 65]] }], from: 0, to: 65, measures: [{ kind: "tones", from: 0, to: 65 }] });
	t.check(long.frames === 65 * 48000 && long.pieces === 3 && long.measures[0] < 3e-4, "65 seconds in three pieces are one tone", `${long.frames} samples, ${long.pieces} pieces, ${long.measures[0].toExponential(1)} off, ${long.ms} ms`);
	const smooth = 2 * Math.PI * 440 / 48000;
	const joined = await offline({ sounds: [{ clip: "c1", name: "long.wav", amp: AMP, points: [[0, 1, 0], [65, 1, 65]], settings: { eqMid1Hz: 440, eqMid1Db: 6 } }], from: 0, to: 65, measures: [{ kind: "steps", from: 29, to: 31 }, { kind: "rms", from: 29.9, to: 30.1 }, { kind: "rms", from: 10, to: 10.2 }] });
	t.check(joined.measures[0] < AMP * 2 * smooth * 1.02 && Math.abs(db(joined.measures[1] / joined.measures[2])) < 0.02, "behind an equalizer the pieces join without a step", `largest step ${joined.measures[0].toExponential(2)} of ${(AMP * 2 * smooth).toExponential(2)}, level at the join ${db(joined.measures[1] / joined.measures[2]).toFixed(3)} dB off`);
	const part = await offline({ sounds: [{ clip: "c1", name: "long.wav", amp: AMP, points: [[0, 1, 0], [65, 1, 65]] }], from: 40.5, to: 42, measures: [{ kind: "tones", from: 40.5, to: 42 }] });
	t.check(part.frames === 72000 && part.measures[0] < 3e-4, "a stretch from the middle is that stretch", `${part.frames} samples, ${part.measures[0].toExponential(1)} off`);

	// Playing for real: what goes to the loudspeaker is the mix an export gets, and the clock is the sound's.
	// Three times, since it runs by the clock: each must be right.
	for (let round = 0; round < 6; round++) {
		const live = await tab.evaluate((x) => window.check.live(x), { sounds: [{ clip: "c1", name: "clicks.wav", points: [[0, 1, 0], [4, 1, 4]] }, { ...tone([[0, 0.5, 0], [4, 0.5, 4]]), clip: "c2" }], from: 0.3, seconds: 1.6 });
		t.check(live.worst < 1e-4 && live.compared > 40000 && live.loudest > 0.5 && live.late === 0 && live.drift < 0.005 && live.ran > 1.2, "played, it is the same samples as mixed without a loudspeaker", `${live.compared} samples compared, at most ${live.worst.toExponential(1)} apart (at ${live.worstAt.toFixed(4)} s), ${live.late} pieces late, ready ${(live.lead * 1000).toFixed(0)} ms ahead at least, the start ${live.phase} samples into a block, clock ${(live.drift * 1000).toFixed(2)} ms off, ran ${live.ran.toFixed(2)} s ${live.notes.join(" ")} ${JSON.stringify(live.apart)} holes ${JSON.stringify(live.holes)}`);
	}
	// The browser by itself: which edges of pieces it gets wrong.
	for (const [piece, phase, feed, withOffset, graph] of [[12000, 64, false, false, false], [12000, 64, true, true, true], [12000, 0, true, true, false], [12032, 0, true, false, false], [12032, 64, true, false, false], [12032, 0, true, true, true]])
		for (let round = 0; round < 3; round++) {
			const out = await tab.evaluate((x) => window.check.bare(x), { piece, phase, feed, withOffset, graph, count: 10 });
			console.log(`bare   pieces of ${piece}, ${phase} into a block${feed ? ", fed" : ""}${withOffset ? ", offset" : ""}${graph ? ", gain" : ""}: ${out.apart.length} wrong ${JSON.stringify(out.apart)} holes ${JSON.stringify(out.holes)}`);
		}

	const info = await tab.evaluate(() => window.check.describe("media", "sound.mp4"));
	t.check(info && info.channels >= 1 && Math.abs(info.seconds - 3) < 0.1, "what the sound of a file is like", JSON.stringify(info));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
