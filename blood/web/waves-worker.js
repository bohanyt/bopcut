// The worker of waves.js: hears files beside the page, and keeps what it heard in this browser, so that a file is heard
// once and not each time its project opens.
import { mp3Front } from "./sources/mp3-front.js";
import { partsOf } from "./sources/parts.js";
import { Tops } from "./tops.js";

const CACHE = 8 * 1024 * 1024;
/** What is new is told this often at most, in milliseconds. */
const EVERY = 200;
/** So many files are kept. Those that were not looked at for longest go. */
const MOST = 400;
/** Goes up when the tops are made in another way. */
const FORM = 2;

const done = (request) =>
	new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

const opened = (async () => {
	const asked = indexedDB.open("bopcut-waves", 1);
	asked.onupgradeneeded = () => asked.result.createObjectStore("waves", { keyPath: "key" }).createIndex("used", "used");
	return await done(asked);
})().catch(() => null);

const store = async (mode) => (await opened)?.transaction("waves", mode).objectStore("waves");

async function kept(key) {
	try {
		const found = await done((await store("readonly")).get(key));
		if (found) (await store("readwrite")).put({ ...found, used: Date.now() });
		return found?.tops ?? null;
	} catch {
		return null;
	}
}

async function keep(key, tops) {
	try {
		const waves = await store("readwrite");
		waves.put({ key, tops, used: Date.now() });
		let over = (await done(waves.count())) - MOST;
		if (over <= 0) return;
		waves.index("used").openCursor().onsuccess = ({ target: { result } }) => {
			if (!result || over-- <= 0) return;
			result.delete();
			result.continue();
		};
	} catch {
		// Without room it is heard again the next time.
	}
}

/** A name for the bytes at an address, or null where nobody gives one. */
async function nameOf(address) {
	if (!/^https?:/.test(address)) return null;
	try {
		const response = await fetch(address, { headers: { Range: "bytes=0-0" } });
		response.body?.cancel();
		return response.ok ? response.headers.get("ETag") : null;
	} catch {
		return null;
	}
}

async function hear({ key, address, track: number, reader }) {
	const name = await nameOf(address);
	const place = name && [FORM, address, number, name].join(" ");
	const known = place && (await kept(place));
	if (known) return postMessage({ key, tops: known, whole: true, kept: true });
	const { ALL_FORMATS, AudioSampleSink, Input, UrlSource } = await import(reader);
	const { fetchFn, isGone } = partsOf(() => {});
	const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(address, { maxCacheSize: CACHE, fetchFn, getRetryDelay: (tries) => (tries < 2 && !isGone() ? 0.3 : null) }) });
	try {
		const track = (number && (await input.getAudioTracks())[number]) || (await input.getPrimaryAudioTrack());
		if (!track) return postMessage({ key, tops: new Uint8Array(0), whole: true });
		if (!(await track.canDecode())) throw Error(`this browser cannot decode it${track.codec ? ` (${track.codec})` : ""}`);
		const tops = new Tops();
		const all = [];
		let told = performance.now();
		const tell = (whole) => {
			const next = tops.take(whole);
			told = performance.now();
			all.push(next);
			postMessage({ key, tops: next, whole });
		};
		const front = track.codec === "mp3" ? (await mp3Front(address)) / track.sampleRate : 0;
		let channels = [];
		for await (const sample of new AudioSampleSink(track).samples()) {
			const { numberOfFrames: count, numberOfChannels: many } = sample;
			if (channels.length !== many || channels[0].length < count) channels = Array.from({ length: many }, () => new Float32Array(count));
			channels.forEach((channel, planeIndex) => sample.copyTo(channel, { planeIndex, format: "f32-planar" }));
			tops.add(channels[0].length === count ? channels : channels.map((channel) => channel.subarray(0, count)), sample.timestamp - front, sample.sampleRate);
			sample.close();
			if (performance.now() - told > EVERY) tell(false);
		}
		tell(true);
		if (place) await keep(place, new Uint8Array(await new Blob(all).arrayBuffer()));
	} finally {
		input.dispose();
	}
}

self.onmessage = ({ data }) => hear(data).catch((error) => postMessage({ key: data.key, error: String(error?.message ?? error) }));
