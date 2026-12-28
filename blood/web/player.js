// Plays the files the interface names (`Play` in editor/plays.blood): a `video` or `audio` for every
// clip that can be heard or seen, and of the pictures the one on top.
import { media } from "./media.js";

/**
 * How many seconds a playing file may be off the timeline. From the first on it goes a little faster or
 * slower until it is closer than the second, which nobody hears. From the third on it jumps.
 */
const [DRIFTS, CLOSE, JUMPS] = [0.04, 0.015, 0.3];
const HURRY = 0.1;
/** Files that played last and may come back soon stay open, up to so many. */
const MOST_RESTING = 6;
/** What browsers can play faster or slower. */
const RATES = [0.0625, 16];
const FILL =
	"position:absolute;inset:0;width:100%;height:100%;object-fit:contain;visibility:hidden;";

export class Player {
	#inside;
	/** The parts that play, by the key of their clip. */
	#parts = new Map();
	#resting = [];
	#shown = null;
	#again = null;
	#sound = null;

	/** `inside` is the box the picture is shown in. */
	constructor(inside) {
		this.#inside = inside;
	}

	/** Plays `list`, or shows the picture of that moment when it is not `playing`. */
	show(list, playing, size) {
		this.#again = () => this.show(list, playing, size);
		const wanted = new Map();
		for (const play of list) {
			const file = media.get(play.media);
			if (file && (playing || play.picture)) wanted.set(play.key, play);
		}
		for (const [key, part] of this.#parts)
			if (wanted.get(key)?.media !== part.media) this.#rest(key, part);
		let top = null;
		for (const play of wanted.values()) {
			const part = this.#part(play);
			if (part.timed) this.#set(part, play, playing);
			if (play.picture && play.wait === 0) top = { part, play };
		}
		this.#uncover(top, size);
		this.#tidy();
	}

	/** Stops everything at once, without waiting for the next frame. */
	pause() {
		this.#again = () => {};
		for (const { timed, view } of this.#parts.values()) if (timed) view.pause();
	}

	/** Lets go of every file. */
	close() {
		this.#again = () => {};
		for (const part of [...this.#parts.values(), ...this.#resting]) close(part);
		this.#parts.clear();
		this.#resting = [];
		this.#shown = null;
		this.#sound?.close();
	}

	/** What the picture shows now, for the checks: the file and its second. */
	get picture() {
		const part = this.#shown;
		if (!part) return null;
		return {
			media: part.media,
			seconds: part.timed ? part.view.currentTime : part.seconds,
			moving: !!part.timed && !part.view.paused,
		};
	}

	/** What can be heard now, for the checks. */
	get sounds() {
		return [...this.#parts.values()]
			.filter(({ timed, view }) => timed && !view.paused && !view.muted)
			.map(({ media, view, amplifier }) => ({
				media,
				seconds: view.currentTime,
				gain: amplifier ? amplifier.gain.value : view.volume,
			}));
	}

	#part({ key, media: id }) {
		const known = this.#parts.get(key);
		if (known) return known;
		const at = this.#resting.findIndex((part) => part.media === id);
		const part = at < 0 ? this.#open(id) : this.#resting.splice(at, 1)[0];
		this.#parts.set(key, part);
		return part;
	}

	#open(id) {
		const { what, url, paint } = media.get(id);
		if (paint) return this.#add({ media: id, paint }, "canvas");
		if (what === "image") {
			const part = this.#add({ media: id }, "img");
			part.view.src = url;
			part.view.onload = () => this.#again();
			return part;
		}
		const part = this.#add(
			{ media: id, timed: true },
			what === "sound" ? "audio" : "video",
		);
		const { view } = part;
		view.playsInline = true;
		view.preload = "auto";
		view.src = url;
		// The next jump waits for this one, else dragging fast would never show a picture.
		view.onseeked = () => this.#again();
		view.onloadeddata = () => this.#again();
		return part;
	}

	#add(part, tag) {
		part.view = document.createElement(tag);
		part.view.style.cssText = FILL;
		this.#inside.append(part.view);
		return part;
	}

	#rest(key, part) {
		this.#parts.delete(key);
		if (part.timed && !part.view.paused) part.view.pause();
		this.#resting.push(part);
	}

	/** Lets go of files of another project, and of those that rested longest. */
	#tidy() {
		let extra = this.#resting.length - MOST_RESTING;
		this.#resting = this.#resting.filter((part) => {
			if (part === this.#shown) return true;
			if (extra <= 0 && media.get(part.media)) return true;
			extra--;
			close(part);
			return false;
		});
	}

	#set(part, { at, rate, gain, wait }, playing) {
		const { view } = part;
		const goes = playing && wait === 0 && rate > 0;
		if (view.readyState === 0) return;
		if (goes) {
			this.#volume(part, gain);
			const speed = Math.min(Math.max(rate, RATES[0]), RATES[1]);
			const behind = (at - view.currentTime) / speed;
			const off = Math.abs(behind);
			if (off < CLOSE || off > JUMPS) part.hurry = 0;
			else if (off > DRIFTS) part.hurry = Math.sign(behind) * HURRY;
			const wanted = speed * (1 + (part.hurry ?? 0));
			if (view.playbackRate !== wanted) view.playbackRate = wanted;
			if (view.paused && !view.ended) start(view);
			if (!view.seeking && off > JUMPS) view.currentTime = at;
			return;
		}
		if (!view.paused) view.pause();
		if (!view.seeking && Math.abs(view.currentTime - at) > 0.01)
			view.currentTime = at;
	}

	/** An element only goes up to 1. Louder than its file, the sound goes through an amplifier. */
	#volume(part, gain) {
		const { view } = part;
		if (gain > 1 && !part.amplifier) {
			this.#sound ??= new AudioContext();
			part.amplifier = this.#sound.createGain();
			this.#sound
				.createMediaElementSource(view)
				.connect(part.amplifier)
				.connect(this.#sound.destination);
		}
		if (this.#sound?.state === "suspended") this.#sound.resume();
		if (part.amplifier) part.amplifier.gain.value = gain;
		view.volume = part.amplifier ? 1 : gain;
		view.muted = gain === 0;
	}

	/** Shows the picture on top. The one before stays until this one has something to show. */
	#uncover(top, size) {
		const next = top?.part ?? null;
		if (next?.paint) paintInto(next, top.play.at, size);
		if (next && next !== this.#shown && !hasPicture(next)) return;
		if (next !== this.#shown) {
			if (this.#shown) this.#shown.view.style.visibility = "hidden";
			this.#shown = next;
			if (next) next.view.style.visibility = "";
		}
	}
}

/** Without its source, the browser gives back the decoder and the memory of a file. */
function close({ view, timed, paint, amplifier }) {
	view.onseeked = view.onloadeddata = view.onload = null;
	if (!paint) view.removeAttribute("src");
	if (timed) view.load();
	amplifier?.disconnect();
	view.remove();
}

function hasPicture({ view, timed, paint }) {
	if (paint) return true;
	if (!timed) return view.complete && view.naturalWidth > 0;
	return view.readyState >= 2 && !view.seeking;
}

function paintInto(part, seconds, size) {
	const scale = Math.min(devicePixelRatio || 1, 3);
	const [width, height] = size.map((v) => Math.round(v * scale));
	const wanted = `${seconds}/${width}/${height}`;
	if (part.painted === wanted || !width || !height) return;
	const { view } = part;
	if (view.width !== width || view.height !== height) {
		view.width = width;
		view.height = height;
	}
	part.paint(view.getContext("2d"), width, height, seconds);
	part.painted = wanted;
	part.seconds = seconds;
}

/** Without a click on the page first, a browser only plays silently. */
function start(view) {
	view.play().catch((error) => {
		if (error.name !== "NotAllowedError") return;
		view.muted = true;
		view.play().catch(() => {});
	});
}
