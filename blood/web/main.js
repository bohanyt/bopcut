// Starts the page: the toolkit's own host (toolkit/host.js, unchanged) and what it does not have.
import { onFrame, report, send, wake } from "./bridge.js";
import { loseGraphics, stats } from "./draw/renderer.js";
import { acceptDrops, openProject } from "./drop.js";
import { passKeys } from "./keys.js";
import { media } from "./media.js";
import { passRightClicks } from "./pointer.js";
import { addPreview } from "./preview.js";
import { scrollQuick } from "./quick.js";
import { addSamples } from "./sample.js";

const surface = document.getElementById("surface");
addPreview(surface);

// The interface says how high it wants to be; that changes with the number of tracks.
let height = 0;
let texts = [];
onFrame(({ state, runs }) => {
	texts = runs;
	if (!state?.height || state.height === height) return;
	height = state.height;
	surface.style.height = `${height}px`;
});

const firstFrame = new Promise((done) => onFrame(done));
await import("./toolkit/host.js");
await firstFrame;

for (const info of addSamples()) send({ kind: "media", media: info });
passKeys();
passRightClicks(surface);
scrollQuick(surface);
acceptDrops(surface);

// The host looks at the size of the window only, and not whether it moved to a finer screen.
let sharpness = devicePixelRatio;
onFrame(() => {
	if (devicePixelRatio === sharpness) return;
	sharpness = devicePixelRatio;
	window.dispatchEvent(new Event("resize"));
});

// For the console and the checks in blood/check. `texts` is every text on the screen with its box.
window.editor = {
	send,
	report,
	openProject,
	media,
	stats,
	loseGraphics,
	texts: () => texts,
};
wake();
