// Starts the page: the toolkit's own host (toolkit/host.js, unchanged) and what it does not have.
import { onFrame, plays, projectText, report, send, wake } from "./bridge.js";
import { loseGraphics, stats } from "./draw/renderer.js";
import { acceptDrops } from "./drop.js";
import { filmsReady } from "./film.js";
import { passKeys } from "./keys.js";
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
await import("./toolkit/host.js");
await firstFrame;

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
	plays,
	projectText,
	openProject,
	stats,
	loseGraphics,
	filmsReady,
	texts: () => texts,
	picture: () => player.picture,
	sounds: () => player.sounds,
};
wake();

const folder = new URLSearchParams(location.search).get("project");
if (folder)
	openFolder(folder).catch((error) =>
		send({ kind: "note", text: error.message }),
	);
