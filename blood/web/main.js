// Starts the page: the host of the interface (ui/host.js) and what belongs to the editor alone.
import {
	hostedBy,
	onFrame,
	plays,
	projectHost,
	projectText,
	report,
	send,
	wake,
	where,
} from "./bridge.js";
import { pageTexts, showPageChrome, showSample } from "./chrome.js";
import { takeArrived, tellMissed } from "./arrived.js";
import { rememberProject } from "./overlays.js";
import { drawWhole, loseGraphics, stats } from "./draw/renderer.js";
import { comeCloser } from "./closer.js";
import { acceptDrops, putFiles } from "./drop.js";
import "./clip-waves.js";
import "./pointed.js";
import { filmsReady } from "./film.js";
import { onHeld } from "./hands.js";
import { hasServer } from "./server-there.js";
import { fail, start } from "./ui/host.js";
import { passKeys } from "./keys.js";
import { hearPaste } from "./links.js";
import { showTips } from "./tips.js";
import { hearTyping } from "./type-next.js";
import { feelTimeline } from "./touch.js";
import { passRightClicks } from "./pointer.js";
import { pullBoxes } from "./lasso.js";
import { keepFound } from "./finding.js";
import { keepPart } from "./posing.js";
import { fillNeeds } from "./needs.js";
import { keepEar } from "./sound/ear.js";
import { addPreview } from "./preview.js";
import { keepProjectPicture } from "./project-picture.js";
import {
	addFiles,
	offerSaves,
	onAsked,
	openFolder,
	openProject,
	openShared,
	sharedSeat,
} from "./projects.js";
import { stepsFrom } from "./removed.js";
import { opening } from "./opening.js";
import { scrollQuick } from "./quick.js";
import { insidesReady, insidesWith } from "./insides.js";
import { triesWith } from "./tried.js";
import { tellFiles } from "./wants.js";
import { counted, wavesReady } from "./waves.js";

const surface = document.getElementById("surface");
const player = addPreview(surface);
offerSaves();
triesWith(player);
insidesWith(player);
tellFiles();
fillNeeds();
keepFound();
keepPart();
keepEar();
keepProjectPicture(player);

let texts = [];
stepsFrom(() => `${report()?.opened} ${report()?.revision}`);
onFrame(({ runs }) => {
	texts = runs;
});

const firstFrame = new Promise((done) => onFrame(done));
/** The line of index.html for the time before the first frame. */
const started = () => document.getElementById("starting")?.remove();
const host = await start().catch((error) => {
	// The server went away while the page loaded, in the words of each browser.
	if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) startingFailed();
	else {
		started();
		fail(error);
	}
	throw error;
});
hostedBy(host.send);
await firstFrame;
started();
try {
	sessionStorage.removeItem("editor.starts");
} catch {
	// Nothing is kept there.
}
onHeld((held) => send({ kind: "hands", ...held }));
/** For the checks: how long it took from the address to the first frame, in milliseconds. */
const firstFrameAt = performance.now();

// Loaded beside the page. It looks for what was said and never saved.
const voice = import("./recording.js");
voice.then(({ recordVoices }) => recordVoices(player)).catch((error) => console.info(`No recorder: ${error.message}`));
showPageChrome(surface, player, () => voice.then(({ recordKey }) => recordKey()));
showTips(surface);

hearTyping();
passKeys();
hearPaste(putFiles);
passRightClicks(surface);
scrollQuick(surface);
comeCloser(surface);
feelTimeline(surface);
pullBoxes(surface);
acceptDrops(surface);

// The host looks at the size of the window only, and not whether it moved to a finer screen.
let sharpness = devicePixelRatio;
const lookSharp = () => {
	if (devicePixelRatio === sharpness) return;
	sharpness = devicePixelRatio;
	window.dispatchEvent(new Event("resize"));
};
onFrame(lookSharp);
const watchSharpness = () => {
	lookSharp();
	matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", watchSharpness, { once: true });
};
watchSharpness();

// For the console and the checks in blood/check. `texts` is every text on the screen with its box:
// those of the last frame, and those the page laid out itself.
window.editor = {
	send,
	report,
	where,
	plays,
	projectText,
	openProject,
	openShared,
	addFiles,
	host: projectHost,
	seat: sharedSeat,
	stats,
	loseGraphics,
	drawWhole,
	filmsReady: () => filmsReady() && wavesReady(),
	insidesReady,
	waves: counted,
	showSample,
	texts: () => [...texts, ...pageTexts()],
	firstFrameAt,
	picture: () => player.picture,
	waits: () => player.waits,
	still: (how) => player.still(how),
	sounds: () => player.sounds,
	// Where a film stops for a moment: `measure()`, play it, then `slowest()`.
	measure: (most) => player.measure(most),
	slowest: () => player.measured,
};
wake();

// `?project=` names a folder with a project to edit alone, `?shared=` a project of this server. Without a server the
// browser keeps the projects.
const asked = new URLSearchParams(location.search);
const folder = asked.get("project");
const shared = asked.get("shared");
/** A film an agent asked for while no person is there to press Export (server/films.js). */
const makeFilm = (id) => import("./unattended.js").then(({ makeAsked }) => makeAsked(id, player)).catch((error) => console.info(`No film: ${error.message}`));
/** Nobody sees this page: it goes once its film is done, or when the server can't be reached and nobody else ends it. */
const goes = () => {
	close();
	location.replace("about:blank");
};
onAsked((got) => got?.film && makeFilm(got.film));
if (shared) {
	const veil = opening();
	openShared(shared, undefined, { there: veil.close, failed: veil.failed }).then((opened) => {
		if (!opened) return;
		if (asked.get("film")) return makeFilm(asked.get("film")).then(goes);
		rememberProject();
		takeArrived(asked).catch((error) => send({ kind: "note", text: error.message }));
	}, (error) => (asked.get("film") ? goes() : veil.failed(error.message)));
} else if (folder)
	openFolder(folder).then(
		(opened) => opened && rememberProject(),
		(error) => send({ kind: "note", text: error.message }),
	);
else if (!hasServer) import("./alone/keep.js").then(async ({ keepHere }) => {
		window.editor.here = await keepHere();
		tellMissed();
	});
