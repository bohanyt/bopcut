// Tells the server where the person is: the playhead and the selected clips. So an AI knows what "this clip" and "here"
// mean (`read` ends with it). It is no part of the project, and the server forgets it after a while.
import { onFrame, where } from "./bridge.js";
import { isShared, openId } from "./projects.js";

/** At most once in so many milliseconds. */
const RESTS = 500;
const SECOND = 120000;

/** The browser nobody sees, which draws the film for an AI (unattended.js), opens the project too. No person is there. */
const isUnseen = new URLSearchParams(location.search).has("film");

let told = "";
let timer = 0;

async function tell() {
	const project = isShared() && openId();
	if (!project || document.hidden) return;
	const { scene, playhead = 0, picked = [] } = where();
	const body = JSON.stringify({ project, scene, at: Math.round((playhead / SECOND) * 1000) / 1000, clips: picked.slice(0, 50) });
	if (body === told) return;
	told = body;
	// A server that is away is told at the next move.
	await fetch(new URL("../agent/at", location.href), { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => (told = ""));
}

onFrame(({ state }) => {
	// While it plays the playhead says nothing: where it stops does.
	if (!isUnseen && !state.playing) timer ||= setTimeout(() => ((timer = 0), tell()), RESTS);
});
