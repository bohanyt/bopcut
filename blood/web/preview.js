// The preview: a plain HTML box in the place the interface keeps free for it (`PREVIEW_SLOT` in
// editor/view.blood). It shows the video or picture under the playhead, and is the clock while
// playing.
import { onFrame } from "./bridge.js";
import { media } from "./media.js";
import { sendQuick } from "./quick.js";

const SLOT = 1;
/** A playing video may run this many seconds off the timeline before it is put back. */
const MOST_DRIFT = 0.25;
const FILL =
	"position:absolute;inset:0;width:100%;height:100%;object-fit:contain;";

export function addPreview(surface) {
	const { box, inside, canvas } = makeBox();
	const place = placer(box);
	let state = null;

	/** The canvas and video show what is under the playhead. */
	function show() {
		const file = state?.media ? media.get(state.media) : null;
		box.dataset.media = file ? state.media : 0;
		swapVideo(inside, file?.video ?? null);
		canvas.style.display = file?.paint ? "" : "none";
		if (file?.video) setVideo(file.video, state, show);
		paintPicture(file);
	}

	let painted = "";
	function paintPicture(file) {
		if (!file?.paint) {
			painted = "";
			return;
		}
		const scale = Math.min(devicePixelRatio || 1, 3);
		// From the interface: asking the page would make it lay itself out in every frame.
		const [width, height] = place.size.map((v) => Math.round(v * scale));
		const wanted = `${state.media}/${state.sourceTime}/${width}/${height}`;
		if (wanted === painted || !width || !height) return;
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		file.paint(canvas.getContext("2d"), width, height, state.sourceTime);
		painted = wanted;
	}

	const clock = playClock(surface, () => state);
	onFrame((frame) => {
		state = frame.state;
		place(frame.surfaces.find((slot) => slot.slotId === SLOT));
		show();
		clock();
	});
}

function makeBox() {
	const box = document.createElement("div");
	box.id = "preview";
	box.style.cssText =
		"position:absolute;overflow:hidden;background:#000;pointer-events:none;display:none";
	// The host gives every canvas inside the surface the size of the window. It can't see into a
	// shadow root.
	const inside = box.attachShadow({ mode: "open" });
	const canvas = document.createElement("canvas");
	canvas.style.cssText = FILL;
	inside.append(canvas);
	// Above the canvas of the window, below the one of its menus.
	document.getElementById("labels").after(box);
	return { box, inside, canvas };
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

function swapVideo(inside, video) {
	const old = inside.querySelector("video");
	if (old === video) return;
	if (old) {
		old.pause();
		old.remove();
	}
	if (video) {
		video.style.cssText = FILL;
		inside.append(video);
	}
}

/** Puts a video at the time of the playhead, or lets it play along. */
function setVideo(video, { playing, sourceTime }, again) {
	const seconds = sourceTime / 1000;
	if (playing) {
		if (video.paused) play(video);
		if (!video.seeking && Math.abs(video.currentTime - seconds) > MOST_DRIFT)
			video.currentTime = seconds;
		return;
	}
	if (!video.paused) video.pause();
	if (video.seeking) {
		// The next jump waits for this one, else dragging fast would never show a picture.
		video.onseeked = () => {
			video.onseeked = null;
			again();
		};
		return;
	}
	if (Math.abs(video.currentTime - seconds) > 0.01) video.currentTime = seconds;
}

/** Without a click on the page first, a browser only plays silently. */
function play(video) {
	video.play().catch((error) => {
		if (error.name !== "NotAllowedError") return;
		video.muted = true;
		video.play().catch(() => {});
	});
}

/** Moves the playhead while the interface says it is playing. Call the answer after every frame. */
function playClock(surface, state) {
	let next = 0;
	let start = null;

	function tick(now) {
		next = 0;
		if (!state()?.playing) return;
		const { playhead } = state();
		// Someone else moved the playhead: go on from there.
		if (playhead !== start?.last) start = { now, playhead, last: playhead };
		const at = Math.round(start.playhead + Math.max(0, now - start.now));
		start.last = at;
		next = requestAnimationFrame(tick);
		sendQuick({ kind: "playedTo", at, width: surface.clientWidth });
	}

	return () => {
		if (!state()?.playing) start = null;
		else if (!next) next = requestAnimationFrame(tick);
	};
}
