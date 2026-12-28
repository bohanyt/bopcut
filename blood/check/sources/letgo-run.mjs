// What happens between two calls: stopped, closed, changed or broken while something is on its way.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node letgo-run.mjs

import fs from "node:fs";
import path from "node:path";
import { open, scratch, serve, tally } from "./lib.mjs";
import { files, project, video } from "./projects.mjs";

fs.writeFileSync(path.join(scratch, "media", "look.cube"), `LUT_3D_SIZE 2\n${[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b}`))).join("\n")}\n`);

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("letgo.html", { gpu: true });
/** Runs one case of the page and judges what it answers. */
async function look(name, what, text, isRight) {
	try {
		const out = await tab.evaluate(([one, x]) => window.check.run(one, x), [name, what]);
		t.check(isRight(out), text, JSON.stringify(out));
	} catch (e) {
		t.fail(`${text}: ${String(e?.message ?? e).slice(0, 400)}`);
	}
}
const plain = { text: project(), files };
const graded = { text: project({ main: [video("a", 0, 3, 0, { effects: [{ id: "e1", type: "lut", enabled: true, params: { mediaId: "look.cube" } }] })] }), files: [...files, { id: "look.cube" }] };
const none = (left) => left.bitmaps + left.frames + left.decoders === 0;

// Sent to where it stands already, the browser's player says nothing: that wait would have no end.
await look("plain", null, "without WebCodecs a video is waited for once, also at its start and past its end, and not at all twice at one place", ({ out, notes }) => out.every(([seconds, n, waits], i) => waits <= (i === 1 ? 0 : 1) && Math.abs(n - Math.min(89, seconds * 30)) <= 1) && notes.length === 1);
await look("exports", null, "an export that is stopped or breaks is over only when its sound is, too", (out) => out.length === 2 && out[0].failure === "AbortError" && out[1].failure === "Error" && out.every((one) => !one.isBusy));
await look("plays", null, "a mix that is closed or played anew before it began asks for nothing more", (out) => out.afterClose === 0 && out.fromFirst === 0 && out.fromSecond > 0 && out.isPlaying);
await look("changes", null, "a change that comes while a piece of sound is made ready is in it", (out) => out.again > 0 && out.whole > 0);
await look("damagedPicture", null, "of a damaged moving picture nothing stays decoded, and a note says so", (out) => none(out.left) && out.notes.length === 1);
await look("closedPicture", null, "a picture that comes after it was closed or forgotten is let go, without a note", (out) => out.length === 4 && out.every((one) => none(one.left) && one.notes === 0));
await look("largePicture", null, "a frame of a large moving picture that fails is said and not asked for again, and none stays after closing", (out) => out.notes.length === 1 && out.rounds <= 2 && none(out.left));
await look("closedFiles", null, "a video or sound that was closed or forgotten before its address came is not opened", (out) => Object.keys(out).length === 4 && Object.values(out).every((n) => n === 0));
await look("table", graded, "a colour table with other bytes is read again", (out) => out.once === 1 && out.twice === 2);
await look("numbers", plain, "a moment that is no number is the start", (out) => out.slice(0, 4).every((time) => time === 0) && out[4] > 0 && out[4] < 2);
await look("card", plain, "a lost card of the page is told to it and not replaced; with another one it goes on", (out) => out.asked === 0 && out.lost === 1 && out.pictures > 0 && out.isLeftToThePage);
await look("beginning", null, "an export that cannot begin leaves no file", (out) => out.did.join(", ") === "given up, taken away" && !!out.failure);
const bad = said.filter((line) => /Uncaught|Unhandled/i.test(line));
t.check(bad.length === 0, "nothing failed unseen", bad.slice(0, 5).join(" | "));
await chrome.close();
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
