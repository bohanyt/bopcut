// Records a voice: what the parts of the Sounds tab do (blood/sound/recorder.blood). The page gives it the preview, the
// server and a way to draw; README.md has the list.

import { Clocks } from "./clocks.js";
import { zip } from "./files.js";
import { Keeper } from "./keep.js";
import { Follower, linesOf } from "./lines.js";
import { judge, Listener, Pulse } from "./listen.js";
import { microphones, nameOf, openMicrophone, watchMicrophones } from "./microphone.js";
import { frameAt, layOut, samplesOf, wav } from "./track.js";

/** Milliseconds between two tries to reach a server that is away. */
const AGAIN = 5000;
/** So often is a microphone that gives nothing opened again: one that is muted gives nothing either, and stays so. */
const TRIES = 2;
/** So long is a person told while they record that nothing was heard, in milliseconds. */
const WOKE = 6000;
/** So long does the last word need from the microphone to the disk. Milliseconds. */
const LAST_WORD = 300;
/** Shorter than this is a press by mistake. Seconds. */
const NOTHING = 0.2;
export const COUNTS = [0, 1, 3, 5];
/** Ticks of the project. */
const SECOND = 120_000;
const REMEMBERED = "bopcut-voice";

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** The project said no, and will say no again. Anything else that fails is a server that is away. */
export class Refused extends Error {}

export class Recorder {
	#page;
	#keep;
	#open;
	#list;
	#now;
	#steady;
	#wait;
	/** The frame after the last piece of the take, or null before the first. */
	#end = null;
	#mic = null;
	#listener = null;
	/** Whether the microphone gives anything at all, its last piece, and how often it was opened again. */
	#pulse = null;
	#last = null;
	#tries = 0;
	/** Until when a person is told that it gave nothing for a while. */
	#woke = 0;
	/** Goes up with everything a person does: what still waits for something older gives up. */
	#turn = 0;
	#phase = "idle";
	#told = "";
	/** The seconds that were drawn last. */
	#shown = 0;
	#devices = [];
	/** The name of the microphone that is open. */
	#name = "";
	/** The chosen microphone that was not there: a person is told once, until it was back. */
	#missed = "";
	#count = 0;
	/** Set while the film goes back for a take that starts over; "stop" when a person ended it meanwhile. */
	#over = "";
	/** The take that is being made or saved, with the writes that are still going on. */
	#take = null;
	#writes = new Set();
	/** The take when it is done: `{ parts, rate, from, to, length, problem, pauses, saves }`. */
	#made = null;
	/**
	 * The takes of one clip that a person compares until they are done: `{ project, scene, clip, instead, between, at, end,
	 * media, takes, sounds }`. `media` is the one that plays, and `takes` are all, each `{ media, length, name }`. `#follow`
	 * reads these two, and where the clip lies, from the project. `sounds` has by file what was heard in those that were
	 * made here: `{ told, pauses, saves }`.
	 */
	#review = null;
	/** The clip that the next take is another take of. */
	#again = null;
	/** Where that clip begins, in seconds, when the playhead can be elsewhere. */
	#from = null;
	/** Whether the next take goes in place of all that is left of that clip, also when it was cut since. */
	#instead = false;
	/** Whether the next take is a line among others, which make room for it. */
	#between = false;
	/** Whether the next take is the whole script: one file, with a mark for each line. The film does not play then. */
	#whole = false;
	/** Hears when a line of the script is over. */
	#follower = null;
	/** The turn in which a take began: a second press begins no other. */
	#begun = 0;
	/** The choice of another take that is on its way: "Done" waits for it. */
	#swaps = null;
	/** The takes that the project has, and the server not yet: their copies in the browser stay until then. */
	#given = new Set();
	#choice = { device: "", countIn: 3, quieter: false, tighten: false, muted: true };

	constructor(page, { keep = new Keeper(), open = openMicrophone, list = microphones, watch = watchMicrophones, now = Date.now, steady = now === Date.now ? () => performance.now() : now, wait = pause } = {}) {
		this.#page = page;
		this.#keep = keep;
		this.#open = open;
		this.#list = list;
		this.#now = now;
		this.#steady = steady;
		this.#wait = wait;
		globalThis.addEventListener?.("pagehide", () => this.goes());
		try {
			Object.assign(this.#choice, JSON.parse(localStorage.getItem(REMEMBERED) ?? "{}"));
		} catch {
			// It asks again.
		}
		void watch(() => this.#others());
	}

	/** What `sound.panel`, `sound.press` and `sound.typed` want as `"recorder"`. */
	get state() {
		const { device, countIn, quieter, tighten, muted } = this.#choice;
		const state = { phase: this.#phase, told: this.#told };
		if (this.isWhole) state.whole = true;
		if (this.#phase === "setup") Object.assign(state, { ready: !!this.#mic, countIn, quieter, muted, device: this.#mic?.device ?? device, devices: this.#devices });
		if (["setup", "count", "starting", "recording"].includes(this.#phase) && this.#mic) state.mic = this.#name;
		if (this.#phase === "count") state.count = this.#count;
		if (this.#phase === "recording") state.seconds = this.seconds;
		if (this.#phase === "review") {
			const { media, takes, sounds } = this.#review;
			Object.assign(state, { take: takes.findIndex((one) => one.media === media) + 1, takes: takes.length, saves: sounds.get(media)?.saves ?? 0, tighten });
		}
		if (this.#phase === "recovery") state.retry = this.#made?.problem !== "take-silent";
		return state;
	}

	/** Whether the take that is made, or begins, is the whole script. */
	get isWhole() {
		return this.#take ? !!this.#take.whole : this.#whole;
	}

	/** Whether something was said that is not in the project yet: ask before the page closes. */
	get busy() {
		return ["starting", "recording", "saving", "recovery"].includes(this.#phase);
	}

	/** Whether a take would be gone with the page: ask then too. */
	get isLoose() {
		return !!this.#keep.isLoose;
	}

	/** Whether the film goes back for a take that starts over: that is nobody who stopped it. */
	get goesBack() {
		return !!this.#over || (this.#phase === "recording" && this.#take?.play === null);
	}

	get seconds() {
		return this.#take?.play ? Math.max(0, Math.floor((this.#now() - this.#set() - this.#take.play) / 1000)) : 0;
	}

	#show(phase, told = "") {
		this.#phase = phase;
		this.#told = told;
		this.#page.changed?.();
	}

	/** Does what a press answered: `{"do":"start"}`. With "onward" it answers whether the take is kept. */
	async do({ do: what, value, ticks }) {
		const does = {
			open: () => this.#setup(null),
			close: () => this.close(),
			start: () => this.#start(),
			stop: () => (this.#phase === "count" ? this.close() : this.stop()),
			over: () => (this.#take?.whole ? this.mark(true) : this.#startOver()),
			keep: () => this.#done(""),
			next: () => this.#done("next"),
			onward: () => this.#done("onward", ticks === undefined ? null : ticks / SECOND),
			swap: () => (this.#swaps = this.#swap(Number(value))),
			now: () => this.#rightNow(),
			line: () => this.#aim(value ?? null, ticks === undefined ? null : ticks / SECOND),
			whole: () => this.#readAll(),
			redo: () => this.#rightNow(value, ticks / SECOND),
			listen: () => this.#play(),
			muted: () => this.#choose({ muted: !this.#choice.muted }),
			again: () => (this.#phase === "review" && (value ?? this.#review.clip) === this.#review.clip ? this.#done("again") : this.#setup(value ?? null, ticks === undefined ? null : ticks / SECOND)),
			retry: () => this.#phase === "recovery" && this.#put(),
			anew: () => this.#anew(),
			file: () => this.#asFile(),
			files: () => (this.#page.giving ?? ((work) => work))(this.#allFiles()),
			discard: () => this.#discard(),
			device: () => this.#choose({ device: value ?? "" }),
			countIn: () => this.#choose({ countIn: COUNTS.includes(Number(value)) ? Number(value) : 0 }),
			quieter: () => this.#choose({ quieter: !this.#choice.quieter }),
			tighten: () => this.#choose({ tighten: !this.#choice.tighten }),
		}[what];
		return does?.();
	}

	/** The key for recording: opens it, starts it, stops it. */
	async key() {
		if (this.#phase === "setup") return this.#start();
		if (this.#phase === "recording" || this.#phase === "count") return this.do({ do: "stop" });
		if (this.#phase === "idle") return this.#setup(null);
	}

	/**
	 * One button for all of it: opens the microphone and begins, or ends the take. With a clip the take is another one of
	 * that clip, from where it begins.
	 */
	async #rightNow(clip = null, from = null) {
		if (this.#phase === "recording" || this.#phase === "count") return this.do({ do: "stop" });
		if (this.#phase !== "idle" && this.#phase !== "setup") return;
		const isSetUp = this.#phase === "setup";
		if (isSetUp && !this.#mic && this.#told === "opening") return;
		this.#whole = false;
		if (!isSetUp || clip !== null) [this.#again, this.#from, this.#instead] = [clip, from, clip !== null];
		// A microphone that did not open is asked for again.
		return isSetUp && this.#mic ? this.#start() : this.#next();
	}

	/** The whole script in one go: opens the microphone and begins, or ends the take. */
	async #readAll() {
		if (["recording", "count"].includes(this.#phase)) return this.do({ do: "stop" });
		if (!["idle", "setup"].includes(this.#phase)) return;
		[this.#again, this.#from, this.#instead, this.#whole] = [null, null, false, true];
		return this.#phase === "setup" && this.#mic ? this.#start() : this.#next();
	}

	/** The script shows another line while all of it is read. `anew`: this line is said again, and what was said of it goes. */
	mark(anew = false) {
		const take = this.#take;
		if (!take?.whole || take.ends || take.state !== "recording") return;
		const { lines, letters = 0 } = this.#page.place();
		take.marks.push({ code: lines?.first ?? null, ms: this.#now() - this.#set(), ...(anew && { anew }) });
		this.#follower?.begin(letters);
		void this.#note(take);
	}

	/**
	 * The script shows another line before the take begins: it is about that one then. `clip` is what is on the timeline of it,
	 * and begins at `from`.
	 */
	async #aim(clip, from) {
		if (this.#whole || !["setup", "count"].includes(this.#phase) || (clip !== null && clip === this.#again)) return;
		[this.#again, this.#from, this.#instead] = [clip, from, clip !== null];
		if (this.#review?.clip !== clip) this.#review = null;
		if (this.#phase === "count") await this.#goThere();
	}

	/**
	 * To where the next take begins: a clip that is said again, or the place of a line of the script. Without either the film
	 * stays. Answers where it went, and with that it goes again only when something moved since.
	 */
	async #goThere(before = null) {
		if (this.#whole) return null;
		const isNew = this.#again === null;
		const at = this.#from ?? (isNew ? (this.#page.next?.() ?? null) : null);
		this.#between = isNew && at !== null;
		if (at === null || (at === before?.at && this.#page.place().at === before.playhead)) return before;
		await this.#page.seek?.(at, undefined, isNew);
		return { at, playhead: this.#page.place().at };
	}

	/** Plays the take that is there, from its beginning to its end. */
	async #play() {
		if (this.#phase !== "review" || !this.#follow()) return;
		const { at, end, scene } = this.#review;
		await this.#page.listen?.(at, end, scene);
	}

	/** Reads from the project which takes there are and which one plays: an undo or somebody else may have changed it. False when the clip is gone. */
	#follow() {
		const kept = this.#review;
		const now = kept && this.#page.voice(kept.scene, kept.clip);
		if (!now) return false;
		const { at, end, media, takes } = now;
		Object.assign(kept, { at, end, media, takes });
		return true;
	}

	/** The project changed while takes are compared. */
	follow() {
		if (this.#phase !== "review" || this.#review.project !== this.#page.place().project) return;
		const before = JSON.stringify(this.state);
		if (this.#follow() && JSON.stringify(this.state) !== before) this.#rest();
	}

	async #choose(what) {
		Object.assign(this.#choice, what);
		try {
			localStorage.setItem(REMEMBERED, JSON.stringify(this.#choice));
		} catch {
			// Only for this time, then.
		}
		if (this.#phase === "setup" && ("device" in what || "quieter" in what)) return this.#setup(this.#again, this.#from, this.#instead);
		this.#page.changed?.();
	}

	// ---- the microphone

	async #setup(again, from = null, instead = false) {
		if (this.busy) return;
		const turn = ++this.#turn;
		if (this.#review?.clip !== again) this.#review = null;
		this.#again = again;
		this.#from = from;
		this.#instead = instead;
		await this.#release();
		if (turn !== this.#turn) return;
		this.#show("setup", "opening");
		if (await this.#listen(turn)) this.#show("setup", this.#listener.told);
	}

	/** Opens the microphone. False when it can't, or when a person did something else meanwhile. */
	async #listen(turn) {
		let mic;
		try {
			mic = await this.#opened(turn);
		} catch (error) {
			if (turn !== this.#turn) return false;
			// Another one can still be chosen.
			this.#devices = await this.#list();
			if (turn === this.#turn) this.#show("setup", error.told ?? "denied");
			return false;
		}
		if (turn !== this.#turn) {
			await mic.close();
			return false;
		}
		this.#mic = mic;
		this.#listener = new Listener(mic.rate);
		this.#pulse = new Pulse(mic.rate);
		this.#tries = 0;
		this.#devices = await this.#list();
		if (turn !== this.#turn) return false;
		this.#name = nameOf(mic, this.#devices);
		const { device } = this.#choice;
		// A take from another microphone sounds different.
		if (!device || mic.device === device) this.#missed = "";
		else if (this.#name && this.#missed !== device) {
			this.#missed = device;
			this.#page.other?.(this.#name);
		}
		return true;
	}

	#opened(turn, more = {}) {
		const { device, quieter } = this.#choice;
		return this.#open({ device, quieter, heard: (piece) => this.#heard(turn, piece), line: this.#keep.line(more.after && this.#take), ended: () => this.#unplugged(turn), ...more });
	}

	/** The microphone is open and gives nothing: it is closed and opened anew, also in the middle of a take, which goes on. */
	async #reopen(turn) {
		const old = this.#mic;
		const take = this.#take?.turn === turn && !this.#take.ends ? this.#take : null;
		this.#tries++;
		this.#pulse = null;
		this.#show(this.#phase, "silent");
		console.info(`The microphone gave nothing for a while and is opened again. ${old.how?.() ?? ""}`);
		// The browser may take long to say that it is closed. It lets go of it at once.
		void old.close();
		let mic = null;
		try {
			mic = await this.#opened(turn, { after: { rate: old.rate, memory: old.memory, piece: this.#last } });
		} catch {
			// It is gone altogether.
		}
		// It was ended meanwhile, and the old one closed with it.
		if (turn !== this.#turn) return mic?.close();
		if (!mic) return this.#unplugged(turn);
		this.#mic = mic;
		this.#pulse = new Pulse(mic.rate);
		// What was said meanwhile nobody heard: who records is told now, and again when the take is done.
		if (!take) return;
		take.deaf = true;
		this.#woke = this.#now() + WOKE;
	}

	/** Another microphone is there, or one may be used now. One that did not open is tried again, and so is the chosen one that was away. */
	async #others() {
		if (this.#phase !== "setup" || this.#told === "opening") return;
		const turn = this.#turn;
		const all = await this.#list();
		if (turn !== this.#turn || this.#phase !== "setup") return;
		const { device } = this.#choice;
		const isIn = (list) => list.some(({ id }) => id === device);
		// One that was there all the while and did not open is left alone: opening it can be what changes the list.
		const isBack = !!device && this.#mic?.device !== device && isIn(all) && !isIn(this.#devices);
		if (!this.#mic || isBack) return this.#setup(this.#again, this.#from, this.#instead);
		this.#devices = all;
		this.#page.changed?.();
	}

	async #release() {
		const mic = this.#mic;
		this.#mic = null;
		await mic?.close();
	}

	/** How far the clock of the computer was set since the take began. */
	#set() {
		return this.#take?.clocks.set ?? 0;
	}

	#heard(turn, given) {
		this.#last = given;
		if (turn === this.#turn && this.#mic && this.#pulse?.isDead(given) && this.#tries < TRIES) void this.#reopen(turn);
		// The pieces of a take come under the turn it was begun in, also those that arrive while it stops.
		const take = this.#take;
		let piece = given;
		if (take?.turn === turn && take.state === "recording" && !take.slept) {
			piece = { ...given, ms: given.ms - this.#set() };
			if (take.clocks.slept(piece, this.#mic.rate)) {
				// What was said until then is the take. After it the film and the voice are no longer together.
				take.slept = true;
				void this.stop("slept");
				return;
			}
			this.#end = piece.frame + piece.samples.length;
			const write = this.#keep.add(take.id, piece).finally(() => this.#writes.delete(write));
			this.#writes.add(write);
		}
		if (take?.whole && take.play && this.#phase === "recording" && this.#follower?.add(given.samples)) this.#page.onward?.();
		if (!this.#mic || !["setup", "count", "recording"].includes(this.#phase)) return;
		const hears = this.#listener.add(piece.samples);
		const told = this.#phase === "recording" && hears !== "silent" && this.#pulse?.isAlive && given.ms < this.#woke ? "woke" : hears;
		this.#page.heard?.(piece.samples.reduce((most, one) => Math.max(most, Math.abs(one)), 0) / 32768);
		const seconds = this.seconds;
		if (this.#phase === "count" || (told === this.#told && seconds === this.#shown)) return;
		this.#shown = seconds;
		this.#show(this.#phase, told);
	}

	async #unplugged(turn) {
		if (this.#phase === "recording" || this.#phase === "starting") return this.stop("unplugged");
		if (turn !== this.#turn) return;
		this.#turn++;
		await this.#release();
		this.#devices = await this.#list();
		this.#show("setup", "none");
	}

	/** Closes the microphone. A take that is being made is ended and kept, never thrown away. */
	async close() {
		if (this.#phase === "recording" || this.#phase === "starting") return this.stop();
		if (this.#phase === "review") return this.#done("");
		if (this.busy) return;
		this.#turn++;
		await this.#release();
		this.#rest();
	}

	// ---- a take

	async #start() {
		if (this.#phase !== "setup" || !this.#mic) return;
		await this.#begin(this.#turn);
	}

	async #begin(turn) {
		// The microphone is open a moment before this is over.
		if (this.#begun === turn) return;
		this.#begun = turn;
		// A film that plays would go on through the countdown, and the take begin elsewhere.
		if (this.#page.place().plays) await this.#page.stop?.();
		if (turn !== this.#turn) return;
		const went = await this.#goThere();
		if (turn !== this.#turn) return;
		for (this.#count = this.#choice.countIn; this.#count > 0; this.#count--) {
			this.#show("count");
			await this.#wait(1000);
			if (turn !== this.#turn) return;
		}
		// Another line may have been chosen in the last moment.
		await this.#goThere(went);
		if (turn !== this.#turn) return;
		this.#page.began?.();
		const { project, scene, at, lines: shown = null, line } = this.#page.place();
		const again = this.#again;
		// Another take of a clip is about the lines of that clip, whatever the script shows.
		const said = again === null ? null : this.#page.voice(scene, again);
		const lines = said ? said.lines : shown;
		this.#show("starting");
		if (this.#whole) return this.#roll({ turn, project, scene, at, again: null, instead: false, between: false, lines: shown, line, whole: true, marks: [] });
		await this.#roll({ turn, project, scene, at: again === null ? at : (this.#from ?? at), again, instead: this.#instead, between: this.#between, lines, line: lines && lines.first === shown?.first ? line : null });
	}

	/** From here on what is said is the take, and the film plays along. */
	async #roll(about, isOver = false) {
		const id = `${this.#now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const take = { id, ...about, state: "recording", rate: this.#mic.rate, late: this.#mic.latency, started: this.#now(), clocks: new Clocks(this.#now, this.#steady), play: null };
		this.#take = take;
		this.#end = null;
		this.#made = null;
		this.#keep.begin(take);
		await this.#note(take);
		this.#keep.follow(id, this.#mic?.memory);
		if (take.whole) {
			if (take.ends || take.state !== "recording") return;
			take.play = this.#now() - this.#set();
			this.#follower = new Follower(take.rate);
			this.mark();
			return this.#show("recording", this.#listener.told);
		}
		let play = null;
		try {
			if (this.#choice.muted && !isOver) await this.#page.mute(true);
			const playing = await this.#page.play();
			// From here on what is said belongs to the film: it is seen `latency` after it was played.
			play = (playing?.at ?? this.#now()) - this.#set() + (playing?.latency ?? 0) * 1000;
		} catch {
			// The film doesn't play: the voice is recorded all the same.
			play = this.#now() - this.#set();
		}
		// A person was quicker than the film.
		if (take.ends || take.state !== "recording") return;
		take.play = play;
		this.#show("recording", this.#listener.told);
		await this.#note(take);
	}

	/** Misread: what was said so far goes, and the same take begins again where it began, with the microphone on all the while. */
	async #startOver() {
		const old = this.#take;
		if (this.#phase !== "recording" || this.#over || !old || old.ends) return;
		this.#over = "goes";
		old.ends = true;
		old.state = "over";
		old.play = null;
		const { turn, project, scene, at, again, instead, between, lines, line } = old;
		const stored = [...this.#writes];
		this.#page.over?.();
		this.#show("recording", this.#told);
		await Promise.resolve(this.#page.stop?.()).catch(() => {});
		await Promise.resolve(this.#page.seek?.(at, scene)).catch(() => {});
		const isEnded = this.#over === "stop";
		this.#over = "";
		if (isEnded) {
			this.#turn++;
			await this.#release();
			await Promise.resolve(this.#page.mute(false)).catch(() => {});
			await Promise.all(stored);
			return this.#forget();
		}
		void Promise.all(stored).then(() => this.#keep.drop(old.id));
		await this.#roll({ turn, project, scene, at, again, instead, between, lines, line }, true);
	}

	/** The page goes this very moment. What was said until now and is not stored yet is kept, and found when it is opened again. */
	goes() {
		const take = this.#take;
		if (!take || !["recording", "done"].includes(take.state)) return;
		const tail = take.state === "recording" && !take.slept && this.#end !== null ? this.#mic?.tail?.(this.#end) : null;
		const { turn, ends, slept, clocks, ...kept } = take;
		const isKept = this.#keep.hurry(kept, tail ? { ...tail, ms: tail.ms - this.#set() } : null);
		if (take.state !== "recording" || take.slept || (tail && isKept)) return;
		// It can't be read at once here. The thread that stores it goes with the page, so the page stays until that has the last word.
		void this.#mic?.flush();
		for (const until = performance.now() + LAST_WORD; performance.now() < until; );
	}

	#note(take) {
		const { turn, ends, slept, clocks, ...kept } = take;
		return this.#keep.note(kept);
	}

	/** Ends the take. The page calls it too, when the film is paused or moved, and before it is left. */
	async stop(why = "") {
		// Nothing was said yet since it started over.
		if (this.#over) this.#over = "stop";
		const take = this.#take;
		if (!take || take.ends || take.state !== "recording") return;
		take.ends = true;
		// More than one line of the script may have been read.
		const { project, lines: { last } = {}, line } = this.#page.place();
		if (last && take.line !== null && line > take.line && project === take.project) take.lines = { ...take.lines, last };
		this.#page.ended?.();
		take.play ??= this.#now() - this.#set();
		await this.#mic?.flush();
		take.state = "done";
		this.#turn++;
		this.#show("saving");
		await Promise.all([this.#page.stop?.(), this.#release()]).catch(() => {});
		await Promise.resolve(this.#page.mute(false)).catch(() => {});
		await Promise.all(this.#writes);
		await this.#note(take);
		await this.#finish(take, why);
	}

	/** Puts the pieces together, looks at what they are, and gives them to the project. */
	async #finish(take, why) {
		let made;
		try {
			made = await this.#build(take);
		} catch {
			// The browser can't read what it stored: it stays there, and is looked for again.
			return this.#leave();
		}
		if (made.length < NOTHING) return this.#forget();
		this.#made = made;
		if (made.problem === "take-silent") return this.#show("recovery", "take-silent");
		await this.#put(why || made.problem || (take.deaf ? "take-gaps" : ""));
	}

	async #build(take, how) {
		const pieces = await this.#keep.read(take.id, { rate: take.rate, ...how });
		const { parts, length, lost } = layOut(pieces, take.rate);
		// What was said until the film began to move is before the clip.
		const from = take.play ? Math.min(length, Math.max(0, frameAt(pieces, take.rate, take.play + take.late * 1000))) : 0;
		const { problem, pauses, saves } = judge(samplesOf(parts, from, length), take.rate, lost);
		const lines = take.whole ? linesOf(take.marks, pieces, { parts, from, to: length, rate: take.rate, late: take.late }) : null;
		return { parts, rate: take.rate, from, to: length, length: (length - from) / take.rate, problem, pauses, saves, lines };
	}

	async #forget() {
		const take = this.#take;
		this.#take = null;
		this.#made = null;
		if (take) await this.#keep.drop(take.id);
		this.#rest();
	}

	/** Nothing is being made: back to the takes that are compared, if there are some. */
	#rest() {
		this.#again = null;
		this.#from = null;
		this.#instead = false;
		this.#whole = false;
		const { media, sounds } = this.#review ?? {};
		if (media) this.#show("review", sounds.get(media)?.told);
		else this.#show("idle");
	}

	async #discard() {
		// A second press while it is laid aside finds no take any more.
		if (this.#phase !== "recovery" || !this.#take) return;
		this.#turn++;
		const aside = await this.#throwAway();
		this.#rest();
		if (aside) this.#page.aside?.(aside);
		await this.look();
	}

	/** A person wants the take no more. Answers with it when it lies aside and can come back. */
	async #throwAway() {
		// What only a take that is being recorded has can't be stored.
		const { turn, ends, slept, clocks, ...take } = this.#take;
		// Where nobody spoke there is nothing to have back.
		const isSilent = this.#made?.problem === "take-silent";
		this.#take = null;
		this.#made = null;
		try {
			if (!isSilent && (await this.#keep.setAside(take, { isCut: take.isCut }))) return take;
		} catch {
			// The store does not answer: it stays where it is, and is asked about again.
			return null;
		}
		await this.#keep.drop(take.id);
		return null;
	}

	/** The takes that were thrown away and can come back: `[{ id, name, project, away }]`. */
	aside() {
		return this.#keep.aside();
	}

	/** Puts one back: the recorder asks again what becomes of it, where its project is open. */
	async putBack(id) {
		const isBack = await this.#keep.putBack(id);
		if (isBack) await this.look();
		return isBack;
	}

	/** Forgets one for good. */
	end(id) {
		return this.#keep.end(id);
	}

	/** A take that is no good goes, and the same one begins again at once. */
	async #anew() {
		const take = this.#take;
		if (this.#phase !== "recovery" || !take) return;
		const turn = ++this.#turn;
		const goes = this.#throwAway();
		this.#show("setup", "opening");
		await goes;
		if (turn !== this.#turn) return;
		const { again = null, instead = false, at } = take;
		this.#whole = !!take.whole;
		[this.#again, this.#from, this.#instead] = [again, again === null ? null : at, instead];
		// The script goes back to the line it was about.
		this.#page.over?.();
		await this.#next();
	}

	// ---- into the project

	#blob() {
		const { parts, rate, from, to } = this.#made;
		return new Blob(wav(parts, rate, from, to), { type: "audio/wav" });
	}

	/**
	 * Gives the take to the project as soon as it is made: it lies on the timeline and can be heard there while a person decides.
	 * Everything here can be done again: a step that went through is not done twice.
	 */
	async #put(why = this.#made?.problem ?? "") {
		if (!this.#made || this.#made.problem === "take-silent") return;
		const take = this.#take;
		if (take.project !== this.#page.place().project) return this.#leave();
		const turn = ++this.#turn;
		this.#show("saving");
		let got;
		try {
			got = await this.#send(take);
		} catch (error) {
			if (turn !== this.#turn) return;
			const refused = error instanceof Refused;
			this.#show("recovery", refused ? "failed" : /\bdisk\b/i.test(error.english) ? "full" : "away");
			if (!refused) this.#retryLater(turn, why);
			return;
		}
		if (turn !== this.#turn) return;
		if (take.whole) {
			const { lines, length } = this.#made;
			this.#take = null;
			this.#made = null;
			void this.#letGo(take, length, null, lines);
			this.#rest();
			this.#page.allSaid?.(got, { project: take.project, scene: take.scene, media: take.media, name: take.name, lines, told: why });
			return;
		}
		const { length, pauses, saves } = this.#made;
		const { project, scene, at, instead, between, media } = take;
		const { clip } = got;
		const sounds = this.#review?.clip === clip ? this.#review.sounds : new Map();
		sounds.set(media, { told: why, pauses, saves });
		this.#review = { project, scene, clip, instead, between, at, end: at + length, media, takes: [{ media, length, name: take.name }], sounds };
		this.#follow();
		this.#page.kept?.(clip, { project, media: take.media, name: take.name });
		this.#take = null;
		this.#made = null;
		void this.#letGo(take, length, clip);
		this.#rest();
	}

	/**
	 * The copy in the browser goes once the server has the take. It can refuse the step, as when another window put
	 * something in that place at the same moment: then the take is put on the timeline again. What fails here stays in the
	 * browser, where `look` finds it.
	 */
	async #letGo(take, length, clip, lines = null) {
		this.#given.add(take.id);
		try {
			const { project, scene, at, media, name, instead, between } = take;
			const before = this.#page.before?.(scene, at) ?? null;
			let isTaken = (await this.#page.settled?.()) ?? true;
			for (let tries = 0; !isTaken && tries < 3; tries++) {
				if (this.#page.place().project !== project) return;
				if (this.#page.holds(scene, media)) break;
				if (lines) {
					await this.#page.whole(project, { scene, media, name, length, lines });
					isTaken = (await this.#page.settled?.()) ?? true;
					continue;
				}
				// What was done meanwhile may have moved the place: the clip that it is another take of, or the line before it.
				const now = this.#page.voice(scene, clip)?.at ?? (before === null ? null : this.#page.endOf?.(scene, before)) ?? at;
				const got = await this.#place({ project, scene, at: now, media, name, again: clip, instead, between }, length);
				if (this.#review?.clip === clip) {
					this.#review.clip = got.clip;
					this.follow();
				}
				clip = got.clip;
				isTaken = (await this.#page.settled?.()) ?? true;
			}
			if (isTaken || this.#page.holds(scene, media)) await this.#keep.drop(take.id);
		} catch {
			// The server is away for good, or the project full: see above.
		} finally {
			this.#given.delete(take.id);
		}
	}

	/**
	 * The clip of the takes that are compared is gone, by an undo or by somebody else. Who keeps a take
	 * wants it in the film: it is put back. False when it can't be now.
	 */
	async #putBack(kept, turn) {
		const { project, scene, at, clip, media, takes, instead, between } = kept;
		const { name, length } = takes.find((one) => one.media === media);
		this.#show("saving");
		try {
			({ clip: kept.clip } = await this.#place({ project, scene, at, media, name, again: clip, instead, between }, length));
		} catch (error) {
			if (turn !== this.#turn) return false;
			const isRefused = error instanceof Refused;
			if (isRefused) this.#page.say?.(error.message);
			this.#show("review", isRefused ? "failed" : "gone");
			return false;
		}
		if (turn !== this.#turn) return false;
		this.#follow();
		this.#show("review");
		this.#page.back?.();
		return true;
	}

	/** Another project was opened: this one can't take what was said for that. It stays in the browser, and `look` finds it there. */
	#leave() {
		this.#turn++;
		this.#take = null;
		this.#made = null;
		this.#review = null;
		this.#page.waits?.();
		this.#rest();
	}

	/** Another of the takes plays. */
	async #swap(number) {
		const kept = this.#review;
		if (this.#phase !== "review") return;
		this.#follow();
		const { media } = kept.takes[number - 1] ?? {};
		if (!media || media === kept.media) return this.#rest();
		const turn = ++this.#turn;
		try {
			await this.#page.send(kept.project, { do: "sound.choose_take", scene: kept.scene, clip: kept.clip, take: media, person: true });
			this.#follow();
		} catch (error) {
			this.#page.say?.(error.message);
		}
		if (turn === this.#turn) this.#rest();
	}

	/** The take that plays is the one. `then` says what comes: "next" or "again" for another take, "onward" for its end, or `to`. */
	async #done(then, to = null) {
		await this.#swaps;
		const kept = this.#review;
		if (this.#phase !== "review" || !kept) return false;
		const turn = ++this.#turn;
		// It was listened to: a film that runs on would take the playhead along.
		if (this.#page.place().plays) await this.#page.stop?.();
		if (turn !== this.#turn) return false;
		if (!this.#follow() && !(await this.#putBack(kept, turn))) return false;
		const { project, scene, clip, at, media } = kept;
		const { pauses, saves = 0 } = kept.sounds.get(media) ?? {};
		let { end } = kept;
		// Before another take it stays whole: that one gets its place.
		if (then !== "again" && this.#choice.tighten && saves > 0) {
			this.#show("saving");
			try {
				const done = await this.#page.send(project, { do: "sound.tighten", scene, clip, whole: true, at, plays: media, pauses, person: true });
				if (done.end > 0) end = done.end;
			} catch (error) {
				// Somebody changed it, or nothing is long enough: the take is there, whole.
				if (!(error instanceof Refused)) {
					if (turn === this.#turn) this.#show("review", "tighten");
					return false;
				}
			}
			if (turn !== this.#turn) return false;
		}
		if (then !== "again") this.#review = null;
		if (then === "next" || then === "again") {
			// As soon as another line is chosen it is about that one.
			this.#again = then === "again" ? clip : null;
			this.#from = then === "again" ? at : null;
			this.#instead = false;
			// The script goes back to the line of this clip.
			if (then === "again") this.#page.over?.();
			this.#show("setup", "opening");
			await this.#page.seek?.(then === "next" ? end : at, scene, then === "next");
			if (turn !== this.#turn) return true;
			await this.#next();
			return true;
		}
		// It is there before the next take can begin: at the end of this one, or where the person was before a line from earlier.
		this.#show("saving");
		await this.#page.seek?.(to ?? this.#page.rejoin?.() ?? end, scene, true);
		if (turn !== this.#turn) return true;
		this.#rest();
		// The script goes to its next line at once: a quick press must not find the old one.
		const looks = this.look();
		if (then !== "onward") await looks;
		return true;
	}

	async #next() {
		const turn = ++this.#turn;
		this.#show("setup", "opening");
		if (await this.#listen(turn)) await this.#begin(turn);
	}

	async #retryLater(turn, why) {
		await this.#wait(AGAIN);
		if (turn === this.#turn && this.#phase === "recovery") await this.#put(why);
	}

	/** Answers `{ clip, take, takes }`: the clip of the take, its number there, and how many that clip has. */
	async #send(take) {
		const { project, scene, at, again, instead, between } = take;
		const { length, lines: read } = this.#made;
		// The page was left while all was read: how far it went is in the marks.
		const lines = take.whole && read?.length && take.lines?.first === take.lines?.last ? { ...take.lines, last: read[read.length - 1][0] } : take.lines;
		if (!take.name) {
			({ name: take.name } = await this.#page.send(project, { do: "sound.take_name", ...lines }));
			await this.#note(take);
		}
		const file = `${take.name}.wav`;
		if (!take.media) {
			// An answer that got lost on its way: the file is there already.
			const there = take.sent ? await this.#sent(project, [file, take.name]) : null;
			take.sent = true;
			await this.#note(take);
			take.media = (there ?? (await this.#page.upload(project, file, length, this.#blob()))).id;
			await this.#note(take);
		}
		if (take.whole) return this.#page.whole(project, { scene, media: take.media, name: take.name, length, lines: this.#made.lines });
		return this.#place({ project, scene, at, media: take.media, name: take.name, again, instead, between }, length);
	}

	/** This take among the files of the project. Another window can have named one of its own the same: what is in them tells. */
	async #sent(project, names) {
		const mine = new Uint8Array(await this.#blob().arrayBuffer());
		for (const one of await this.#page.files(project)) {
			if (!names.includes(one.name)) continue;
			const its = new Uint8Array(await (await this.#page.read(project, one.id)).arrayBuffer());
			if (its.length === mine.length && its.every((byte, i) => byte === mine[i])) return one;
		}
		return null;
	}

	/** Puts a file on the timeline, as another take of `again` when that is there. Sent twice, it is done once. */
	async #place({ project, scene, at, media, name, again, instead, between }, length) {
		const says = { do: "sound.take", scene, media, name, length, at, person: true, ...(between && { between }) };
		if (!again) return this.#page.send(project, says);
		try {
			return await this.#page.send(project, { ...says, again, ...(instead && { instead }) });
		} catch (error) {
			// That clip was deleted meanwhile: the take gets one of its own.
			if (error instanceof Refused) return this.#page.send(project, says);
			throw error;
		}
	}

	/** Looks for a take that never reached the project, as after a crash. The page calls it when a project is open. */
	async look() {
		// Takes of another project are not compared here.
		if (this.#phase === "review" && this.#review.project !== this.#page.place().project) {
			this.#turn++;
			this.#review = null;
			this.#rest();
		}
		// Nor kept.
		if (this.#phase === "recovery" && this.#take && this.#take.project !== this.#page.place().project) this.#leave();
		if (this.#phase !== "idle") return;
		const turn = this.#turn;
		for (const kept of await this.#keep.left(this.#page.place().project)) {
			if (turn !== this.#turn || this.#phase !== "idle") return;
			if (this.#given.has(kept.id) || !(await this.#keep.claim(kept.id))) continue;
			// The page was left before it heard that the server has it.
			if (kept.media && this.#page.holds?.(kept.scene, kept.media)) {
				await this.#keep.drop(kept.id);
				continue;
			}
			// Nobody ended it: its end is in the file of its thread as long as the take is not kept.
			const isCut = kept.isCut || kept.state === "recording";
			const take = { ...kept, state: "done", ...(isCut && { isCut }) };
			let made;
			try {
				made = await this.#build(take, { isCut });
			} catch {
				// It can't be read now. That is no empty take: it stays for the next time.
				continue;
			}
			if (turn !== this.#turn || this.#phase !== "idle") return;
			if (made.length < NOTHING || made.problem === "take-silent") {
				await this.#keep.drop(kept.id);
				continue;
			}
			this.#take = take;
			this.#made = made;
			this.#turn++;
			this.#page.found?.(take.lines ?? null);
			return this.#show("recovery", "before");
		}
	}

	// ---- files

	async #asFile() {
		if (!this.#made) return;
		await this.#page.download(`${this.#take.name ?? "Voice"}.wav`, this.#blob());
		// The browser doesn't tell whether the file arrived, and this can be the only copy: it stays until it is closed.
		this.#show("recovery", "filed");
	}

	/** One sound file for each take that plays, and for each line of the script (`sound.take_files`). */
	async #allFiles() {
		const { project, scene, script } = this.#page.place();
		try {
			const { takes, missing } = await this.#page.send(project, { do: "sound.take_files", scene, ...(script && { script }) });
			const files = [];
			for (const { media, file } of takes) files.push([file, await this.#page.read(project, media)]);
			files.push(["takes.json", new Blob([JSON.stringify({ takes, missing }, null, "\t")])]);
			await this.#page.download("takes.zip", await zip(files));
		} catch (error) {
			this.#page.say?.(error.message);
		}
	}
}
