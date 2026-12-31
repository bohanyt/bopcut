// The recorder of a voice (voice/README.md) with this page: the preview, the project and its files. Its parts are in the
// panel of the sounds, which is told what it does as "recorder".
import { onFrame, onMade, report, send, where } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { filesThere, openId, post, takeIn } from "./projects.js";
import { saveAs } from "./save-as.js";
import { Recorder, Refused } from "./voice/recorder.js";
import { holdUpdate } from "./updates.js";
import { tellLasting } from "./wants.js";

/** Seconds the playhead can be from where it should be before somebody moved it: a frame can come late. */
const MOVED = 0.5;
const later = (ms) => new Promise((done) => setTimeout(done, ms));

let recorder = null;

/** The key for recording. */
export const recordKey = () => recorder?.key();
/** What the recorder does now: "idle", "setup", "count", "recording" and so on. */
export const recordingNow = () => recorder?.state.phase ?? "idle";

/** The line of the script that is in view when a take begins (script.js), as `sound.take_name` takes it. */
let lineNow = () => null;
export const hearLine = (ask) => void (lineNow = ask);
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
	const file = (id) => fetch(media.get(id)?.url).then((response) => response.blob());

	recorder = new Recorder({
		place: () => ({ project: openId(), scene: where().scene, at: report().playhead / SECOND, ...linesNow() }),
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
		stop: () => void send({ kind: "pause" }),
		async seek(at, scene = where().scene) {
			send({ kind: "go", scene, at: Math.round(at * SECOND) });
			// It is there with the next frame.
			for (let i = 0; i < 50 && Math.abs(report().playhead / SECOND - at) > 0.001; i++) await later(10);
		},
		mute: (on) => view.mute(on),
		async send(project, { do: name, ...fields }) {
			own(project);
			try {
				return await post(name, fields);
			} catch (error) {
				throw error.refused ? new Refused(error.message) : error;
			}
		},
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
		changed: tell,
		say: (text) => void send({ kind: "note", text }),
	});

	onMade(({ ok, got }) => {
		// The answer comes in the middle of a frame.
		if (ok && got?.recorder) setTimeout(() => recorder.do(got.recorder));
	});
	window.addEventListener("beforeunload", (event) => {
		if (recorder.busy) event.preventDefault();
	});

	let opened = -1;
	let was = null;
	onFrame(({ state }) => {
		if (state.opened !== opened) {
			opened = state.opened;
			setTimeout(async () => {
				await recorder.stop();
				tell();
				await recorder.look();
			});
		}
		if (recorder.state.phase !== "recording") {
			was = null;
			return;
		}
		const now = { at: state.playhead / SECOND, playing: state.playing, time: performance.now() / 1000 };
		if (was && isStopped(was, now, state)) setTimeout(() => recorder.stop());
		was = now;
	});
}

/** Set while something was said that is not in the project yet: an update of the editor waits for it. */
let letGo = null;

function tell() {
	if (recorder.busy) letGo ??= holdUpdate("recording");
	else {
		letGo?.();
		letGo = null;
	}
	tellLasting("recorder", recorder.state);
}

/** Whether the film was paused or moved. When it only came to its end, people speak on. */
function isStopped(was, now, { playhead, length }) {
	if (was.playing && !now.playing) return playhead < length;
	const gone = now.at - was.at;
	return now.playing ? gone < 0 || gone > now.time - was.time + MOVED : gone !== 0;
}
