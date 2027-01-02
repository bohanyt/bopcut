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
		["a tone of 15,000 Hz in a file of 44,100 samples a second", [{ ...tone([[0.1, 1, 0.1], [2, 1, 2]]), name: "high44.wav", hz: 15000 }], 2e-3],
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
	for (const name of ["clicks.m4a", "clicks.mp3"]) {
		const packed = await offline({ sounds: [{ clip: "c1", name, points: [[0, 1, 0.25], [2.5, 1, 2.75]] }], from: 0, to: 2.5, measures: [{ kind: "clicks", from: 0, to: 2.5, level: 0.4 }] });
		const off = packed.measures[0].map((at, i) => at - (12000 + 24000 * i));
		t.check(packed.measures[0].length === 5 && off.every((n) => Math.abs(n) <= 48), `${name}: clicks of a compressed file land within a millisecond`, `${off.join(" ")} samples off (${packed.measures[0].join(" ")}) ${packed.notes.join(" ")}`);
	}

	// A file is decoded four seconds at a time. A tone that is packed goes on where two of these pieces meet.
	const nine = await Promise.all(
		["nine.m4a", "nine.mkv", "nine.webm", "nine.mp3", "nine.flac"].map(async (name) => [name, await offline({ sounds: [{ clip: "c1", name, points: [[0, 1, 0.5], [8, 1, 8.5]] }], from: 0, to: 8, measures: [{ kind: "holes", from: 0.1, to: 7.9 }, { kind: "steps", from: 0.1, to: 7.9 }] })]),
	);
	const step = (2 * Math.PI * 440 * AMP) / 48000;
	for (const [name, { measures: [hole, most], notes }] of nine)
		t.check(hole < 1.5 && most < 1.3 * step && notes.length === 0, `${name}: a tone goes on without a break`, `at most ${hole.toFixed(2)} dB from its level, steps up to ${(most / step).toFixed(2)} of its own ${notes.join(" ")}`);

	// Six channels on two sides: the voice in the middle is on both, what is behind on its own, 3 dB down.
	const SIX = [300, 400, 500, 60, 700, 800];
	for (const name of ["six.wav", "six.m4a"]) {
		const { measures } = await offline({ sounds: [{ clip: "c1", name, points: [[0, 1, 0], [2, 1, 2]] }], from: 0, to: 2, measures: [false, true].flatMap((right) => SIX.map((hz) => ({ kind: "tone", hz, right, from: 0.5, to: 1.5 }))) });
		const levels = measures.map((v) => Math.round(db((v * Math.SQRT2) / 0.1) * 10) / 10);
		const wanted = [0, null, -3, null, -3, null, null, 0, -3, null, null, -3];
		t.check(levels.every((v, i) => (wanted[i] === null ? v < -40 : Math.abs(v - wanted[i]) < 0.3)), `${name}: all but the deep channel are heard`, `left ${levels.slice(0, 6).join(" ")}, right ${levels.slice(6).join(" ")} dB`);
	}

	const above = await offline({ sounds: [{ clip: "c1", name: "above96.wav", points: [[0, 1, 0.1], [2, 1, 2.1]] }], from: 0, to: 2, measures: [{ kind: "rms", from: 0.5, to: 1.5 }] });
	t.check(db(above.measures[0] / RMS) < -50, "a tone of 30,000 Hz in a file of 96,000 samples a second is not folded into what one hears", `${db(above.measures[0] / RMS).toFixed(1)} dB`);

	// Effects: one node for all of a clip, and one for all of a track.
	const level = async (more, sounds = null) => (await offline({ sounds: sounds ?? [tone([[0, 1, 0], [2, 1, 2]], more)], from: 0, to: 2, measures: [{ kind: "rms", from: 1, to: 2 }] })).measures[0];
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
	const pressed = await level({ settings: { compOn: true, compThreshold: -40, compRatio: 4 } });
	t.check(db(pressed / dry) < -6, "a compressor turns a loud tone down", `${db(pressed / dry).toFixed(2)} dB`);

	// Saturation comes out 37 samples late: it is put in that much earlier, so what is heard stays on its place.
	const shaped = await offline({ sounds: [{ clip: "c1", name: "clicks.wav", points: [[0.25, 1, 0], [2.25, 1, 2]], settings: { satOn: true, satDrive: 0 }, buses: [{ track: "t1", settings: { satOn: true, satDrive: 0 } }] }], from: 0, to: 2.5, measures: [{ kind: "clicks", from: 0, to: 2.5, level: 0.4 }] });
	const moved = shaped.measures[0].map((at, i) => at - (12000 + 24000 * i));
	t.check(moved.length === 4 && moved.every((n) => Math.abs(n) <= 3), "behind the saturation of a clip and of its track, clicks stay on their place", `${moved.join(" ")} samples off`);

	// Pitch and speed: which tone comes out.
	const tones = async (points, more) => (await offline({ sounds: [tone(points, more)], from: 0, to: 2, measures: [220, 440, 880].map((hz) => ({ kind: "tone", from: 0.5, to: 1.5, hz })) })).measures;
	const only = (measured, n) => measured.every((v, i) => (i === n ? Math.abs(db(v / RMS)) < 1.5 : db(v / RMS) < -20));
	const say = (measured) => `220, 440 and 880 Hz: ${measured.map((v) => db(v / RMS).toFixed(1)).join(", ")} dB`;
	const up = await tones([[0, 1, 0], [2, 1, 2]], { settings: { pitch: 12 } });
	t.check(only(up, 2), "an octave up the tone is twice as high and lasts as long", say(up));
	const kept = await tones([[0, 1, 0], [2, 1, 4]], { keepsPitch: true });
	t.check(only(kept, 1), "twice as fast with its pitch kept it is the same tone", say(kept));
	const slow = await tones([[0, 1, 0], [2, 1, 1]], { keepsPitch: true });
	t.check(only(slow, 1), "half as fast with its pitch kept too", say(slow));
	const free = await tones([[0, 1, 0], [2, 1, 4]], { keepsPitch: false });
	t.check(only(free, 2), "twice as fast without that it is an octave higher", say(free));

	// What goes on after a clip.
	const after = async (settings) => (await offline({ sounds: [tone([[0, 1, 0], [1, 1, 1]], { settings })], from: 0, to: 3, measures: [{ kind: "rms", from: 1.05, to: 1.3 }, { kind: "peak", from: 2.8, to: 3 }] })).measures;
	const [rings, ends] = await after({ revOn: true, revMix: 50, revDecay: 1 });
	const [echo] = await after({ audioEffect: "echo", audioEffectAmount: 80 });
	t.check(db(rings / RMS) > -40 && ends < 1e-3 && echo < 1e-4, "a reverb rings on after its clip and fades, an echo stops with it", `reverb ${db(rings / RMS).toFixed(1)} dB just after it, ${ends.toExponential(1)} at the end; echo ${echo.toExponential(1)}`);

	// A stretch from the middle, and every piece of a long export, is as if it had begun at the start.
	const chains = [
		["a compressor and a reverb", { compOn: true, compThreshold: -40, revOn: true, revMix: 40, revDecay: 2 }],
		["an equalizer, saturation and a limiter", { eqMid1Hz: 440, eqMid1Db: 6, satOn: true, satDrive: 12, limitOn: true, limitCeiling: -20 }],
		["another pitch", { pitch: 5 }],
	];
	const middles = await Promise.all(chains.map(([, settings]) => tab.evaluate((x) => window.check.middle(x), { sounds: [{ clip: "c1", name: "long.wav", points: [[0, 0, 0], [10, 1, 10], [20, 0.3, 20], [36, 1, 36]], settings }], from: 28.4, to: 34 })));
	chains.forEach(([what], i) => t.check(middles[i].worst < 1e-3 && middles[i].loudest > 0.01, `begun in the middle, ${what} sounds as in the whole, also where two pieces join`, `at most ${middles[i].worst.toExponential(1)} apart, the loudest is ${middles[i].loudest.toExponential(1)}`));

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

	// Saturation comes late: its last samples need what follows them. The part ends where the tone is high.
	const ending = await tab.evaluate((x) => window.check.middle(x), { sounds: [tone([[0, 1, 0], [2, 1, 2]], { settings: { satOn: true, satDrive: 18 } })], from: 0.3, to: 0.3 + 48027 / 48000, wholeTo: 2 });
	t.check(ending.worst < 1e-5 && ending.loudest > 0.05, "a part that ends in the middle of a tone is right to its last sample, also behind saturation", `at most ${ending.worst.toExponential(1)} apart`);

	// Playing for real: what goes to the loudspeaker is the mix an export gets, and the clock is the sound's.
	// Six times, since it runs by the clock: each must be right.
	for (let round = 0; round < 6; round++) {
		const live = await tab.evaluate((x) => window.check.live(x), { sounds: [{ clip: "c1", name: "clicks.wav", points: [[0, 1, 0], [4, 1, 4]] }, { ...tone([[0, 0.5, 0], [4, 0.5, 4]]), clip: "c2" }], from: 0.3, seconds: 1.6 });
		t.check(live.worst < 1e-4 && live.coming < 0.02 && live.ends < 0.03 && live.compared > 40000 && live.loudest > 0.5 && live.late === 0 && live.drift < 0.005 && live.ran > 1.2, "played, it is the same samples as mixed without a loudspeaker", `${live.compared} samples compared, at most ${live.worst.toExponential(1)} apart (at ${live.worstAt.toFixed(4)} s), it comes ${live.coming.toFixed(3)} beside a straight line of 5 ms and ends at ${live.ends.toFixed(3)}, ${live.late} pieces late, ready ${(live.lead * 1000).toFixed(0)} ms ahead at least, the start ${live.phase} samples into a block, clock ${(live.drift * 1000).toFixed(2)} ms off, ran ${live.ran.toFixed(2)} s ${live.notes.join(" ")} ${live.apart.length ? JSON.stringify(live.apart) : ""} ${live.renumbered} blocks came with an old number, holes ${JSON.stringify(live.holes)}`);
	}

	const worked = await tab.evaluate((x) => window.check.live(x), { sounds: [{ clip: "c1", name: "clicks.wav", points: [[0, 1, 0], [4, 1, 4]], settings: { compOn: true, compThreshold: -30, satOn: true } }, { ...tone([[0, 0.5, 0], [4, 0.5, 6]], { keepsPitch: true }), clip: "c2" }], from: 0, seconds: 1.6 });
	t.check(worked.worst < 1e-3 && worked.compared > 40000 && worked.late === 0 && worked.notes.length === 0, "played with effects and at another speed, it is the mix of an export too", `at most ${worked.worst.toExponential(1)} apart (at ${worked.worstAt.toFixed(4)} s), ${worked.late} pieces late, ready ${(worked.lead * 1000).toFixed(0)} ms ahead at least ${JSON.stringify(worked.apart)} ${worked.notes.join(" ")}`);

	// Its wave runs by itself: begun at another moment of the clock it would be another sound each time.
	const robot = await tab.evaluate((x) => window.check.live(x), { sounds: [tone([[0, 1, 0], [4, 1, 4]], { settings: { audioEffect: "robot", audioEffectAmount: 50 } })], from: 0, seconds: 1.2 });
	t.check(robot.worst < 1e-3 && robot.compared > 20000 && robot.loudest > 0.05, "a robot sounds the same played as in an export", `at most ${robot.worst.toExponential(1)} apart, ${robot.compared} samples compared, the loudest is ${robot.loudest.toFixed(3)}`);

	const four = { ...tone([[0, 0.5, 0], [4, 0.5, 4]]), clip: "c2" };
	const through = await tab.evaluate((x) => window.check.live(x), { sounds: [four], from: 0, seconds: 3.9, stops: [1400, 2000] });
	t.check(through.worst < 1e-4 && through.late === 0 && through.compared > 150000, "a page that can do nothing for 2 seconds in the middle has made enough sound before", `${through.compared} samples compared, at most ${through.worst.toExponential(1)} apart (at ${through.worstAt.toFixed(2)} s), ${through.late} pieces late`);

	const behind = await tab.evaluate((x) => window.check.live(x), { sounds: [four], from: 0, seconds: 3.9, stops: [0, 2800] });
	const last = Math.max(0, ...behind.apart.map(({ to }) => to / 48000));
	t.check(behind.stale <= 1 && last < 3.3, "after a longer stop at the start it goes on with what plays now, and makes nothing that is past", `${behind.stale} pieces made in vain, silent until ${last.toFixed(2)} s`);

	const film = { clip: "c1", name: "sound.mp4", points: [[0, 1, 0], [2.5, 1, 2.5]] };
	for (const isAlone of [false, true]) {
		const got = await tab.evaluate((x) => window.check.live(x), { sounds: [film], from: 0, seconds: 2, isAlone });
		t.check(got.worst < 1e-3 && got.loudest > 0.05 && got.inPage > 0 === isAlone && got.notes.length === 0, isAlone ? "where no worker starts, the page decodes it all the same" : "what plays is decoded beside the page", `${got.inPage} decoders in the page, at most ${got.worst.toExponential(1)} apart, the loudest is ${got.loudest.toFixed(2)} ${got.notes.join(" ")}`);
	}
	const begins = await tab.evaluate((x) => window.check.live(x), { sounds: [four, { clip: "c1", name: "clicks.wav", points: [[0.4, 0.001, 1], [3, 0.001, 3.6]] }], from: 0, seconds: 1, slow: { "clicks.wav": 2500 } });
	t.check(begins.waited < 1200, "a film goes on as soon as its first sound is there, whatever comes later", `after ${begins.waited.toFixed(0)} ms`);

	const full = await tab.evaluate((x) => window.check.live(x), { sounds: [four, { clip: "c1", name: "tone44.wav", points: [[1, 0.5, 0], [3, 0.5, 2]] }], from: 0, seconds: 2.5, noRoomFor: 4.01 * 44100 });
	t.check(full.compared > 80000 && full.worst < 0.07 && full.notes.length === 1 && full.notes[0].startsWith("This sound is not heard here"), "where there is no memory for a sound it is named, and the others go on", `at most ${full.worst.toExponential(1)} apart (at ${full.worstAt.toFixed(2)} s), ${full.notes.join(" ")}`);

	// The clicks would begin at 1 s; their file comes a second later than that.
	const alone = await tab.evaluate((x) => window.check.live(x), { sounds: [four, { clip: "c1", name: "clicks.wav", points: [[1, 0.001, 1], [4, 0.001, 4]] }], from: 0, seconds: 3, slow: { "clicks.wav": 2200 } });
	t.check(alone.worst < 0.0011 && alone.compared > 100000, "a file that is slow to come holds no other sound up", `at most ${alone.worst.toExponential(1)} apart (at ${alone.worstAt.toFixed(2)} s)`);

	// Somebody turns a clip down, and off, while it plays: no step in the wave.
	// Pieces of the mix meet where the wave is at its top.
	const loud = (gain) => tone([[0, gain, 1 / 1760], [4, gain, 4 + 1 / 1760]]);
	const turns = await tab.evaluate((x) => window.check.turns(x), { sounds: [loud(1)], then: [[loud(0.1)], [loud(1)], []] });
	t.check(turns.most < 1.5 * step && turns.levels.some((v) => Math.abs(v - AMP) < 0.001) && turns.levels.some((v) => Math.abs(v - AMP / 10) < 0.001) && turns.levels.at(-2) === 0, "another volume while it plays comes without a click", `steps up to ${(turns.most / step).toFixed(2)} of the tone's own, levels ${turns.levels.map((v) => v.toFixed(3)).join(" ")}`);

	// Silent, a sound is still on the timeline.
	const mute = await tab.evaluate((x) => window.check.turns(x), { sounds: [loud(1)], then: [[loud(0)], [loud(1)]] });
	t.check(mute.most < 1.5 * step && mute.levels.some((v) => v === 0) && mute.levels.some((v) => Math.abs(v - AMP) < 0.001), "a volume of nothing while it plays comes without a click", `steps up to ${(mute.most / step).toFixed(2)} of the tone's own, levels ${mute.levels.map((v) => v.toFixed(3)).join(" ")}`);

	// Somebody listens, thinks for a while and goes on: what was decoded before meets what is decoded now.
	for (const name of ["nine.webm", "nine.m4a", "nine.mp3"]) {
		const on = await tab.evaluate((x) => window.check.again(x), { sounds: [{ clip: "c1", name, points: [[0, 1, 0], [9, 1, 9]] }], waits: 3300, from: 4.2, seconds: 3.5 });
		t.check(on.most < 1.5 * on.loudest * ((2 * Math.PI * 440) / 48000) && on.loudest > 0.05, `${name}: played on after a pause it has no click`, `steps up to ${(on.most / (on.loudest * ((2 * Math.PI * 440) / 48000))).toFixed(2)} of the tone's own`);
	}

	// A file that is only measured is read without a mix, in pieces of ten seconds: nothing may be missing where two meet.
	const read = (name, how) => tab.evaluate(([name, how]) => window.check.pieces(name, how), [name, how]);
	const all = await read("long.wav");
	t.check(all.lengths.join() === Array(7).fill(480000).join() && all.off < 1e-4 && all.progress === 1, "a file that is measured has each of its samples once, in its place", `pieces of ${all.lengths.join(", ")}, at most ${all.off.toExponential(1)} from the tone it should be`);
	const inner = await read("long.wav", { from: 8.5, to: 21 });
	t.check(inner.lengths.join() === "480000,120000" && inner.off < 1e-4, "and so has a part of it", `${inner.lengths.join(", ")}, at most ${inner.off.toExponential(1)} off`);
	const own = await read("tone44.wav");
	t.check(own.rate === 44100 && own.lengths.join() === "176400" && own.off < 1e-4, "at the rate of the file", `${own.rate}: ${own.lengths.join()}, at most ${own.off.toExponential(1)} off`);
	for (const name of ["clicks.m4a", "clicks.mp3"]) {
		const small = await read(name, { level: 0.4 });
		const [second, near] = [small.rate, small.rate / 1000];
		t.check([0.5, 1, 1.5, 2].every((want) => small.clicks.some((at) => Math.abs(at - want * second) <= near)), `${name}: measured, clicks of a compressed file are within a millisecond of their place`, `${small.clicks.join(" ")} at ${small.rate}`);
	}
	// Who speaks in a 5.1 recording is in the middle: a pause is looked for in what one hears.
	const middle = await read("six.wav", { hz: 500 });
	t.check(middle.tone.every((v) => Math.abs(db(v / 0.1) + 3) < 0.3), "measured, the voice in the middle of six channels is there on both sides", `${middle.tone.map((v) => db(v / 0.1).toFixed(1)).join(" and ")} dB`);

	// A recording with a damaged place is heard before and behind it, and what listens is told.
	const hurt = await read("hurt.m4a");
	const silent = hurt.levels.map((x, i) => [x, i]).filter(([x]) => x < 0.05).map(([, i]) => i);
	t.check(hurt.lengths.join() === "480000,480000,480000,480000" && hurt.faults.length > 0 && silent.length <= 6 && silent.every((at) => at > 15 && at < 25) && hurt.progress === 1, "a file with a damaged place is heard around it", `damaged near ${hurt.faults.map((x) => x.toFixed(1)).join(", ")} s, silent in the seconds ${silent.join(", ")}`);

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
