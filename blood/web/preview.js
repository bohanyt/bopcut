// The preview: a plain HTML box in the place the interface keeps free for it (`PREVIEW_SLOT` in
// editor/view.blood). The film is drawn there by screen.js. Where the browser has no WebGPU, the files are
// played as they are (player.js): the picture on top and the sounds, without places, effects and texts.
import { keepQuality, onFrame, plays, report, send } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { Player } from "./player.js";
import { sendQuick } from "./quick.js";
import { say } from "./words.js";

const SLOT = 1;

export function addPreview(surface) {
	const { box, inside } = makeBox();
	const place = placer(box);
	let view = plainView(inside);
	let silent = false;
	let last = null;
	onFrame(({ state, surfaces }) => {
		place(surfaces.find((slot) => slot.slotId === SLOT));
		last = state;
		view.show(state, place.size);
	});
	// Loaded beside the page: it is large, and the page works without it.
	if (navigator.gpu && !window.plainPreview)
		import("./screen.js")
			.then(({ Screen }) => Screen.open(inside))
			.then(
				(screen) => {
					view.close();
					view = screen;
					view.mute(silent);
					if (last) view.show(last, place.size);
				},
				(error) => console.info(`The preview plays the files as they are: ${error.message}`),
			);
	// A hidden page draws no frames, so the playhead would stop and the sound go on without it.
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden) return;
		view.pause();
		send({ kind: "pause" });
	});
	return {
		/** Missing while the files are played as they are. */
		get export() {
			return view.export && ((how) => view.export(how));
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
				if (!view.draws) throw Error(say("This needs a graphics card.", "Ini butuh kartu grafis."));
				send({ kind: "note", text: await view.saveFrame() });
			} catch (error) {
				send({ kind: "note", text: error.message });
			}
		},
		textSizes: (clips) => view.textSizes?.(clips) ?? {},
		still: (how) => view.still(how),
		/** Whether `still` has something to draw with by now. */
		get draws() {
			return !!view.draws;
		},
		get picture() {
			return view.picture;
		},
		get sounds() {
			return view.sounds;
		},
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
			const now = [state.playhead, state.playing, state.revision, state.opened, state.path, media.changes, size].join();
			if (now === last) return;
			last = now;
			player.show(silent ? plays().map((one) => ({ ...one, gain: 0 })) : plays(), state.playing, size);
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
	}
	place.size = [0, 0];
	return place;
}

function clipPath({ rect: [x, y, w, h], clip: [cx, cy, cw, ch] }) {
	if (!(cw > 0 && ch > 0)) return "none";
	const cuts = [cy - y, x + w - cx - cw, y + h - cy - ch, cx - x];
	return `inset(${cuts.map((cut) => `${Math.max(0, cut)}px`).join(" ")})`;
}

/** Moves the playhead while the interface says it is playing. Call the answer after every frame. */
function playClock() {
	let next = 0;
	let start = null;
	let state = null;

	function tick(now) {
		next = 0;
		if (!state?.playing) return;
		const { playhead } = state;
		// Someone else moved the playhead: go on from there.
		if (playhead !== start?.last) start = { now, playhead, last: playhead };
		const passed = (Math.max(0, now - start.now) * SECOND) / 1000;
		const at = Math.round(start.playhead + passed);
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
