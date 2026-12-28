// Some presses can't be done by a feature alone: a clip has to be heard first, or a picture taken out of a video.
// The answer says so and has the message to send then: `{ needs, clips, settings, media, time, send }`
// (sound/README.md, "What has to be heard first", scenes/README.md for covers, and place/README.md, "A point that
// has to be measured").
import { onMade, openFilm, projectHost, report, send } from "./bridge.js";
import { Reader, Room } from "./frame/read.js";
import { withFrame } from "./frames.js";
import { addressOf, media, SECOND } from "./media.js";
import { post, takeIn } from "./projects.js";
import { say } from "./words.js";

/** A clip is measured so often at most, each time at the volume its answer asks for. */
const TRIES = 4;

/** Only one at a time: a second press while it listens would do the same again. */
let working = false;

export function fillNeeds() {
	onMade(({ ok, got }) => {
		// A search has its own way (finding.js).
		if (!ok || got?.finding) return;
		if (got?.needs?.some((what) => what === "heard" || what === "review")) {
			setTimeout(() => showWords(got).catch((error) => note(error.message)));
			return;
		}
		if (!got?.send?.do || working) return;
		working = true;
		// The answer comes in the middle of a frame.
		setTimeout(async () => {
			try {
				await fill(got);
				if (got.needs?.some((what) => what !== "picture")) note("");
			} catch (error) {
				note(error.message);
			}
			working = false;
		});
	});
}

const note = (text) => send({ kind: "note", text });

/** Speech becomes captions on a card of its own. That takes minutes, so nothing waits for it. */
async function showWords(got) {
	const goOn = here();
	const { captionsCard } = await import("./captions.js");
	const card = await captionsCard();
	if (got.needs.includes("heard")) await card.hear(got, goOn);
	else card.review(got);
}

/** Answers whether the open scene is still the one of now: another one did not ask for this. */
function here() {
	const host = projectHost();
	const { path } = report();
	return () => projectHost() === host && report()?.path === path;
}

async function fill(got) {
	const { needs = [], clips = [], settings, media: file, time, send: message } = got;
	const { v: _, do: name, mode: __, ...fields } = message;
	const goOn = here();
	if (needs.includes("picture")) fields.picture = await pictureOf(file, time);
	if (needs.includes("beats")) {
		note(say("Listening", "Mendengarkan"));
		const found = await beatsOf(clips[0]);
		if (!found) throw Error(say("There is no steady beat in it.", "Tidak ada ketukan yang tetap."));
		Object.assign(fields, { at: found.at, bar: found.bar });
	}
	if (needs.includes("places")) {
		note(say("Listening", "Mendengarkan"));
		fields.places = await placesFor(clips);
	}
	if (needs.includes("path")) {
		const { at, x, y, width, height, from, to } = got;
		fields.path = await watched(file, goOn, say("Following", "Mengikuti"), async (url, more, { follow, pathOf }) => pathOf(await follow(url, { at, x, y, width, height, from, to, ...more })));
		if (!fields.path) return;
	}
	if (needs.includes("shake")) {
		const { from, to } = got;
		fields.shake = await watched(file, goOn, say("Stabilizing", "Menstabilkan"), async (url, more, { measureShake, shakeOf }) => shakeOf(await measureShake(url, { from, to, ...more })));
		if (!fields.shake) return;
		const { width, height } = media.get(file) ?? {};
		if (width) fields.sizes = { ...fields.sizes, [file]: [width, height] };
	}
	if (!needs.includes("measured")) {
		if (goOn()) await post(name, fields);
		return;
	}
	note(say("Listening", "Mendengarkan"));
	fields.measured = {};
	for (const clip of clips) fields.measured[clip] = await loudnessOf(clip, { settings: settings?.[clip] });
	for (let tries = 0; goOn(); tries++) {
		const got = await post(name, fields);
		if (!got?.measure || tries === TRIES) return;
		for (const [clip, louder] of Object.entries(got.measure)) {
			const again = await loudnessOf(clip, { settings: settings?.[clip], louder });
			const known = (fields.measured[clip] ??= {});
			known.tries = [...(known.tries ?? []), [louder, again?.lufs ?? known.lufs]];
		}
	}
}

/** The sounds of the open scene: a list for each stretch of ticks. The preview has its own, and asks anew after it. */
function soundsOf(film) {
	const room = new Room(film.wasm);
	const reader = new Reader();
	return {
		at(from, to) {
			film.again();
			const filled = room.fill((at, cells) => film.sounds(from, to, at, cells));
			film.again();
			return filled === null ? [] : reader.read(film.wasm.memory.buffer, room.at).sounds;
		},
		close: () => room.free(),
	};
}

/** Loaded when something has to be heard: neither is small. */
const ears = () => Promise.all([import("./sources/sound.js"), import("./sound/measure.js")]);

/** `{ lufs, peak }` of one clip alone, `louder` decibels louder and with other `settings` if asked; null for silence. */
async function loudnessOf(clip, { settings, louder = 0 } = {}) {
	const [{ Mix }, { loudness }] = await ears();
	const film = openFilm();
	const sounds = soundsOf(film);
	const gain = 10 ** (louder / 20);
	const alone = (from, to) =>
		sounds
			.at(from, to)
			.filter((sound) => sound.clip === clip || [...sound.within].includes(clip))
			.map((sound) => ({
				...sound,
				settings: settings && sound.clip === clip ? { all: () => settings } : sound.settings,
				buses: [],
				points: {
					count: sound.points.count,
					time: (i) => sound.points.time(i),
					gain: (i) => sound.points.gain(i) * gain,
					media: (i) => sound.points.media(i),
				},
			}));
	const mix = new Mix({ address: addressOf, sounds: alone });
	try {
		const parts = alone(0, Math.ceil(film.seconds * SECOND)).map(({ start, duration }) => [start, start + duration]);
		if (!parts.length) return null;
		const from = Math.min(...parts.map(([start]) => start)) / SECOND;
		const to = Math.max(...parts.map(([, end]) => end)) / SECOND;
		const heard = await loudness(mix.render(from, to));
		const [problem] = mix.notes;
		if (problem) throw Error(problem.problem);
		return heard;
	} finally {
		mix.close();
		sounds.close();
	}
}

/** The beats of the file a clip plays, in seconds of the file. */
const beatsOf = async (clip) => wholeFile(clip, (await ears())[1].beats);

/** Where the files of these clips began, on a clock they share. */
async function placesFor(clips) {
	const { printOf } = await import("./sound/align.js");
	const prints = {};
	const places = {};
	for (const clip of clips) {
		const print = await wholeFile(clip, printOf);
		if (print) prints[clip] = print;
		else places[clip] = { why: "no-sound" };
	}
	const worker = new Worker(new URL("./places.js", import.meta.url), { type: "module" });
	try {
		const found = await new Promise((resolve, reject) => {
			worker.onmessage = ({ data }) => resolve(data);
			worker.onerror = (event) => reject(Error(event.message || say("It can't be compared.", "Tidak bisa dibandingkan.")));
			worker.postMessage(prints);
		});
		return { ...found, ...places };
	} finally {
		worker.terminate();
	}
}

/** Gives `hear` the sound of the file a clip plays, from its start and piece by piece. Null when it plays none. */
async function wholeFile(clip, hear) {
	const [{ Mix }] = await ears();
	const film = openFilm();
	const sounds = soundsOf(film);
	const sound = sounds.at(0, Math.ceil(film.seconds * SECOND)).find((one) => one.clip === clip);
	const file = sound && { source: sound.source, name: sound.name };
	sounds.close();
	if (!file) return null;
	const whole = { clip, ...file, start: 0, duration: 0, keepsPitch: false, settings: { all: () => ({}) }, within: [], buses: [] };
	const mix = new Mix({ address: addressOf, sounds: () => [whole] });
	try {
		const seconds = (await mix.describe(file.source === "library" ? "sound" : "media", file.name))?.seconds;
		if (!seconds) throw Error(mix.notes[0]?.problem ?? say("It can't be read.", "Filenya tidak bisa dibaca."));
		whole.duration = seconds * SECOND;
		whole.points = { count: 2, time: (i) => i * whole.duration, gain: () => 1, media: (i) => i * whole.duration };
		return await hear(mix.render(0, seconds), { rate: mix.rate });
	} finally {
		mix.close();
	}
}

/**
 * What `measure` finds in the pictures of a file (measure/README.md), with a line that says how far it is. Null when the
 * person stopped it or went elsewhere.
 */
async function watched(id, goOn, doing, measure) {
	const url = media.get(id)?.url;
	if (!url) throw Error(say("This file is gone.", "File ini sudah tidak ada."));
	const stop = new AbortController();
	const onKey = (event) => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopImmediatePropagation();
		stop.abort();
	};
	window.addEventListener("keydown", onKey, true);
	let said = -1;
	const told = (share) => {
		if (!goOn()) return stop.abort();
		const now = Math.floor(share * 100);
		if (now === said) return;
		said = now;
		note(`${doing} ${now}%. ${say("Esc stops it.", "Esc untuk berhenti.")}`);
	};
	try {
		told(0);
		return await measure(url, { progress: told, signal: stop.signal }, await import("./measure/measure.js"));
	} catch (error) {
		if (stop.signal.aborted) return null;
		throw error;
	} finally {
		window.removeEventListener("keydown", onKey, true);
	}
}

/** The picture a video shows at a second of the file, as a new file of the project. */
async function pictureOf(id, seconds) {
	const file = media.get(id);
	if (!file) throw Error(say("This file is gone.", "File ini sudah tidak ada."));
	const { width, height } = file;
	const canvas = new OffscreenCanvas(width, height);
	await withFrame(file, seconds, (paint) => paint(canvas.getContext("2d"), width, height));
	const name = `${file.info.name.replace(/\.[^.]*$/, "")} ${Math.round(seconds * 100) / 100} s.png`;
	const made = await takeIn(new File([await canvas.convertToBlob()], name, { type: "image/png" }));
	return made && { media: made.info.id, width, height };
}
