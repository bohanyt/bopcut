// The recorder of a voice (voice/README.md) with this page: the preview, the project and its files. Its parts are in the
// panel of the sounds, which is told what it does as "recorder".
import { holdClose } from "./before-close.js";
import { onFrame, onMade, projectText, report, send, where } from "./bridge.js";
import { play as playPart } from "./captions.js";
import { keysFirst, toolOf } from "./keys.js";
import { media, SECOND } from "./media.js";
import { filesThere, openId, post, serverAddress, stepsTaken, takeIn } from "./projects.js";
import { alsoKeeps, goneLine, offerBack } from "./removed.js";
import { LASTS } from "./removed-lists.js";
import { giving, saveAs } from "./save-as.js";
import { wordsOfTake } from "./take-words.js";
import { hasCard, voiceCard } from "./voice-card.js";
import { Recorder, Refused } from "./voice/recorder.js";
import { Going } from "./voice/still-there.js";
import { holdUpdate } from "./updates.js";
import { tellLasting } from "./wants.js";
import { say } from "./words.js";

const later = (ms) => new Promise((done) => setTimeout(done, ms));

/** Where Backspace deletes a letter. */
const isField = (target) => target.isContentEditable || target.matches?.("textarea, input:not([type=checkbox], [type=radio], [type=range], [type=button])");
/** From the countdown until a take is in the project. */
const MAKES = new Set(["count", "starting", "recording", "saving"]);
/** The tools that change nothing in the film. */
const LOOKS = /^(play|save$|record$|script$|copy$|snap$|zoom|show-all|to-|frame-|second|next-|previous-|select|deselect)/;

let recorder = null;

/** What a key does with the take that was just made, beside Enter and Space: R says it again, a digit takes another one, Escape is done. */
function reviewKey(key) {
	const digit = /^[1-9]$/.exec(key)?.[0];
	if (digit) return Number(digit) <= recorder.state.takes ? () => void recorder.do({ do: "swap", value: Number(digit) }) : null;
	return { r: recordAgain, R: recordAgain, Escape: () => void recorder.do({ do: "keep" }) }[key] ?? null;
}

let card = null;
/** The button of the script began this take: nothing is asked before. */
let isQuick = false;

/** The key and the button for recording. The window of the microphone is shut again by its own button. */
export function recordKey() {
	if (!recorder) return;
	if (!hasCard()) return recorder.key();
	isQuick = false;
	const { phase } = recorder.state;
	if (phase === "setup") return recorder.close();
	if (phase === "review") return recorder.do({ do: "keep" });
	return recorder.key();
}
/**
 * The one button in the card of the script: it records, ends the take, and keeps it. `said` is the take of this line that is
 * on the timeline, `{ clip, ticks }`: then this is another one of it, in its place. Answers whether the next line is due:
 * once the take is kept.
 */
export async function recordLine(said = null) {
	if (!recorder) return false;
	isQuick = true;
	const { phase } = recorder.state;
	if (phase === "review") return recorder.do({ do: "onward" });
	if (["idle", "setup"].includes(phase)) {
		// While a line is listened to, the playhead is in the middle of it, and not where the person was.
		detour = said && placeNow(heard && isIn(heard) ? heard.was : undefined);
		heard = null;
	}
	void recorder.do(said ? { do: "redo", value: said.clip, ticks: said.ticks } : { do: "now" });
	return false;
}
/** All of the script in one go, line after line, or the end of that. Each line of the film gets its part of it. */
export function recordScript() {
	isQuick = true;
	heard = null;
	detour = null;
	void recorder?.do({ do: "whole" });
}
/** Whether all of the script is being read, or about to be. */
export const isWholeScript = () => !!recorder?.isWhole;
/** Another line of it is on screen. */
export const markLine = () => recorder?.mark();
/** The script shows another line, and `said` is the take of that one: a take that did not begin yet is about it then. */
export function chooseLine(said = null) {
	if (!isQuick || !["setup", "count"].includes(recordingNow())) return;
	detour = said && (detour ?? placeNow());
	void recorder.do({ do: "line", value: said?.clip, ticks: said?.ticks });
}
/** The line that was in view when the last take ended. */
export const endedAt = () => endsAt;

/**
 * Where the playhead was before a line from earlier was said again: once that is kept, the person goes on from there.
 * `after` is the voice that ended there, by its first take: a longer one moves it, and the place with it.
 */
let detour = null;
const placeNow = (at = report().playhead) => {
	const { scene } = where();
	return { scene, at, after: voiceBefore(scene, at) };
};
/** The line that was listened to last, in ticks, and where the playhead was before it. */
let heard = null;
const isIn = ({ from, to }) => report().playhead >= from && report().playhead <= to;

/** Plays the take that was just made, or that of a line: `{ ticks, end }`. After a line the playhead goes back. */
export function listen(said = null) {
	if (!said) return void recorder?.do({ do: "listen" });
	const { scene } = where();
	const was = heard && isIn(heard) ? heard.was : report().playhead;
	heard = { from: said.ticks, to: said.end, was };
	playPart(said.ticks / SECOND, said.end / SECOND, () => where().scene === scene && send({ kind: "go", scene, at: was }));
}
/** Says the line of the script again: the take that was made is kept as another one of the same clip. */
export function recordAgain() {
	isQuick = true;
	void recorder?.do({ do: "again" });
}
/** For a take that was not kept: once more with it, or with a new one where it can't be kept at all, as a silent one. */
export const tryAgain = () => void recorder?.do({ do: canKeep() ? "retry" : "anew" });
export const canKeep = () => !!recorder?.state.retry;
export const dropTake = () => void recorder?.do({ do: "discard" });
export const saveTake = () => void recorder?.do({ do: "file" });
/** The take begins again where it began: a line was misread. */
export const startOver = () => void recorder?.do({ do: "over" });
/** Seconds left before the take begins. */
export const countNow = () => recorder?.state.count ?? 0;
/** What the recorder has to say, where its window does not. */
export const recorderTells = () => (recorder && !hasCard() ? recorder.state.told : "");
/** What the recorder does now: "idle", "setup", "count", "recording" and so on. */
export const recordingNow = () => recorder?.state.phase ?? "idle";

/** The line of the script that is in view when a take begins (script.js), as `sound.take_name` takes it. */
let lineNow = () => null;
/** And its card: `{ isOpen(), turn(), line(), show(line), find(code), text(), focus(), press(), place(), keep(), meter }`, which shows how loud the microphone is. */
let scriptOf = { isOpen: () => false, turn() {}, line: () => 0, show() {}, find() {}, text: () => "", focus() {}, press() {}, place: () => null, keep() {}, next() {}, letters: () => 0, allSaid() {}, whole() {}, canWhole: () => false, meter: document.createElement("i") };
/** The places in the script where the take began and ended. */
let begunAt = 0;
let endsAt = 0;
/** A take from before the page was opened is not kept yet: where it ended is where the script stands when it is. */
let isFound = false;
/** What a take is called after its number: the codes of its lines. */
const CODES = /^\S+ \d+ · (.+?)(?:–(.+?))?(?:\.wav)?$/;
/** The clips of recorded voices. */
const voicesIn = (scene) => {
	const tracks = JSON.parse(projectText()).scenes.find((one) => one.id === scene)?.tracks.audio ?? [];
	return tracks.flatMap(({ elements }) => elements.filter(({ params }) => params?.["voice.takes"]?.length));
};
/** Lines that were read in one go have one file, each its part of it. */
const voiceOf = (one) => {
	const [{ media, part }] = one.params["voice.takes"];
	return part ? `${media}@${part[0]}` : media;
};
/** The voice that ends right before this moment, by its first take. Null for none. */
const voiceBefore = (scene, at) => {
	const frame = SECOND / (report().fps || 30);
	const one = voicesIn(scene).find(({ startTime, duration }) => at >= startTime + duration && at < startTime + duration + frame);
	return one ? voiceOf(one) : null;
};
/** When that voice is over now, in ticks: it may have moved, and be in pieces. */
const endOf = (scene, voice) => {
	const all = voicesIn(scene).filter((one) => voiceOf(one) === voice);
	return all.length ? Math.max(...all.map(({ startTime, duration }) => startTime + duration)) : null;
};
export function hearLine(ask, script) {
	lineNow = ask;
	scriptOf = script;
}
const linesNow = () => {
	const code = lineNow();
	return code ? { lines: { first: code, last: code } } : {};
};

/** `view` is the preview (preview.js). */
export function recordVoices(view) {
	/** Another project can't take what was said for this one. */
	const own = (project) => {
		if (project !== openId()) throw Error("Another project is open");
	};
	const file = (id) => fetch(media.get(id)?.url ?? serverAddress("media", encodeURIComponent(id))).then((response) => response.blob());

	recorder = new Recorder({
		place: () => ({ project: openId(), scene: where().scene, at: report().playhead / SECOND, plays: report().playing, script: scriptOf.text(), line: scriptOf.line(), letters: scriptOf.letters(), ...linesNow() }),
		async play() {
			const { playing, playhead, length } = report();
			if (playhead >= length) throw Error("Nothing plays here");
			const from = playhead / SECOND;
			if (!playing) send({ kind: "press", part: "player", key: "play" });
			// The clock is that of what is heard, so nothing comes later than it says.
			for (let i = 0; i < 300; i++) {
				const now = view.clock;
				if (now > from) return { at: Date.now() - (now - from) * 1000, latency: 0 };
				await later(10);
			}
			throw Error("The film does not start");
		},
		async stop() {
			send({ kind: "pause" });
			for (let i = 0; i < 50 && report().playing; i++) await later(10);
		},
		async seek(at, scene = where().scene, isPast = false) {
			// The playhead stands on a frame, the nearest one. Right before the end of a take there is no room for the next.
			const frame = SECOND / (report().fps || 30);
			const to = Math.round(isPast ? Math.ceil((at * SECOND) / frame - 0.001) * frame : at * SECOND);
			send({ kind: "go", scene, at: to });
			// It is there with the next frame.
			for (let i = 0; i < 50 && Math.abs(report().playhead - to) > 0.51 * frame; i++) await later(10);
		},
		async listen(from, to, scene) {
			if (scene !== where().scene) await this.seek(from, scene);
			playPart(from, to);
		},
		next() {
			const at = scriptOf.place();
			if (at !== null) return at / SECOND;
			if (!lineNow()) return null;
			// None of its neighbours was said. Nothing is said over what was.
			const last = Math.max(0, ...voicesIn(where().scene).map((one) => one.startTime + one.duration));
			return report().playhead < last ? last / SECOND : null;
		},
		rejoin() {
			const one = detour;
			detour = null;
			if (one?.scene !== where().scene) return null;
			return (endOf(one.scene, one.after) ?? one.at) / SECOND;
		},
		before: (scene, at) => voiceBefore(scene, Math.round(at * SECOND)),
		endOf(scene, voice) {
			const end = endOf(scene, voice);
			return end === null ? null : end / SECOND;
		},
		mute: (on) => view.mute(on),
		async send(project, { do: name, ...fields }) {
			own(project);
			try {
				const got = await post(name, { ...fields, ...(name === "sound.take_name" && { lang: document.documentElement.lang }) });
				const tells = [
					got?.captions && say("The captions of this line had its old words, so they are gone.", "Teks otomatis baris ini masih memakai kata-kata lama, jadi dihapus."),
					got?.stays && say("Something over the lines after it could not move with them and stays where it was.", "Ada yang tidak bisa ikut bergeser dengan baris sesudahnya, jadi tetap di tempatnya."),
					got?.gap && say("Something is too short for the lines now, so there is a gap.", "Ada yang kurang panjang untuk barisnya, jadi ada celah."),
					got?.apart && say("A transition does not show, because its two clips no longer touch.", "Ada transisi yang tidak tampil karena kedua klipnya tidak lagi bersentuhan."),
				].filter(Boolean);
				if (tells.length) send({ kind: "note", text: tells.join(" ") });
				return got;
			} catch (error) {
				throw error.refused ? new Refused(error.message) : error;
			}
		},
		async whole(project, fields) {
			own(project);
			// It was about all lines, and the script stays where it is.
			isFound = false;
			try {
				return await post("sound.script", { ...fields, script: scriptOf.text(), lang: document.documentElement.lang, person: true });
			} catch (error) {
				if (error.refused) send({ kind: "note", text: error.message });
				throw error.refused ? new Refused(error.message) : error;
			}
		},
		allSaid(got, { project, scene, media: id, name, lines, told }) {
			if (project !== openId()) return;
			scriptOf.allSaid(got, { scene, media: id, length: (media.get(id)?.info.len ?? 0) / SECOND, name, lines, told });
			wordsOfTake(id, name);
		},
		onward: () => scriptOf.next(),
		settled: stepsTaken,
		holds: (scene, id) => voicesIn(scene).some(({ params }) => params["voice.takes"].some((take) => take.media === id)),
		voice(scene, clip) {
			const one = voicesIn(scene).find(({ id }) => id === clip);
			if (!one) return null;
			const takes = one.params["voice.takes"];
			const [, first, last = first] = CODES.exec(takes.find(({ media }) => media === one.mediaId)?.name ?? "") ?? [];
			return { at: one.startTime / SECOND, end: (one.startTime + one.duration) / SECOND, media: one.mediaId, takes, lines: first ? { first, last } : null };
		},
		back: () => void send({ kind: "note", text: say("That take was gone from the timeline. It is back.", "Take itu sudah hilang dari timeline. Sekarang ada lagi.") }),
		files: async (project) => {
			own(project);
			return filesThere();
		},
		async upload(project, name, _length, blob) {
			own(project);
			const made = await takeIn(new File([blob], name, { type: "audio/wav" }));
			if (!made) own("");
			return { id: made.info.id };
		},
		read: (project, id) => {
			own(project);
			return file(id);
		},
		download: (name, blob) => saveAs(blob, name),
		giving,
		heard: (peak) => card?.level(peak),
		changed(...all) {
			// The line from earlier is kept, or nobody said it after all.
			if (recordingNow() === "idle") detour = null;
			tell(...all);
		},
		say: (text) => void send({ kind: "note", text }),
		other: (name) => void send({ kind: "note", text: say(`The microphone you chose is not here. This one is on: ${name}.`, `Mikrofon pilihanmu tidak ada. Yang dipakai sekarang: ${name}.`) }),
		found(lines) {
			isFound = true;
			if (lines) scriptOf.find(lines.last);
		},
		kept(clip, { project, media: id, name }) {
			if (isFound) endsAt = scriptOf.line();
			isFound = false;
			send({ kind: "pickIn", clips: [clip], more: false });
			if (project === openId()) wordsOfTake(id, name);
		},
		waits: () => void send({ kind: "note", text: say("What you just recorded waits here. It comes back when you open its project.", "Rekaman barusan disimpan di sini, dan muncul lagi waktu proyeknya kamu buka.") }),
		began() {
			begunAt = scriptOf.line();
			if (lineNow()) void scriptOf.keep();
		},
		aside: ({ id, name }) => offerBack(goneLine(name ?? say("Voice take", "Take suara")), [`take/${id}`]),
		ended() {
			isFound = false;
			endsAt = scriptOf.line();
		},
		over: () => scriptOf.show(begunAt),
	});

	alsoKeeps({
		starts: "take/",
		// A store that does not answer now hides its own takes only.
		list: async () => (await recorder.aside().catch(() => [])).map(({ id, name, away }) => ({ key: `take/${id}`, what: "take", name: name ?? say("Voice take", "Take suara"), at: away, until: away + LASTS, bytes: 0 })),
		async back(key) {
			if (!(await recorder.putBack(key.slice(5)))) throw Error(say("This is gone for good.", "Ini sudah hilang selamanya."));
			return { what: "take" };
		},
		end: async (keys) => void (await Promise.all(keys.map((key) => recorder.end(key.slice(5))))),
	});
	card = voiceCard(recorder, { isOpen: () => scriptOf.isOpen(), turn: () => scriptOf.turn(), focus: () => scriptOf.focus(), whole: () => scriptOf.whole(), canWhole: () => scriptOf.canWhole(), meter: () => scriptOf.meter });

	onMade(({ ok, got }) => {
		// The answer comes in the middle of a frame.
		if (ok && got?.recorder) {
			setTimeout(() => {
				if (got.recorder.do === "again" && got.recorder.value && recordingNow() === "idle") detour = placeNow();
				void recorder.do(got.recorder);
			});
		}
		if (recorder.state.phase === "review") setTimeout(() => recorder.follow());
	});
	// The hands stay on the keys from line to line, and the clip that is selected meanwhile is the line before. So no key
	// changes the film while a take is made, and none deletes a clip from the script or the window of the takes.
	keysFirst((event) => {
		const { key, target, repeat, ctrlKey, metaKey, altKey, shiftKey } = event;
		if (isField(target)) return false;
		const { phase } = recorder.state;
		const isPlain = !ctrlKey && !metaKey && !altKey && !shiftKey;
		// A window over the editor has keys of its own, and Escape ends the full screen.
		const isFree = !document.fullscreenElement && !document.querySelector("dialog:modal");
		const isHere = isFree && (target === document.body || !!target.closest?.("#script, #voice-during"));
		if (phase === "review" && isPlain && isHere && reviewKey(key)) {
			if (!repeat) reviewKey(key)();
			return true;
		}
		// The window of the microphone has an Escape of its own.
		if (key === "Escape" && isPlain && (phase === "count" || (phase === "setup" && isQuick))) {
			void recorder.close();
			return true;
		}
		// Nothing has the focus, or the film: the keys are for the script all the same.
		if (isPlain && scriptOf.isOpen() && (target === document.body || target.id === "surface")) {
			if (key === "Enter" && ["count", "recording", "review"].includes(phase)) {
				if (!repeat) scriptOf.press();
				return true;
			}
			const by = { ArrowDown: 1, ArrowUp: -1 }[key];
			if (by && phase === "recording") {
				scriptOf.show(scriptOf.line() + by);
				recorder.mark();
				return true;
			}
		}
		if (key === "Backspace" || key === "Delete") {
			if (key === "Backspace" && isPlain && phase === "recording" && !repeat) startOver();
			return MAKES.has(phase) || !!target.closest?.("#script, #voice-before, #voice-during");
		}
		// It opens the words of a selected text (keys.js), which stops the film, and that would end the take.
		// A clip that was pressed has the keys itself, and lies in the surface.
		if (key === "Enter" && MAKES.has(phase) && (target === document.body || target.closest?.("#surface"))) return true;
		const tool = MAKES.has(phase) ? toolOf(event) : null;
		if (!tool || LOOKS.test(tool)) return false;
		if (!repeat) send({ kind: "note", text: say("A take is being made. Finish it first.", "Masih merekam. Selesaikan dulu.") });
		return true;
	});
	holdClose("recording", () => recorder.busy || recorder.isLoose, () => void recorder.close());
	window.addEventListener("beforeunload", (event) => {
		if (recorder.busy || recorder.isLoose) event.preventDefault();
	});

	let opened = -1;
	let going = null;
	onFrame(({ state }) => {
		if (state.opened !== opened) {
			opened = state.opened;
			setTimeout(async () => {
				await recorder.stop();
				tell();
				await recorder.look();
			});
		}
		if (recorder.state.phase !== "recording" || recorder.goesBack || recorder.isWhole) {
			going = null;
			return;
		}
		going ??= new Going();
		const now = { at: state.playhead / SECOND, time: performance.now() / 1000, playing: state.playing, length: state.length / SECOND };
		if (going.isLeft(now)) {
			console.info(`The take ends with the film: ${JSON.stringify(now)}`);
			setTimeout(() => recorder.stop());
		}
	});
}

/** Set while something was said that is not in the project yet: an update of the editor waits for it. */
let letGo = null;

function tell() {
	if (recorder.busy || recorder.state.phase === "review") letGo ??= holdUpdate("recording");
	else {
		letGo?.();
		letGo = null;
	}
	card?.draw(isQuick);
	// Where the card shows it, the tab of the sounds has no parts for it.
	tellLasting("recorder", hasCard() ? { phase: "elsewhere" } : recorder.state);
}
