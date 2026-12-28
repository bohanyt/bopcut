// Starts the page: the host of the interface (host/host.js) and what belongs to the editor alone.
import {
	hostedBy,
	onFrame,
	PAGE_CHROME,
	plays,
	projectText,
	report,
	send,
	wake,
} from "./bridge.js";
import { pageTexts, showPageChrome } from "./chrome.js";
import { drawWhole, loseGraphics, stats } from "./draw/renderer.js";
import { acceptDrops } from "./drop.js";
import { filmsReady } from "./film.js";
import { fail, start } from "./host/host.js";
import { passKeys } from "./keys.js";
import { showPageTexts } from "./page-text.js";
import { showTips } from "./tips.js";
import { passRightClicks } from "./pointer.js";
import { addPreview } from "./preview.js";
import { offerSaves, openFolder, openProject } from "./projects.js";
import { scrollQuick } from "./quick.js";
import { grantWishes } from "./reverse.js";

const surface = document.getElementById("surface");
const player = addPreview(surface);
offerSaves();
grantWishes();

let texts = [];
onFrame(({ runs }) => {
	texts = runs;
});

const firstFrame = new Promise((done) => onFrame(done));
const host = await start().catch((error) => {
	fail(error);
	throw error;
});
hostedBy(host.send);
await firstFrame;
/** For the checks: how long it took from the address to the first frame, in milliseconds. */
const firstFrameAt = performance.now();

showPageTexts(surface);
if (PAGE_CHROME) showPageChrome(surface);
showTips(surface);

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

// For the console and the checks in blood/check. `texts` is every text on the screen with its box:
// those of the last frame, and those the page laid out itself.
window.editor = {
	send,
	report,
	plays,
	projectText,
	openProject,
	stats,
	loseGraphics,
	drawWhole,
	filmsReady,
	texts: () => [...texts, ...pageTexts()],
	firstFrameAt,
	picture: () => player.picture,
	sounds: () => player.sounds,
};
wake();

const folder = new URLSearchParams(location.search).get("project");
if (folder)
	openFolder(folder).catch((error) =>
		send({ kind: "note", text: error.message }),
	);
