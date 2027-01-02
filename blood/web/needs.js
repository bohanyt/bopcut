// Some presses can't be done by a feature alone: a clip has to be heard first, or a picture taken out of a video.
// The answer says so and has the message to send then: `{ needs, clips, settings, media, time, send }`
// (sound/README.md, "What has to be heard first", scenes/README.md for covers, and place/README.md, "A point that
// has to be measured").
import { onMade, openFilm, projectHost, report, send } from "./bridge.js";
import { Reader, Room } from "./frame/read.js";
import { withFrame } from "./frames.js";
import { chooseFont, getFont } from "./get-font.js";
import { addressOf, media, SECOND } from "./media.js";
import { colorsIn } from "./tones.js";
import { givenBy, isShared, keptHere, onAsked, post, serverOnly, sharedSeat, takeIn } from "./projects.js";
import { wavOf } from "./wav.js";
import { tellFontsToGet } from "./wants.js";
import { onlyInstalled, say } from "./words.js";

/** A clip is measured so often at most, each time at the volume its answer asks for. */
const TRIES = 4;
/** Samples a second of the sounds that are made here. */
const RATE = 48000;

/** What is worked out here. For anything else the server is asked. */
const HERE = ["picture", "beats", "places", "path", "plate", "loud", "wave", "floor", "typing", "covered", "shake", "colors", "measured", "character", "grip"];

/** What a page without a server can't do, and what it is called. */
const APART = [
	["heard", "Captions from speech work", "Caption dari suara"],
	["mask", "Cutting out works", "Potong latar"],
	["parts", "Separating a voice works", "Memisahkan suara"],
	["voiced", "A voice from text works", "Suara dari teks"],
];

/** Only one at a time: a second press while it listens would do the same again. */
let working = false;

export function fillNeeds() {
	onAsked(cutForAgent);
	onAsked(hearForAgent);
	onMade(({ ok, got }) => {
		// A search has its own way (finding.js).
		if (!ok || got?.finding) return;
		// Their models and programs come from the editor's own server.
		const apart = keptHere() && APART.find(([what]) => got?.needs?.includes(what) || (what === "voiced" && got?.speaker));
		if (apart) return void setTimeout(note, 0, onlyInstalled(...apart.slice(1)));
		if (got?.needs?.some((what) => what === "heard" || what === "review")) {
			setTimeout(() => showWords(got).catch((error) => note(error.message)));
			return;
		}
		if (got?.needs?.includes("mask")) {
			setTimeout(() => cutOut(got).catch((error) => note(error.message)));
			return;
		}
		if (got?.needs?.includes("parts")) {
			setTimeout(() => separate(got).catch((error) => note(error.message)));
			return;
		}
		if (got?.needs?.includes("pauses")) {
			setTimeout(() => closePauses(got).catch((error) => note(error.message)));
			return;
		}
		if (got?.needs?.includes("shots")) {
			setTimeout(() => import("./shots.js").then(({ openShots }) => openShots(got)).catch((error) => note(error.message)));
			return;
		}
		if (got?.needs?.includes("icon")) {
			setTimeout(() => import("./icon-window.js").then(({ openIcons }) => openIcons()).catch((error) => note(error.message)));
			return;
		}
		if (got?.needs?.includes("font")) {
			// Without a name the person wants to see the others.
			setTimeout(() => (got.font ? getFont(got.font, tellFontsToGet) : chooseFont()));
			return;
		}
		if (got?.speaker || got?.needs?.includes("voiced")) {
			setTimeout(() => readAloud(got).catch((error) => note(error.message)));
			return;
		}
		if (!got?.send?.do || working) return;
		working = true;
		// The answer comes in the middle of a frame.
		setTimeout(async () => {
			try {
				const left = await fill(got);
				if (left || got.needs?.some((what) => what !== "picture" && what !== "colors" && what !== "character" && what !== "grip")) note(left ?? "");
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

/** So does cutting out. */
async function cutOut(got) {
	const goOn = here();
	const { cutoutsCard } = await import("./cutouts.js");
	const card = await cutoutsCard();
	const mine = (cutting = { clip: got.clip });
	try {
		await card.cut(got, goOn);
	} finally {
		if (cutting === mine) {
			cutting = null;
			const next = asked.shift();
			if (next) cutForAgent(next);
		}
	}
}

/** A voice is taken apart on the server, while the person goes on. */
async function separate(got) {
	const { separateFor } = await import("./separate.js");
	await separateFor(got);
}

/** The pauses of a clip are counted on a card, and cut from there. */
async function closePauses(got) {
	const goOn = here();
	const { openPauses } = await import("./pauses.js");
	if (goOn()) await openPauses(got, goOn, loudOf);
}

/** So does reading aloud. The card for it opens with a press of its own. */
async function readAloud(got) {
	const { openSpeaker, speakFor } = await import("./speak.js");
	await (got.speaker ? openSpeaker() : speakFor(got));
}

/** What the card is open for, and what agents asked for meanwhile. */
let cutting = null;
const asked = [];

/** An agent asked. The card that is open for that clip already is enough, and that of another one is not taken away. */
function cutForAgent(got) {
	if (!got?.needs?.includes("mask") || [cutting, ...asked].some((one) => one?.clip === got.clip)) return;
	if (cutting) asked.push(got);
	else cutOut(got).catch((error) => note(error.message));
}

/** An agent asked for the words of a file. While the card listens already nothing begins anew. */
let hearing = false;
function hearForAgent(got) {
	if (!got?.needs?.includes("heard") || hearing) return;
	hearing = true;
	showWords(got)
		.catch((error) => note(error.message))
		.finally(() => (hearing = false));
}

/** Gets the words of a file, whether a clip plays it or not. They stay with the file. */
export async function hearFile(id) {
	const file = media.get(id);
	if (!file) return;
	if (hearing) return note(say("It listens already. This one can go after it.", "Masih mendengarkan yang lain. Yang ini sesudahnya."));
	hearing = true;
	try {
		const { fields, after } = await givenBy("text.hear", { file: id, from: 0, to: file.info.len / SECOND });
		const answer = (sharedSeat() ?? projectHost()).message("text.hear", fields, after);
		if (!answer.ok) throw Error(answer.why);
		if (!answer.got?.hear?.length) return note(say("All of it was heard already, and nobody speaks in it.", "Semuanya sudah didengar, dan tidak ada yang bicara di dalamnya."));
		await showWords({ needs: ["heard"], hear: answer.got.hear, language: answer.got.language, names: answer.got.names });
	} catch (error) {
		note(error.message);
	} finally {
		hearing = false;
	}
}

/** Whether there is somebody to hear: the editor's own server has what listens. */
export const canHear = () => isShared() && !keptHere();

/** Answers whether the open scene is still the one of now: another one did not ask for this. */
function here() {
	const host = projectHost();
	const { path } = report();
	return () => projectHost() === host && report()?.path === path;
}

/** Makes what is missing and sends the message again. The answer is what the person should know of it, or nothing. */
async function fill(got) {
	const { needs = [], clips = [], settings, media: file, time, send: message } = got;
	const { v: _, do: name, mode: __, ...fields } = message;
	const goOn = here();
	if (name === "scenes.multicam") return makeMulticam(clips, goOn);
	// A model that is made from a description, or gets another face, is the server's work.
	const rest = needs.filter((what) => !HERE.includes(what) || (what === "character" && got.make));
	if (rest.length) {
		const seat = sharedSeat();
		if (!seat) throw Error(serverOnly());
		note(say("Working it out", "Menghitung"));
		await seat.settled();
		const { send: _, ...asked } = got;
		Object.assign(fields, (await givenBy(name, { ...fields, asked: { ...asked, needs: rest } }, goOn)).fields);
		delete fields.asked;
	}
	if (needs.includes("picture")) {
		if (name === "scenes.cover") note(say("Making the cover", "Membuat sampul"));
		fields.picture = await pictureOf(file, time);
	}
	if (needs.includes("colors")) fields.colors = await colorsIn(got);
	if (needs.includes("character") && !got.make) {
		const { bringCharacter } = await import("./characters.js");
		fields.character_file = await bringCharacter(got.of);
		if (!fields.character_file) return;
	}
	let left;
	if (needs.includes("grip")) {
		const { gripOf } = await import("./posing.js");
		const grip = await gripOf(got);
		if (!grip) throw Error(say("This hand can't hold that: it hangs on the same arm.", "Tangan ini tidak bisa memegangnya: itu menempel di lengan yang sama."));
		[fields.x, fields.y, fields.z] = grip.at;
		if (!grip.reaches) left = say("The hand doesn't reach it: the arm is straight and points at it.", "Tangannya tidak sampai: lengannya lurus dan mengarah ke sana.");
	}
	if (needs.includes("beats")) {
		note(say("Listening", "Mendengarkan"));
		const found = await beatsOf(clips[0]);
		if (!found) throw Error(say("There is no steady beat in it.", "Tidak ada ketukan yang tetap."));
		Object.assign(fields, { at: found.at, bar: found.bar });
		if (name === "sound.beats") left = say(`${found.at.length} beats found.`, `${found.at.length} ketukan ditemukan.`);
	}
	if (needs.includes("wave")) {
		fields.wave = {};
		const { wave } = await import("./sound/loud.js");
		for (const clip of clips) {
			fields.wave[clip] = await stoppable(goOn, say("Listening", "Mendengarkan"), async (more) => {
				const [id, settings] = trackOf(got.plays[clip]);
				return soundOfFile("media", id, wave, more, settings);
			});
			if (fields.wave[clip] === null) return;
		}
	}
	if (needs.includes("floor")) {
		fields.floor = await stoppable(goOn, say("Listening to the noise", "Mendengarkan noise-nya"), (more) => floorsOf(got.rooms, more));
		if (!fields.floor) return;
	}
	if (needs.includes("places")) {
		fields.places = await placesFor(clips, goOn);
		if (!fields.places) return;
	}
	if (needs.includes("path")) {
		const { at, x, y, width, height, from, to, face, area, known } = got;
		fields.path = await watched(file, goOn, say("Following", "Mengikuti"), async (url, more, { follow, pathOf }) => pathOf(await follow(url, { at, x, y, width, height, from, to, face, area, known, ...more })));
		if (!fields.path) return;
	}
	if (needs.includes("plate")) {
		const { from, to } = got;
		const made = await watched(file, goOn, say("Looking for what is behind it", "Mencari latar di belakangnya"), (url, more, { findBehind }) => findBehind(url, { from, to, ...more }));
		if (!made) return;
		const name = `${(media.get(file)?.info.name ?? file).replace(/\.[^.]*$/, "")} behind.png`;
		const kept = await takeIn(new File([made.picture], name, { type: "image/png" }), "plate");
		if (!kept) return;
		fields.plate = { media: kept.info.id, of: file, from, to, steady: made.isSteady };
		if (!made.isSteady) left = say("The camera moves here, so the background doesn't line up. Another way to fill the box works better.", "Kameranya bergerak di sini, jadi latarnya tidak pas. Lebih baik isi kotaknya dengan cara lain.");
	}
	if (needs.includes("loud")) {
		fields.loud = {};
		let failed = null;
		for (const key of [file].flat()) {
			const [id] = trackOf(key);
			const name = media.get(id)?.info.name ?? id;
			const found = await stoppable(goOn, `${say("Listening to", "Mendengarkan")} ${name}`, (more) => loudOf(key, got.parts?.[key], more)).catch((error) => ({ failed: error }));
			if (!found) return;
			// Another one may speak.
			if (found.failed) failed = found.failed;
			else fields.loud[key] = found;
		}
		if (failed && !Object.keys(fields.loud).length) throw failed;
	}
	if (needs.includes("typing")) {
		const { typing } = await import("./sound/typing.js");
		fields.typing = [];
		for (const { name: called, keys } of got.sounds) {
			const samples = typing(keys, RATE);
			const made = await takeIn(new File([wavOf(samples, RATE)], `${called}.wav`, { type: "audio/wav" }));
			if (!made) return;
			fields.typing.push({ media: made.info.id, length: samples.length / RATE });
		}
	}
	if (needs.includes("covered")) {
		fields.covered = await stoppable(goOn, say("Listening", "Mendengarkan"), (more) => whatCovers(got.sounds, more));
		if (!fields.covered) return;
	}
	if (needs.includes("shake")) {
		const { from, to } = got;
		fields.shake = await watched(file, goOn, say("Stabilizing", "Menstabilkan"), async (url, more, { measureShake, shakeOf }) => shakeOf(await measureShake(url, { from, to, ...more })));
		if (!fields.shake) return;
		const { width, height } = media.get(file) ?? {};
		if (width) fields.sizes = { ...fields.sizes, [file]: [width, height] };
	}
	if (!needs.includes("measured")) {
		if (!goOn()) return left;
		const made = await post(name, fields);
		// Whose voice has no words was only known with the words of the others.
		if (made?.needs?.includes("loud") && !fields.loud) return fill(made);
		if (made?.select) send({ kind: "pickIn", clips: made.select, more: false });
		// The project has it open: so does the window of who asked for it.
		if (name === "scenes.cover" && made?.scene) {
			send({ kind: "openCut", scene: made.scene });
			note(say("The cover is ready", "Sampulnya sudah jadi"));
		}
		return left ?? made?.told;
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

/** So many recordings are listened to at a time. */
const AT_ONCE = 2;

/** The print (sound/align.js) of each of these, `{ key, source, name, settings }`, by its key: null for one without sound. */
async function printsOf(list, { signal, progress }) {
	const { printOf } = await import("./sound/align.js");
	const out = {};
	const far = list.map(() => 0);
	const left = [...list.entries()];
	// When one can't be read nobody waits for the others.
	const end = new AbortController();
	const stop = () => end.abort();
	signal.addEventListener("abort", stop, { once: true });
	const next = async () => {
		for (let one = left.shift(); one; one = left.shift()) {
			const [i, { key, source, name, settings }] = one;
			const told = (share) => {
				far[i] = share;
				progress(far.reduce((sum, x) => sum + x, 0) / far.length);
			};
			const more = { signal: end.signal, progress: told };
			out[key] = name
				? await plainSound(source, name, printOf, more, settings).catch((error) => {
						if (end.signal.aborted) throw error;
						// The player gets past a damaged place, and a recording with one still lines up.
						return soundOfFile(source, name, printOf, more, settings);
					})
				: null;
		}
	};
	try {
		await Promise.all(Array.from({ length: AT_ONCE }, next));
	} finally {
		signal.removeEventListener("abort", stop);
		stop();
	}
	return out;
}

/** Where the files of these clips began, on a clock they share. Null when the person stopped it. */
async function placesFor(clips, goOn) {
	const list = clips.map((clip) => ({ key: clip, ...fileOf(clip) }));
	const found = await stoppable(goOn, say("Listening", "Mendengarkan"), (more) => printsOf(list, more));
	if (!found) return null;
	const silent = Object.entries(found).filter(([, print]) => !print);
	return { ...(await compared(Object.fromEntries(Object.entries(found).filter(([, print]) => print)))), ...Object.fromEntries(silent.map(([clip]) => [clip, { why: "no-sound" }])) };
}

/** Where recordings belong beside each other, by what is heard in them. */
async function compared(prints) {
	const worker = new Worker(new URL("./places.js", import.meta.url), { type: "module" });
	try {
		return await new Promise((resolve, reject) => {
			worker.onmessage = ({ data }) => resolve(data);
			worker.onerror = (event) => reject(Error(event.message || say("It can't be compared.", "Tidak bisa dibandingkan.")));
			worker.postMessage(prints);
		});
	} finally {
		worker.terminate();
	}
}

/** The same of files of the bin, which no clip plays yet. */
export async function camerasOf(ids) {
	const goOn = here();
	let places = ids.map(() => "");
	try {
		const prints = await stoppable(goOn, say("Listening", "Mendengarkan"), (more) => printsOf(ids.map((id) => ({ key: id, source: "media", name: id, settings: {} })), more));
		if (!prints) return note("");
		if (Object.values(prints).includes(null)) throw Error("one has no sound");
		const found = await compared(prints);
		if (ids.every((id) => found[id]?.sure)) places = ids.map((id) => JSON.stringify(found[id]));
	} catch (error) {
		console.info(`Not lined up by sound: ${error.message}`);
	}
	if (goOn()) send({ kind: "cameras", files: ids, sounds: ids.map((id) => media.get(id)?.what === "sound"), places, now: new Date().toISOString() });
}

/** Makes one clip of these recordings. Where their sound says how they belong together, they are lined up by it. */
async function makeMulticam(clips, goOn) {
	let places = "";
	try {
		const found = await placesFor(clips, goOn);
		if (!found) return;
		if (clips.every((clip) => found[clip]?.sure)) places = JSON.stringify(found);
	} catch (error) {
		console.info(`Not lined up by sound: ${error.message}`);
	}
	if (goOn()) send({ kind: "multicam", clips, places, now: new Date().toISOString() });
}

/** The file a clip plays, `{ source, name, settings }`, or null. */
function fileOf(clip) {
	const film = openFilm();
	const sounds = soundsOf(film);
	const sound = sounds.at(0, Math.ceil(film.seconds * SECOND)).find((one) => one.clip === clip);
	const file = sound ? { source: sound.source, name: sound.name, settings: { "sound.track": sound.settings.all()["sound.track"] } } : null;
	sounds.close();
	return file;
}

/** Gives `hear` the sound of the file a clip plays, from its start and piece by piece. Null when it plays none. */
async function wholeFile(clip, hear, more = {}) {
	const file = fileOf(clip);
	return file && soundOfFile(file.source, file.name, hear, more, file.settings);
}

/** As `soundOfFile`, for what only measures: the samples as the file has them, at its own rate, and hours of them in a fourth of the time. */
async function plainSound(source, name, hear, more, settings = {}, [from, to] = [0, Infinity], silent = null) {
	const address = await addressOf(source === "library" ? "sound" : "media", name);
	if (!address) throw Error(say("This file is gone. Import it again in Media.", "File ini sudah tidak ada. Import lagi di Media."));
	const { openSound } = await import("./sources/pieces.js");
	const sound = await openSound(address, { number: Number(settings["sound.track"]) || 0 }).catch(() => undefined);
	// The player says in its words what is wrong with it.
	if (sound === undefined) return soundOfFile(source, name, hear, more, settings, [from, to], silent);
	if (!sound) return silent ? silent() : null;
	try {
		return await hear(sound.pieces(from, to, more), { rate: sound.rate, faults: () => sound.faults });
	} catch (error) {
		if (more.signal?.aborted) throw error;
		throw Error(say("Part of this sound could not be read. Try again.", "Sebagian suara ini tidak terbaca. Coba lagi."));
	} finally {
		sound.close();
	}
}

/** The file and the settings of "talk#1", which is the second audio track of the file "talk". */
function trackOf(key) {
	const [, id, nth] = key.match(/^(.*?)(?:#(\d+))?$/s);
	return [id, nth ? { "sound.track": Number(nth) } : {}];
}

/** What was listened to, by file and parts: an hour takes the better part of a minute. So many are kept. */
const louds = new Map();
const LOUDS = 12;
let emptied = 0;

/** How loud a file is (sound/loud.js), and only `parts` of it when they are given, `[from, to]` in seconds. */
async function loudOf(key, parts, how) {
	// In another project, or when this one is opened again, an address can have another file.
	if (emptied !== media.emptied) louds.clear();
	emptied = media.emptied;
	const name = JSON.stringify([media.get(trackOf(key)[0])?.url, key, parts ?? null]);
	const known = louds.get(name);
	if (known) return known;
	const loud = await listened(key, parts, how);
	if (how.signal?.aborted) return loud;
	louds.set(name, loud);
	if (louds.size > LOUDS) louds.delete(louds.keys().next().value);
	return loud;
}

async function listened(key, parts, { signal, progress }) {
	const [{ Loudly, soundless }, { each }] = await Promise.all([import("./sound/loud.js"), import("./sound/measure.js")]);
	const [id, settings] = trackOf(key);
	const file = media.get(id);
	const played = parts ?? [[0, (file?.info.len ?? 0) / SECOND]];
	// A video without an audio track is as quiet as can be.
	if (file?.silent) return soundless(played);
	const all = played.reduce((sum, [from, to]) => sum + to - from, 0) || 1;
	let ear = null;
	let done = 0;
	for (const [from, to] of played) {
		let begun = !parts;
		const hear = async (pieces, { faults }) => {
			for await (const { left, right, rate } of each(pieces)) {
				ear ??= new Loudly(rate);
				if (!begun) ear.begin(from);
				begun = true;
				ear.add(left, right);
			}
			// What can't be read comes as silence, and speech would be cut there.
			if (faults().length) throw Error(say("Part of this sound could not be read. Try again.", "Sebagian suara ini tidak terbaca. Coba lagi."));
			return true;
		};
		if ((await plainSound("media", id, hear, { signal, progress: (share) => progress?.((done + share * (to - from)) / all) }, settings, [from, to], () => null)) === null) return soundless(played);
		done += to - from;
	}
	return ear?.result() ?? soundless(played);
}

/** The steady noise of each of these files, `{ file, media, number, parts }`, or null where nobody hears one. */
async function floorsOf(rooms, { signal, progress }) {
	const [{ Listener }, { each }] = await Promise.all([import("./sound/noise.js"), import("./sound/measure.js")]);
	const out = {};
	const all = rooms.reduce((sum, { parts }) => sum + parts.length, 0);
	let done = 0;
	for (const { file, media: id, number, parts } of rooms) {
		let ear = null;
		for (const part of parts) {
			const hear = async (pieces) => {
				for await (const { left, right, rate } of each(pieces)) (ear ??= new Listener(rate)).add(left, right);
			};
			const more = { signal, progress: (share) => progress((done + share) / all) };
			await soundOfFile("media", id, hear, more, number ? { "sound.track": number } : {}, part);
			done++;
		}
		out[file] = ear?.result()?.noise ?? null;
	}
	return out;
}

/** Gives `hear` the sound of a file. `more` is `signal` and `progress`, as `Mix.render` takes them. `settings`: which of its audio tracks. Of a `part` only those seconds. `silent` answers for a file that has no sound: without it that is a fault. */
async function soundOfFile(source, name, hear, more, settings = {}, [from, to] = [0, Infinity], silent = null) {
	const [{ Mix }] = await ears();
	const whole = { clip: "", source, name, start: 0, duration: 0, keepsPitch: false, settings: { all: () => settings }, within: [], buses: [] };
	const mix = new Mix({ address: addressOf, sounds: () => [whole] });
	try {
		const seconds = (await mix.describe(source === "library" ? "sound" : "media", name))?.seconds;
		if (!seconds && silent && !mix.notes.length) return silent();
		if (!seconds) throw Error(mix.notes[0]?.problem ?? say("It can't be read. Try another file.", "Filenya tidak terbaca. Coba file lain."));
		whole.duration = seconds * SECOND;
		whole.points = { count: 2, time: (i) => i * whole.duration, gain: () => 1, media: (i) => i * whole.duration };
		return await hear(mix.render(Math.min(from, seconds), Math.min(to, seconds), more), { rate: mix.rate, faults: () => mix.notes });
	} finally {
		mix.close();
	}
}

/** For each of these sounds the decibels it lacks beside the others, or null when it is heard: `{ key, from, to }`. */
async function whatCovers(list, { signal, progress }) {
	const [{ Mix }, { covered }] = await ears();
	const sounds = soundsOf(openFilm());
	const keyOf = (sound) => [...sound.within, sound.clip].join("/");
	const out = {};
	const only = (takes) => new Mix({ address: addressOf, sounds: (from, to) => sounds.at(from, to).filter(takes) });
	try {
		for (const [i, { key, from, to }] of list.entries()) {
			const alone = only((sound) => keyOf(sound) === key);
			const rest = only((sound) => keyOf(sound) !== key);
			try {
				out[key] = (await covered(alone.render(from, to, { signal }), rest.render(from, to, { signal }), { rate: alone.rate }))?.raise ?? null;
			} finally {
				alone.close();
				rest.close();
			}
			progress((i + 1) / list.length);
		}
		return out;
	} finally {
		sounds.close();
	}
}

/** What `measure` finds in the pictures of a file (measure/README.md). */
function watched(id, goOn, doing, measure) {
	const url = media.get(id)?.url;
	if (!url) throw Error(say("This file is gone. Import it again in Media.", "File ini sudah tidak ada. Import lagi di Media."));
	return stoppable(goOn, doing, async (more) => measure(url, more, await import("./measure/measure.js")));
}

/** Does long `work({ progress, signal })` with a line that says how far it is. Null when the person stopped it or went elsewhere. */
async function stoppable(goOn, doing, work) {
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
		return await work({ progress: told, signal: stop.signal });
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
	if (!file) throw Error(say("This file is gone. Import it again in Media.", "File ini sudah tidak ada. Import lagi di Media."));
	const { width, height } = file;
	const canvas = new OffscreenCanvas(width, height);
	await withFrame(file, seconds, (paint) => paint(canvas.getContext("2d"), width, height));
	const name = `${file.info.name.replace(/\.[^.]*$/, "")} ${Math.round(seconds * 100) / 100} s.png`;
	const made = await takeIn(new File([await canvas.convertToBlob()], name, { type: "image/png" }));
	return made && { media: made.info.id, width, height };
}
