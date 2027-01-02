// Makes a film that an agent asked for while no person is there (server/films.js): in a browser nobody sees, or in a page
// that has the project open. It is the same film a person gets with Export, of the project as it was when the agent
// asked. Then the page looks through it as after an export, and sends the file and what it found to the server.
import { frozenFilm, projectText } from "./bridge.js";
import { media } from "./media.js";
import { pauseCopies } from "./small.js";
import { keepFonts } from "./wants.js";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** The preview draws the film, and is loaded after the page. A hot computer, or one without a card, takes long for it. */
const STARTS = 120000;
/** The server hears so often that the page goes on. Away so many times one after another, it ended: nobody waits. */
const BEAT = 2000;
const MISSES = 15;
/** A film up to so many seconds is looked through picture by picture. */
const WHOLE = 180;
/** The parts of the work: to write it, to look through it, to send it. */
const [WRITTEN, LOOKED] = [0.8, 0.97];

/** Asks the server about the film `id`, or tells it something. */
async function tell(id, body) {
	const response = await fetch(new URL(`../films/${encodeURIComponent(id)}`, location.href), { cache: "no-store", ...body });
	const answer = await response.json().catch(() => ({}));
	if (!response.ok) throw Object.assign(Error(answer.why ?? `The server answered ${response.status}.`), { status: response.status });
	return answer;
}
const say = (id, what) => tell(id, { method: "POST", body: JSON.stringify(what) });

/** A file of this page's own to write to, which no memory holds, and what takes it away again. */
async function roomFor(name) {
	const folder = await navigator.storage?.getDirectory?.().catch(() => null);
	const file = await folder?.getFileHandle(name, { create: true }).catch(() => null);
	// Without `createWritable` the film is kept in memory.
	return file?.createWritable ? { file, clear: () => folder.removeEntry(name).catch(() => {}) } : { file: null, clear: () => {} };
}

/** Moments of the film, each as a PNG in base64, and what could not be shown in them. */
async function shotsOf(player, film, { at, width, height }, signal) {
	const pictures = [];
	const notes = new Set();
	const canvas = new OffscreenCanvas(width, height);
	const ink = canvas.getContext("2d", { alpha: false });
	for (const seconds of at) {
		signal.throwIfAborted();
		const missing = [];
		const picture = await player.still({ seconds, width, height, film, notes: missing });
		ink.drawImage(picture, 0, 0);
		picture.close();
		pictures.push(bytesToText(new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer())));
		for (const one of missing) notes.add(one?.name ? `${media.get(one.name)?.info.name ?? one.name}: ${one.problem}` : String(one?.problem ?? one));
	}
	return { pictures, notes: [...notes] };
}
/** Bytes in base64, a piece at a time: a call takes only so many arguments. */
function bytesToText(bytes) {
	let text = "";
	for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
	return btoa(text);
}

/** The server knows by itself that this goes on. Its own browser is ended before it could say that it is over. */
export async function makeAsked(id, player) {
	let asked;
	try {
		asked = await tell(id);
	} catch (error) {
		// Another page has it, or nobody waits any more.
		if (error.status === 409 || error.status === 410) return;
		throw error;
	}
	const stop = new AbortController();
	let part = 0;
	let missed = 0;
	const beats = setInterval(async () => {
		try {
			await say(id, { part });
			missed = 0;
		} catch ({ status }) {
			missed = status ? 0 : missed + 1;
			if (status === 410 || missed >= MISSES) stop.abort(Error("Nobody waits for it any more."));
		}
	}, BEAT);
	/** Waits until the preview can make a film: at first, and when its graphics were lost since, as in a laptop that slept. What it slept does not count. */
	const ready = async () => {
		for (let waited = 0; !(player.export && player.draws); waited += 100) {
			stop.signal.throwIfAborted();
			if (waited > STARTS) throw Error(player.missing || "The preview did not start.");
			await wait(100);
		}
	};
	const goOn = pauseCopies();
	let film = null;
	let room = null;
	let release = () => {};
	try {
		await ready();
		await media.coming;
		const { plan, scene, text } = asked;
		release = keepFonts(text ?? projectText());
		const [top, under] = plan.fps ?? [30, 1];
		film = await frozenFilm(media.facts(), { text, scene });
		if (plan.as === "shots") {
			await say(id, { done: await shotsOf(player, film, plan, stop.signal) });
			return;
		}
		room = await roomFor(`film-${id}`);
		const how = {
			film,
			as: plan.as,
			from: plan.from,
			to: plan.to,
			...(plan.width && { width: plan.width, height: plan.height, fps: top / under }),
			bitrate: plan.bitrate,
			colors: plan.colors,
			loop: plan.loop,
			sound: !!plan.sound,
			loudness: plan.sound?.loudness,
			ceiling: plan.sound?.ceiling,
			gently: plan.pace === "gentle",
			signal: stop.signal,
		};
		await ready();
		const written = await player.export({ ...how, ...(room.file && { file: room.file }), progress: (share) => (part = WRITTEN * share) });
		const file = room.file ? await room.file.getFile() : new Blob([written.bytes]);
		const notes = written.notes.map(({ name, problem }) => (name ? `${media.get(name)?.info.name ?? name}: ${problem}` : problem));
		const seen = await player.look({ ...how, file, whole: plan.to - plan.from <= WHOLE, progress: (share) => (part = WRITTEN + (LOOKED - WRITTEN) * share) }).catch((error) => {
			if (stop.signal.aborted) throw error;
			notes.push(`The file was not looked through: ${error.message}`);
			return null;
		});
		part = LOOKED;
		await tell(id, { method: "PUT", body: file });
		await say(id, { done: { found: (seen?.found ?? []).map(({ kind, from, to, text }) => ({ kind, from, to, text })), notes: [...new Set(notes)] } });
	} catch (error) {
		if (!stop.signal.aborted) await say(id, { failed: error.message });
	} finally {
		clearInterval(beats);
		goOn();
		release();
		film?.close();
		await room?.clear();
	}
}
