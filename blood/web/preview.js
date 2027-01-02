// The preview: a plain HTML box in the place the interface keeps free for it (`PREVIEW_SLOT` in
// editor/view.blood). The film is drawn there by screen.js. Where the browser has no WebGPU, the files are
// played as they are (player.js): the picture on top and the sounds, without places, effects and texts. A line
// over them says so.
import { keepQuality, onFrame, plays, report, send, wake } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { Player } from "./player.js";
import { sendQuick } from "./quick.js";
import { pictureCame } from "./quiet.js";
import { giving } from "./save-as.js";
import { clearGround, copyPicture, savePicture } from "./still.js";
import { cutPreview, cutsOf } from "./stand.js";
import { say } from "./words.js";

const SLOT = 1;
const NO_CARD = [
	"No graphics card for this browser: texts and effects don't show, and export is off. Turn on graphics acceleration in the browser's settings, then restart it.",
	"Browser ini tidak mendapat kartu grafis: teks dan efek tidak terlihat, dan ekspor tidak bisa. Nyalakan akselerasi grafis di setelan browser, lalu buka ulang.",
];
const NO_WEBGPU = [
	"This browser has no WebGPU: texts and effects don't show, and export is off. Try a current Chrome or Edge.",
	"Tidak ada WebGPU di browser ini: teks dan efek tidak terlihat, dan ekspor tidak bisa. Coba Chrome atau Edge terbaru.",
];

export function addPreview(surface) {
	const { box, inside } = makeBox();
	const place = placer(box);
	let view = plainView(inside);
	let silent = false;
	let from = null;
	let last = null;
	const drawn = new Set();
	const line = lineIn(inside);
	/** Why nothing is drawn: English and Indonesian. */
	let missing = null;
	onFrame(({ state, surfaces }) => {
		place(surfaces.find((slot) => slot.slotId === SLOT));
		last = state;
		view.show(state, place.size);
		line(view.gone || (missing ? say(...missing) : ""));
	});
	const plain = window.plainPreview;
	if (!navigator.gpu && !plain) missing = NO_WEBGPU;
	if (!navigator.gpu || plain) pictureCame();
	// Loaded beside the page: it is large, and the page works without it.
	let started = null;
	if (navigator.gpu && !plain)
		started = import("./screen.js")
			.then(({ Screen }) => Screen.open(inside))
			.then(
				(screen) => {
					view.close();
					view = screen;
					view.drew = () => drawn.forEach((listener) => listener());
					view.mute(silent);
					view.lookFrom(from);
					if (last) view.show(last, place.size);
				},
				async (error) => {
					console.info(`The preview plays the files as they are: ${error.message}`);
					const card = await navigator.gpu.requestAdapter().catch(() => null);
					missing = card ? [`The preview didn't start: ${error.message}`, `Pratinjau gagal dimulai: ${error.message}`] : NO_CARD;
					pictureCame();
					wake();
				},
			);
	// A hidden page draws no frames, so the playhead would stop and the sound go on without it.
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden) return;
		view.pause();
		send({ kind: "pause" });
	});
	const note = (text) => send({ kind: "note", text });
	/** The picture at the playhead, as `still.js` takes it. */
	const png = async () => {
		if (!view.draws) throw Error(view.gone || say(...(missing ?? ["The preview is still starting.", "Pratinjau masih disiapkan."])));
		return view.png(clearGround());
	};
	return {
		/** Missing while the files are played as they are. */
		get export() {
			return !view.gone && view.export && ((how) => view.export(how));
		},
		/** Nothing of the film can be drawn here, and that stays so. */
		get blind() {
			return !!(view.gone || missing || plain);
		},
		/** Over when it is known whether the film can be drawn here. */
		get started() {
			return started;
		},
		/** Why there is no `export` yet. */
		get missing() {
			return view.gone || say(...(missing ?? ["The preview is still starting.", "Pratinjau masih disiapkan."]));
		},
		look: async (how) => view.look?.(how),
		/** The kinds of file it writes. */
		get formats() {
			return view.formats ?? ["mp4"];
		},
		/** The second that is seen and heard now. */
		get clock() {
			return view.clock;
		},
		mute(on) {
			silent = on;
			view.mute(on);
		},
		set quality(name) {
			keepQuality(name);
			view.quality = name;
		},
		async saveFrame() {
			try {
				note(savePicture(await giving(png())));
			} catch (error) {
				note(error.message);
			}
		},
		/** Puts the picture at the playhead into the clipboard. */
		async copyFrame(tell = note) {
			try {
				tell(await copyPicture(png()));
			} catch (error) {
				tell(error.message);
			}
		},
		textSizes: (clips) => view.textSizes?.(clips) ?? {},
		/** Whether one can type in a text on the picture here. */
		get takesTyping() {
			return !!view.typeIn;
		},
		/** Somebody types in this text on the picture, or in none any more (null). `words` is what it says where the project can't, as nothing. */
		typeIn: (clip, words) => view.typeIn?.(clip, words),
		/** Where the letters of that text stand in the picture that is shown (`Texts.written`), or null. */
		get written() {
			return view.written ?? null;
		},
		/** Calls `listener()` after each new picture: what `textSizes` answers can be another one then. */
		onDrawn: (listener) => void drawn.add(listener),
		/** The open 3D scene is seen from there, only here; null: through its camera. */
		lookFrom(camera) {
			from = camera;
			view.lookFrom?.(camera);
		},
		/** The picture at the playhead as a PNG. */
		snapshot: async () => (await png()).blob,
		still: (how) => view.still(how),
		stills: (how) => view.stills(how),
		/** Whether `still` has something to draw with by now. */
		get draws() {
			return !!view.draws;
		},
		get picture() {
			return view.picture;
		},
		get waits() {
			return view.waits ?? null;
		},
		get sounds() {
			return view.sounds;
		},
		measure: (most) => view.measure?.(most),
		get measured() {
			return view.measured ?? null;
		},
	};
}

/** A line over the picture, for as long as there is something to say. */
function lineIn(inside) {
	const line = document.createElement("p");
	line.setAttribute("role", "status");
	line.style.cssText =
		"position:absolute;z-index:1;inset:0 0 auto;margin:0;padding:8px 12px;color:#fff;background:rgb(0 0 0/.78);font:400 12px/1.45 system-ui,sans-serif;text-align:center;text-wrap:balance";
	return (text) => {
		if (text === line.textContent) return;
		line.textContent = text;
		if (text) inside.append(line);
		else line.remove();
	};
}

/** The files as they are, and a clock that moves the playhead. */
function plainView(inside) {
	const player = new Player(inside);
	const clock = playClock();
	let last = "";
	let silent = false;
	return {
		show(state, size) {
			clock(state);
			// What plays only changes with these.
			const now = [state.playhead, state.playing, state.pace, state.revision, state.opened, state.path, state.cut, media.changes, size].join();
			if (now === last) return;
			last = now;
			// Backwards no file plays: its picture is gone to again and again.
			const pace = state.pace ?? 1;
			player.show(
				plays().map((one) => ({ ...one, rate: one.rate * pace, ...(silent && { gain: 0 }) })),
				state.playing && pace > 0,
				size,
			);
		},
		pause: () => player.pause(),
		get clock() {
			return (report()?.playhead ?? 0) / SECOND;
		},
		mute(on) {
			silent = on;
			last = "";
		},
		close() {
			clock({ playing: false });
			player.close();
		},
		get picture() {
			return player.picture;
		},
		get sounds() {
			return player.sounds;
		},
	};
}

function makeBox() {
	const box = document.createElement("div");
	box.id = "preview";
	box.style.cssText =
		"position:absolute;overflow:hidden;background:#000;pointer-events:none;display:none";
	// The host gives every canvas inside the surface the size of the window. It can't see into a
	// shadow root.
	const inside = box.attachShadow({ mode: "open" });
	// Above the canvas of the window, below the one of its menus.
	document.getElementById("back").after(box);
	return { box, inside };
}

/** Moves the box to where the interface has its slot. `size` is how big that is. */
function placer(box) {
	let last = "";
	function place(slot) {
		if (!slot?.visible) {
			box.style.display = "none";
			last = "";
			return;
		}
		place.size = slot.rect.slice(2);
		const wanted = `${slot.rect}/${slot.clip}`;
		if (wanted === last) return;
		last = wanted;
		const [x, y, w, h] = slot.rect;
		Object.assign(box.style, {
			display: "",
			left: `${x}px`,
			top: `${y}px`,
			width: `${w}px`,
			height: `${h}px`,
			clipPath: clipPath(slot),
		});
		cutPreview(cutsOf(slot));
	}
	place.size = [0, 0];
	return place;
}

function clipPath(slot) {
	const cuts = cutsOf(slot);
	return cuts.some(Boolean) ? `inset(${cuts.map((cut) => `${cut}px`).join(" ")})` : "none";
}

/** Moves the playhead while the interface says it is playing. Call the answer after every frame. */
function playClock() {
	let next = 0;
	let start = null;
	let state = null;

	function tick(now) {
		next = 0;
		if (!state?.playing) return;
		const { playhead, pace = 1 } = state;
		// Someone else moved the playhead: go on from there.
		if (playhead !== start?.last || pace !== start.pace) start = { now, playhead, last: playhead, pace };
		const passed = (Math.max(0, now - start.now) * SECOND) / 1000;
		const at = Math.max(0, Math.round(start.playhead + passed * pace));
		start.last = at;
		next = requestAnimationFrame(tick);
		sendQuick({ kind: "playedTo", at });
	}

	return (now) => {
		state = now;
		if (!state.playing) start = null;
		else if (!next) next = requestAnimationFrame(tick);
	};
}
