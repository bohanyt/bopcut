// How clips and tracks sound: volume, fades, effects, music under a voice, the audio tracks of a recording.
import { act, add, clip, film, music, person, set, sound, sounds } from "./kit.mjs";

const params = (id, list) => set(id, { params: list });
const EQ = { eqLowCut: true, eqLowCutHz: 80, eqLowCutSlope: "24", eqMid1Hz: 300, eqMid1Db: -3, eqMid3Hz: 3500, eqMid3Db: 3 };
const COMP = { compOn: true, compThreshold: -20, compRatio: 3, compAttack: 5, compRelease: 100, compMakeup: 5 };
/** Seconds of the song in which somebody speaks, as the first editor's server heard it. */
const heard = ({ answer }) => answer.segments.map((s) => (Array.isArray(s) ? s : [s.start ?? s.from, s.end ?? s.to]));

/** The beats of the song as it was made (media.sh), from the first one that has something before it. */
const BEATS = Array.from({ length: 31 }, (_, i) => (i + 1) / 2);
const onBeats = (clips, every) => [sounds("beats", "song", { at: BEATS, bar: 0 }), { do: "sound.cut_to_beats", clips, every }];
const clipIn = (project, name) => project.scenes.flatMap((s) => [...s.tracks.overlay, s.tracks.main, ...s.tracks.audio]).flatMap((t) => t.elements).find((c) => c.agentId === name);
/** What the meter read, worked out from how far the first editor moved the volume to reach `target`. */
const measured = (target, ...names) => ({ before, after }) => Object.fromEntries(names.map((name) => [clipIn(before, name).id, target - (first(after, name) - first(before, name))]));
/** The volume of a clip, or of its first key. */
const first = (project, name) => clipIn(project, name).animations?.volume?.keys?.[0]?.value ?? clipIn(project, name).params.volume ?? 0;
/** The stretches where the music is down, from its keys. */
function low({ after }, name) {
	const keys = clipIn(after, name).animations?.volume?.keys ?? [];
	const least = Math.min(...keys.map((key) => key.value));
	const at = keys.filter((key) => key.value < least + 0.01).map((key) => key.time / 120000);
	return Array.from({ length: at.length / 2 }, (_, i) => [at[2 * i], at[2 * i + 1]]);
}

export const soundScripts = [
	{
		name: "sound-volume",
		start: [film("one", 0, 4, { sourceAudio: true }), film("two", 4, 3, { sourceAudio: true }), sound("voice", "voice", 0, 5), music("song", "song", 0, 9)],
		actions: [
			act("quiet, with fades", params("song", { volume: -18, fadeIn: 1, fadeOut: 2 }), sounds("set", "song", { volume: -18, fadeIn: 1, fadeOut: 2 })),
			act("the sound of a video", params("one", { volume: 3.5, fadeOut: 0.5 }), sounds("set", "one", { volume: 3.5, fadeOut: 0.5 })),
			act("a deeper voice", params("voice", { pitch: -3 }), sounds("set", "voice", { pitch: -3 })),
			act("silent", params("voice", { muted: true }), sounds("mute", "voice")),
			act("heard again", params("voice", { muted: false }), sounds("mute", "voice", { on: false })),
			act("several clips", [params("one", { volume: -6 }), params("two", { volume: -6 })], { do: "sound.set", clips: ["@one", "@two"], volume: -6 }),
			act("keys on the volume", set("song", { keyframes: [{ path: "volume", time: 0, value: -18 }, { path: "volume", time: 2, value: -6 }], keyframesMode: "replace" }), { do: "animation.keys", clip: "@song", set: "volume", keys: [[0, -18], [2, -6]] }),
			act("no fades", params("song", { fadeIn: 0, fadeOut: 0 }), sounds("set", "song", { fadeIn: 0, fadeOut: 0 })),
		],
	},
	{
		name: "sound-effects",
		start: [sound("voice", "voice", 0, 5), sound("next", "voice", 5, 3), music("song", "song", 0, 9), film("one", 0, 4, { sourceAudio: true })],
		actions: [
			act("a radio", params("voice", { audioEffect: "radio" }), sounds("effect", "voice", { effect: "radio" })),
			act("a stronger one", params("voice", { audioEffectAmount: 80 }), sounds("effect", "voice", { effect: "radio", amount: 80 })),
			act("switched off", params("voice", { audioEffectOff: true }), sounds("effect", "voice", { effect: "radio", on: false })),
			act("no effect", params("voice", { audioEffect: "none", audioEffectOff: false }), sounds("effect", "voice", { effect: "radio", remove: true })),
			act("an equalizer for a voice", params("next", EQ), sounds("effect", "next", { effect: "equalizer", lowCut: true, lowCutHz: 80, lowCutSlope: 24, mid1Hz: 300, mid1Db: -3, mid3Hz: 3500, mid3Db: 3 })),
			act("a compressor for speech", params("next", COMP), sounds("effect", "next", { effect: "compressor", threshold: -20, ratio: 3, attack: 5, release: 100, makeup: 5 })),
			act("a bathroom", params("one", { revOn: true, revType: "room", revSize: 20, revDecay: 1.1, revPreDelay: 0, revTone: 80, revMix: 35 }), sounds("effect", "one", { effect: "reverb", style: "bathroom" })),
			act("a gate", params("voice", { gateOn: true, gateThreshold: -50, gateReduction: -12 }), sounds("effect", "voice", { effect: "gate", threshold: -50, reduction: -12 })),
			act("a limiter", params("song", { limitOn: true, limitCeiling: -2 }), sounds("effect", "song", { effect: "limiter", ceiling: -2 })),
			act("the reverb first", params("one", { audioChain: "rev,comp", compOn: true }), [sounds("effect", "one", { effect: "compressor" }), sounds("order", "one", { order: ["reverb", "compressor"] })]),
			act("a whole track", { op: "track-sound", track: "Sound", params: { compOn: true, compThreshold: -20, compRatio: 3 } }, { do: "sound.effect", track: "@#Sound", effect: "compressor", threshold: -20, ratio: 3 }),
			act("one more on the track", { op: "track-sound", track: "Sound", params: { revOn: true, revMix: 15 } }, { do: "sound.effect", track: "@#Sound", effect: "reverb", mix: 15 }),
			act("none on the track", { op: "track-sound", track: "Sound", clear: true, params: {} }, { do: "sound.clear", track: "@#Sound" }),
		],
	},
	{
		name: "sound-duck",
		start: [music("song", "song", 0, 9), sound("voice", "quiet", 0, 8)],
		actions: [
			act("music under a voice", [], (now) => ({ do: "sound.duck", clip: "@song", speech: heard(now) }), { duck: { music: { duration: 9 }, voices: [{ path: "quiet.wav", start: 0, duration: 8 }] }, clip: "song" }),
			act("deeper, and slower back", [], (now) => ({ do: "sound.duck", clip: "@song", speech: heard(now), amount: -18, attack: 0.3, release: 1 }), { duck: { music: { duration: 9 }, voices: [{ path: "quiet.wav", start: 0, duration: 8 }], amountDb: -18, attack: 0.3, release: 1 }, clip: "song" }),
			act("under a song that is quiet already", [], (now) => [{ do: "animation.clear", clip: "@song", set: "volume" }, { do: "sound.set", clip: "@song", volume: -10 }, { do: "sound.duck", clip: "@song", speech: heard(now) }], { duck: { music: { duration: 9, baseDb: -10 }, voices: [{ path: "quiet.wav", start: 0, duration: 8 }] }, clip: "song" }),
		],
	},
	{
		name: "sound-recording",
		start: [add("Main", "video", clip("take", "tracks", 0, 3, { sourceAudio: true })), add("Main", "video", clip("again", "tracks", 3, 2, { trimStart: 1, sourceAudio: true }))],
		actions: [act("the microphone", { op: "audio-track", mediaId: "@file:tracks", track: 1 }, sounds("recording", "take", { number: 1 }))],
	},
	{
		name: "sound-buttons",
		start: [film("one", 0, 4, { sourceAudio: true }), add("Main", "video", clip("second", "second", 4, 3, { sourceAudio: true })), sound("quiet", "quiet", 0, 8), music("song", "song", 0, 12)],
		actions: [
			person("one loudness for a voice", async (o) => { await o.select("quiet"); await o.press("Voice (-16 LUFS)"); }, (now) => ({ do: "sound.normalize", measured: measured(-16, "quiet")(now), once: true })),
			person("one loudness for two", async (o) => { await o.select("film", "second"); await o.press("Music (-14 LUFS)"); }, (now) => ({ do: "sound.normalize", measured: measured(-14, "one", "second")(now), to: "music", once: true })),
			person("music under what is said", async (o) => { await o.select("song"); await o.press("Lower music under speech"); }, (now) => ({ do: "sound.duck", clip: "@song", speech: low(now, "song") })),
			person("its keys move alike", async (o) => { await o.select("song"); await o.press("Music (-14 LUFS)"); }, (now) => ({ do: "sound.normalize", measured: measured(-14, "song")(now), to: "music", once: true })),
			person("a clean voice", async (o) => { await o.select("quiet"); await o.press("Clean voice"); }, (now) => ({ do: "sound.clean", clip: "@quiet", measured: { [clipIn(now.before, "quiet").id]: -16 - (first(now.after, "quiet") - first(now.before, "quiet")) }, once: true })),
			person("the sound of a video apart", async (o) => { await o.select("second"); await o.press(/^Extract /); }, sounds("apart", "second")),
			person("louder, each from its own", async (o) => { await o.select("film", "song"); await o.pull(/^Volume of 2 clips/, 30); }, ({ before, after }) => ({ do: "sound.set", clips: ["@one", "@song"], louder: first(after, "one") - first(before, "one") })),
			person("a fade", async (o) => { await o.select("film"); await o.type("Fade out (s)", 0.7); }, sounds("set", "one", { fadeOut: 0.7 })),
			person("a deeper voice", async (o) => { await o.select("quiet"); await o.press("Deeper"); }, sounds("set", "quiet", { pitch: -3 })),
		],
	},
	{
		name: "sound-beats",
		start: [film("one", 0, 3.3), add("Main", "video", clip("photo", "photo", 3.3, 2.1)), add("Main", "video", clip("second", "second", 5.4, 2)), music("song", "song", 0, 14)],
		actions: [
			person("its beats", async (o) => { await o.select("song"); await o.press("Show beats"); await o.page.waitForTimeout(4000); }, sounds("beats", "song", { at: BEATS, bar: 0 })),
			person("cuts on every second beat", async (o) => { await o.select("film", "photo", "second"); await o.menu("photo", "Edit", /^Every 2 beats/); }, onBeats(["@one", "@photo", "@second"], 2)),
			person("the last two on every bar", async (o) => { await o.select("photo", "second"); await o.menu("second", "Edit", /^Every 4 beats/); }, onBeats(["@photo", "@second"], 4)),
		],
	},
];
