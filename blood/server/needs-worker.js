// The thread of needs.js.

import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { ONLY_MEDIA } from "./only-media.js";

const { got, text, message, files, core, ffmpeg } = workerData;
let measuring = null;

parentPort.on("message", () => {
	measuring?.kill();
	parentPort.close();
});

function pathOf(id) {
	if (!Object.hasOwn(files, id)) throw Error(`The file "${id}" is not where it was. Find it again first.`);
	return files[id];
}

/** What to say of a file that was there when the message was sent. The system's own words have a path in them. */
const gone = (path) => Error(`"${basename(path)}" can't be read. It may have been moved or deleted: find it again first.`);
const bytesOf = (id) => {
	const path = pathOf(id);
	return readFile(path).catch(() => Promise.reject(gone(path)));
};

/** Runs FFmpeg in `folder`. Answers what it wrote. */
function ran(folder, args) {
	return new Promise((done, fail) => {
		const child = spawn(ffmpeg, ["-nostdin", "-hide_banner", ...args], { cwd: folder, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
		measuring = child;
		let said = "";
		child.stderr.on("data", (part) => (said = (said + part).slice(-20000)));
		child.once("error", (error) => fail(Error(error.code === "ENOENT" ? "The movement of a video can't be measured here: FFmpeg is not installed." : error.message)));
		child.once("close", (code) => {
			measuring = null;
			if (!code) return done(said);
			if (/No such filter/.test(said)) return fail(Error("The movement of a video can't be measured here: this FFmpeg has no vid.stab. Take calm, walk, run or jolt."));
			fail(Error(`FFmpeg can't read the video: ${said.trim().split("\n").at(-1).slice(0, 200)}`));
		});
	});
}

/** How the camera of a video moved, picture by picture, as `answer` takes it. */
async function motions(id, start, seconds) {
	const path = pathOf(id);
	await access(path).catch(() => Promise.reject(gone(path)));
	const folder = await mkdtemp(join(tmpdir(), "held-"));
	try {
		const filter = "vidstabdetect=shakiness=10:accuracy=15:result=motions.txt";
		const measure = (form) => ran(folder, ["-ss", String(start), "-t", String(seconds), ...ONLY_MEDIA, "-i", path, "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", `${filter}${form}`, "-f", "null", "-"]);
		// An older vid.stab writes text and doesn't know the word for it.
		const said = await measure(":fileformat=ascii").catch((error) => (/fileformat|Option not found/.test(error.message) ? measure("") : Promise.reject(error)));
		const stream = /Stream #0:\d+.*Video:.*/.exec(said)?.[0] ?? "";
		const fps = Number(/([\d.]+) fps/.exec(stream)?.[1]);
		const [, width, height] = /[ ,](\d{2,5})x(\d{2,5})[ ,]/.exec(stream) ?? [];
		const measured = await readFile(join(folder, "motions.txt"), "latin1");
		return { text: measured, width: Number(width), height: Number(height), fps: fps || measured.split("\n").filter((line) => line.startsWith("Frame ")).length / seconds, name: basename(path) };
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

try {
	const { answer } = await import("../web/space/answer.js").catch((error) => {
		throw Error(error.code === "ERR_MODULE_NOT_FOUND" ? "Nothing here can look into a 3D scene: three.js is missing." : error.message);
	});
	let film;
	if (got.needs.some((need) => need !== "curve")) {
		const { openFilm } = await import("../web/sources/film.js");
		const { instance } = await WebAssembly.instantiate(await readFile(core), {});
		instance.exports._initialize?.();
		if (!instance.exports.open_core) throw Error("Nothing here can look into a 3D scene: the module has no frames.");
		film = openFilm(instance.exports, typeof text === "string" ? text : new TextDecoder().decode(text), {
			scene: got.scene,
			files: Object.entries(files).map(([id, path]) => ({ id, model: /\.(glb|gltf)$/i.test(path) })),
		});
		// A model whose file is gone is no model to the module.
		const asked = new Set([...(got.people ?? []), ...(got.of ?? []).map((name) => name.split(".")[0])]);
		const lost = film.clips.find((clip) => asked.has(clip.id) && typeof clip.mediaId === "string" && !Object.hasOwn(files, clip.mediaId));
		if (lost) throw Error(`The file of "${lost.name || lost.id}" is not where it was. Find it again first.`);
	}
	const { notes = [], ...fields } = await answer(got, { film, bytes: bytesOf, motions, message });
	parentPort.postMessage({ fields, notes });
} catch (error) {
	parentPort.postMessage({ why: error.message });
}
