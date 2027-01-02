// The picture and the sound of the film under the playhead, as it is exported: the open scene in a canvas
// (sources/show.js). While it plays, the playhead follows the sound.
import { keptQuality, openFilm, playsAt, projectText, ready, send, where } from "./bridge.js";
import { openEncoder } from "./encode/encode.js";
import { goneFont } from "./get-font.js";
import { held } from "./hands.js";
import { hearLevels, levelsPlay, showLevels } from "./levels.js";
import { addressOf, media, nearestTo, SECOND } from "./media.js";
import { sendQuick } from "./quick.js";
import { pictureCame } from "./quiet.js";
import { ear, onHeardOtherwise } from "./sound/ear.js";
import { hasServer } from "./server-there.js";
import { make as effects, ready as effectsReady } from "./sound/sound.js";
import * as drawer from "./sources/show.js";
import { space3d } from "./space/source.js";
import { tellSizes } from "./wants.js";
import { say, titleOf } from "./words.js";

/** Finer than this no screen of today needs the preview. */
const SHARPEST = 3;
/** The longest side that is drawn of a picture that is seen closer, in pixels, unless it has more itself. */
const MOST = 2560;
/** What is held in a hand has little power for a small picture. */
const SHARPEST_IN_HAND = 2;
/** A card lost more often than this within a minute is lost by what is drawn: another one helps no more. */
const MOST_LOSSES = 5;
/** The seconds it waits each time before it asks for another card: three minutes, as a browser may give none for two. */
const WAITS = [0, 0.5, 1, 2, 4, 8, 15, 30, 60, 60];
/** Where a computer is too slow for the film, the playhead on the timeline moves this often, in milliseconds. */
const SELDOM = 250;
/** What cannot be shown is said after so many milliseconds, if it is still so. */
const SOON = 400;
const { Show } = drawer;

export class Screen {
	#inside;
	#device;
	/** When cards were lost within the last minute. */
	#losses = [];
	/** Why nothing is drawn any more, for a person: empty as long as there is a card, or another one may still come. */
	gone = "";
	/** Called after each new picture. */
	drew = () => {};
	#film = null;
	#show = null;
	/** The last frame of the interface that asked, with the size of the box: for a film that is still opening. */
	#asked = null;
	#files = -1;
	/** The videos that had a small copy when it was told last. */
	#light = new Set();
	/** Where the files were that the film was shown with, by id. */
	#urls = new Map();
	#seen = "";
	#size = "";
	#plays = false;
	/** How fast it plays, less than 0 backwards: `pace` of the report. */
	#pace = 1;
	/** Backwards: since when, and from which second. */
	#back = null;
	/** Which time it plays: what watched an earlier one ends. */
	#run = 0;
	/** The playhead this told the interface, or was told by it. */
	#at = -1;
	#told = new Set();
	/** A whole picture was there. */
	#isSeen = false;
	/** The clock of what is told next. */
	#telling = null;
	/** The state of the parts when the selected texts were measured last, and whether that is to come. */
	#chrome = -1;
	#measures = false;
	/** The context that plays, and the volume of the preview in it. */
	#speaker = null;
	#silent = false;
	#from = null;
	/** Pictures of the film in a second. */
	#rate = 30;

	/** Answers a screen in this box. Fails where the browser has no graphics card to draw films with. */
	static async open(inside) {
		return new Screen(inside, await newDevice());
	}

	constructor(inside, device) {
		this.#inside = inside;
		this.#take(device);
		onHeardOtherwise(() => this.#show?.changed());
		playsAt(() => this.#passed());
		showLevels().catch((error) => console.info(`No meter: ${error.message}`));
	}

	/** Where the sound goes: the meter hears it as it is, the loudspeaker as loud as the preview is. */
	#output(context) {
		if (this.#speaker?.context !== context) {
			const all = new GainNode(context);
			const loud = new GainNode(context, { gain: this.#silent ? 0 : 1 });
			all.connect(loud).connect(context.destination);
			this.#speaker = { context, all, loud };
			// As in a file: what is too loud together is turned down and does not break.
			effectsReady(context).then(() => {
				all.disconnect(loud);
				all.connect(effects(context, { limitOn: true, limitCeiling: -0.3 })).connect(loud);
			}, () => {});
			hearLevels(context, all).catch((error) => console.info(`No meter: ${error.message}`));
		}
		return this.#speaker.all;
	}

	/** The preview is silent while somebody records a voice. */
	mute(on) {
		this.#silent = on;
		if (this.#speaker) this.#speaker.loud.gain.value = on ? 0 : 1;
	}

	/** The open 3D scene is seen from there, but never in what is saved; null: through its camera. */
	lookFrom(camera) {
		this.#from = camera;
		this.#show?.lookFrom(camera);
	}

	/** The second that is seen and heard now. */
	get clock() {
		return this.#show?.time ?? 0;
	}

	show(state, size) {
		this.#asked = [state, size];
		this.#rate = state.fps || 30;
		const film = openFilm();
		if (film !== this.#film) this.#use(film);
		const show = this.#show;
		if (!show) return;
		if (this.#files !== media.changes) {
			this.#files = media.changes;
			film.files(media.facts());
			for (const { info, light } of media.all())
				if (!!light !== this.#light.has(info.id)) {
					this.#light[light ? "add" : "delete"](info.id);
					show.light?.(info.id);
				}
			for (const { info, url } of media.all()) {
				// Another file under the same id: what was read of the old one goes.
				if (this.#urls.has(info.id) && this.#urls.get(info.id) !== url) show.forget(info.id);
				this.#urls.set(info.id, url);
			}
			// A clip can be there before its file is.
			for (const name of new Set(show.notes.map((note) => note.name))) if (media.get(name)) show.forget(name);
			this.#seen = "";
		}
		const scale = Math.min(devicePixelRatio || 1, held().fingers ? SHARPEST_IN_HAND : SHARPEST);
		// A picture seen very close gets no more pixels than it has.
		const sharp = Math.min(scale, Math.max(state.width, state.height, MOST) / Math.max(...size, 1));
		const pixels = size.map((v) => Math.round(v * sharp));
		if (String(pixels) !== this.#size && pixels.every(Boolean)) {
			this.#size = String(pixels);
			show.resize(...pixels);
		}
		// Somebody else moved the playhead: the person, or a step that made the film shorter.
		const jumped = state.playhead !== this.#at;
		this.#at = state.playhead;
		const seconds = state.playhead / SECOND;
		const stops = !state.playing && this.#plays;
		const pace = state.pace ?? 1;
		if (stops || (this.#plays && pace !== this.#pace)) this.pause();
		this.#pace = pace;
		if (state.playing && !this.#plays) {
			if (pace < 0) this.#playBack(show, seconds);
			else this.#play(show, seconds, pace);
		} else if (jumped && this.#back) this.#back = { since: performance.now(), from: seconds };
		else if (jumped || stops) show.follow(seconds);
		const now = `${state.opened}/${state.revision}/${state.path}/${state.cut}`;
		if (now !== this.#seen) {
			this.#seen = now;
			show.changedAgain();
		}
		if (state.chrome !== this.#chrome) {
			this.#chrome = state.chrome;
			this.#measure();
		}
	}

	/** Measures the selected texts, once for all that happens in a moment. */
	#measure() {
		if (this.#measures || this.#plays) return;
		this.#measures = true;
		setTimeout(() => {
			this.#measures = false;
			if (ready() && this.#show && !this.#plays) tellSizes(this.textSizes(where().picked ?? []));
		}, 50);
	}

	/** Backwards there is no sound to follow: each picture is gone to, as when the playhead is dragged. */
	#playBack(show, seconds) {
		this.#plays = true;
		const run = ++this.#run;
		let last = -1;
		this.#back = { since: performance.now(), from: seconds };
		const follow = (now) => {
			if (run !== this.#run || !this.#back || show !== this.#show) return;
			const { since, from } = this.#back;
			const at = Math.max(0, Math.round((from + (Math.max(0, now - since) / 1000) * this.#pace) * SECOND));
			// Once for each picture of the film, as below; its start is told of in any case, for that is where it ends.
			const picture = Math.floor((at / SECOND) * this.#rate + 0.001);
			if (at === 0 || (at !== this.#at && (picture !== last || held().phone))) {
				last = picture;
				this.#at = at;
				show.follow(at / SECOND);
				sendQuick({ kind: "playedTo", at });
			}
			requestAnimationFrame(follow);
		};
		requestAnimationFrame(follow);
	}

	#play(show, seconds, pace) {
		this.#plays = true;
		const run = ++this.#run;
		levelsPlay(true);
		show.play(seconds, pace).catch((error) => {
			if (show !== this.#show || run !== this.#run) return;
			send({ kind: "pause" });
			send({ kind: "note", text: error.message });
		});
		let last = -1;
		let told = -Infinity;
		const follow = () => {
			if (run !== this.#run || show !== this.#show) return;
			const at = Math.round(show.time * SECOND);
			// The interface is drawn once for each picture of the film: more often costs as much as the film itself. On a
			// phone the tracks run under the playhead, as smoothly as the screen can. The end lies between two pictures.
			const picture = Math.floor((at / SECOND) * this.#rate + 0.001);
			// The timeline is as large as the window, and to put it on the screen can take longer than the film: one that is
			// behind comes first. Before a press the place is told in any case.
			const now = performance.now();
			const isDue = show.isBehind ? now - told >= SELDOM : picture !== last || held().phone;
			if (at !== this.#at && (isDue || !show.playing)) {
				last = picture;
				told = now;
				this.#at = at;
				sendQuick({ kind: "playedTo", at });
			}
			requestAnimationFrame(follow);
		};
		requestAnimationFrame(follow);
	}

	/** Where the film is while it plays forwards and the interface does not know that, in ticks, or null. */
	#passed() {
		const show = this.#show;
		if (!this.#plays || this.#back || !show?.playing) return null;
		const at = Math.round(show.time * SECOND);
		if (at === this.#at) return null;
		this.#at = at;
		return at;
	}

	/** Stops at once, without waiting for the next frame. */
	pause() {
		if (this.#plays) levelsPlay(false);
		this.#plays = false;
		this.#run += 1;
		this.#back = null;
		this.#show?.stop();
	}

	/** Every window of the module has a film of its own, with a canvas of its own. */
	#use(film) {
		this.#close();
		this.#film = film;
		if (!film) return;
		const canvas = document.createElement("canvas");
		const device = this.#device;
		canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:contain";
		Show.open({ canvas, film, address: addressOf, near: nearestTo, device, space: space3d, quality: keptQuality(), weak: held().phone, output: (context) => this.#output(context), ear, told: (what) => this.#hear(what) }).then(
			(show) => {
				if (film !== this.#film) {
					close(show);
					return;
				}
				this.#show = show;
				if (this.#from) show.lookFrom(this.#from);
				// Another card came while it opened.
				if (device !== this.#device) show.use(this.#device);
				this.#light.clear();
				this.#urls.clear();
				this.#inside.append(canvas);
				this.show(...this.#asked);
			},
			(error) => send({ kind: "note", text: error.message }),
		);
	}

	#take(device) {
		this.#device = device;
		this.gone = "";
		device.lost.then((info) => this.#lost(info));
		device.addEventListener("uncapturederror", ({ error }) => sayFault(error));
	}

	/** The card went away. A browser needs seconds until it gives one again when its own process for it stopped. */
	async #lost({ reason, message }) {
		console.info(`The preview lost the graphics card: ${reason}. ${message}`);
		const now = performance.now();
		this.#losses = [...this.#losses.filter((at) => now - at < 60000), now];
		let why = "it was lost again and again";
		for (const wait of this.#losses.length > MOST_LOSSES ? [] : WAITS) {
			if (wait === 8) send({ kind: "note", text: say("The preview waits for the graphics card.", "Pratinjau menunggu kartu grafis.") });
			await new Promise((done) => setTimeout(done, wait * 1000));
			try {
				this.#take(await newDevice());
				this.#show?.use(this.#device);
				return;
			} catch (error) {
				why = error.message;
			}
		}
		console.info(`No other graphics card: ${why}`);
		this.gone = say("The preview lost the graphics card. Restart the browser.", "Pratinjau kehilangan kartu grafis. Buka ulang browsernya.");
		send({ kind: "note", text: this.gone });
	}

	#hear({ kind }) {
		if (kind === "picture") {
			this.#measure();
			// The page starts with a project in which there is nothing.
			if (!this.#isSeen && this.#show?.isSettled && this.#film?.seconds > 0) {
				this.#isSeen = true;
				pictureCame();
			}
			queueMicrotask(() => this.drew());
		}
		if (kind === "note") this.#tellSoon();
	}

	/** Tells what cannot be shown and why. Not at once: the files and fonts of a project that opens come after its first picture. */
	#tellSoon() {
		this.#telling ??= setTimeout(() => {
			this.#telling = null;
			if (media.coming || media.returning.size) return this.#tellSoon();
			for (const { name, problem, instead } of this.#show?.notes ?? []) {
				// Which files are missing stands on a card (missing.js).
				if (media.gone.some((one) => one.id === name)) continue;
				const text = instead ? goneFont(name, instead) : problem.endsWith("it has no address.") && !media.get(name) ? say("A file of this project is missing", "Ada file proyek ini yang hilang") : `${media.get(name)?.info.name ?? name}: ${problem}`;
				if (this.#told.has(text)) continue;
				this.#told.add(text);
				send({ kind: "note", text });
			}
		}, SOON);
	}

	#close() {
		this.pause();
		if (this.#show) close(this.#show);
		this.#show = null;
		this.#inside.replaceChildren();
		this.#files = -1;
		this.#at = -1;
		this.#size = "";
		this.#seen = "";
	}

	/** Writes a film as a video, with what `Show.export` takes. The preview goes on. */
	export(how) {
		if (!this.#show) throw Error("The preview is still opening. Try again in a moment.");
		return this.#show.export({ ...how, ...(hasServer && { encoder: (more) => openEncoder({ ...more, address: new URL("../encode", import.meta.url) }) }) });
	}

	/** Looks through a file that was written, with the settings it was written with. */
	look(how) {
		return this.#show?.look?.(how);
	}

	get formats() {
		return drawer.FORMATS ?? ["mp4"];
	}

	set quality(name) {
		if (this.#show) this.#show.quality = name;
	}

	/** The picture under the playhead as a PNG, as large as the film: `{ blob, name, notes }`. */
	async png(transparent) {
		const { bytes, type, name, notes } = await this.#show.save({ transparent, name: titleOf(JSON.parse(projectText()).metadata?.name) });
		return { blob: new Blob([bytes], { type }), name, notes: notes.map(({ problem }) => problem) };
	}

	/** How large these texts are drawn, and where the middle of each is from the place of its clip: `{ clip: [width, height, x, y] }`. */
	textSizes(clips) {
		const sizes = this.#show?.textSizes(clips) ?? {};
		const middles = this.#show?.textMiddles?.(clips) ?? {};
		return Object.fromEntries(Object.entries(sizes).map(([clip, size]) => [clip, [...size, ...(middles[clip] ?? [0, 0])]]));
	}

	/** Somebody types in this text on the picture, or in none any more: `Show.typeIn`. */
	typeIn(clip, words) {
		this.#show?.typeIn?.(clip, words);
	}

	/** Where its letters stand now, or null: `Show.written`. */
	get written() {
		return this.#show?.written ?? null;
	}

	get draws() {
		return !!this.#show;
	}

	/** The picture that is shown now or that of another film, as large as asked. */
	still(how) {
		return this.#show.still(how);
	}

	/** Several pictures of a film that stays as it is: see `stills` of the drawer. */
	stills(how) {
		return this.#show.stills(how);
	}

	/** What it shows, for the checks. */
	get picture() {
		const show = this.#show;
		return show && { seconds: show.playing ? show.time : show.shown, moving: show.playing, left: show.stats.left, notes: show.notes };
	}

	get waits() {
		return this.#show?.waits ?? null;
	}

	/** Writes down the slowest pictures while it plays, for who looks for where a film stops: `measure()`, play, `measured`. */
	measure(most) {
		this.#show?.measure(most);
	}

	get measured() {
		return this.#show?.measured?.list ?? null;
	}

	get sounds() {
		return [];
	}
}

async function newDevice() {
	const adapter =
		(await navigator.gpu.requestAdapter({ powerPreference: "high-performance" })) ??
		(await navigator.gpu.requestAdapter({ forceFallbackAdapter: true }));
	if (!adapter) throw Error("no graphics card for WebGPU");
	return adapter.requestDevice();
}

const faults = new Set();
/** What a card refused is said once: it can come again with every frame. */
function sayFault({ constructor, message }) {
	if (faults.size >= 20 || faults.has(message)) return;
	faults.add(message);
	console.info(`The graphics card refused something (${constructor.name}): ${message}`);
}

/** The memory of a module that trapped can't be given back. */
function close(show) {
	try {
		show.close();
	} catch (error) {
		console.info(`A film closed badly: ${error.message}`);
	}
}
