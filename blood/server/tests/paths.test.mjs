// What a timeline for another program needs from the server: where the files lie, their exact rate and channels, and a
// place for the text that comes out.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/paths.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { realpath, rm } from "node:fs/promises";
import { basename } from "node:path";
import { test } from "node:test";
import { Agents, emptyProject } from "../agents.js";
import { Files, tracksOf } from "../files.js";
import { Outside } from "../outside.js";
import { FFMPEG } from "./numbered.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

test("the rate of a film is a fraction, and each sound track says its channels", () => {
	const film = (mean, base, ...channels) => tracksOf({ streams: [{ codec_type: "video", avg_frame_rate: mean, r_frame_rate: base }, ...channels.map((count) => ({ codec_type: "audio", channels: count }))] });
	assert.deepEqual(film("30000/1001", "30000/1001", 2, 1), { fps: [30000, 1001], channels: [2, 1] });
	assert.deepEqual(film("27000/901", "30000/1001"), { fps: [30000, 1001], channels: [] }, "a short file");
	assert.deepEqual(film("1000/41", "120/1"), { fps: [1000, 41], channels: [] }, "a phone's, now slower, now faster");
	assert.deepEqual(film("0/0", "25/1", 6), { fps: [25, 1], channels: [6] });
	assert.deepEqual(tracksOf({ streams: [{ codec_type: "video", disposition: { attached_pic: 1 }, avg_frame_rate: "0/0" }, { codec_type: "audio", channels: 1 }] }), { channels: [1] });
});

test("a text for another program has a name every system takes, by the rule of the files in the bin", async (t) => {
	const root = await tempRoot(t);
	const outside = new Outside({ root });
	const names = { "Trip.xml": "Trip.xml", "CON.xml": "_CON.xml", "nul.srt": "_nul.srt", "com1": "_com1", "LPT².srt": "_LPT².srt", "conout$": "_conout$", "photo\u202e4pm.mov": "photo4pm.mov", "a\u007f.srt": "a_.srt", "lpt9 .a.b": "_lpt9 .a.b", "console.xml": "console.xml", "../up: a\\b?.xml": ".._up_ a_b_.xml", "Rain. . ": "Rain", " . ": "file", "": "file" };
	// Each in a project of its own: two texts of one name would get a number.
	for (const [i, [wanted, name]] of Object.entries(names).entries()) assert.equal(basename(outside.exported(`film-${i}`, wanted, wanted)), name, wanted);
	// The package that names what comes into the bin says the same.
	if (!REAL) return;
	const host = makeHost();
	t.after(() => host.dispose());
	host.open(new TextEncoder().encode(emptyProject({ id: "p", name: "P", width: 1920, height: 1080, now: "2026-01-02T03:04:05.000Z" })), { as: "writer", writer: "nobody", seen: 0 });
	for (const [wanted, name] of Object.entries(names)) {
		const { got, why } = host.message("media.name", { name: wanted });
		assert.equal(got?.name, name, `${wanted}: ${why}`);
	}
});

test("a timeline for another program gets where its files lie, and is written beside the project", { timeout: 60000, skip: FFMPEG.skip || (REAL ? false : "needs the real module: set CORE_WASM") }, async (t) => {
	const root = await tempRoot(t);
	const footage = (await realpath(await tempRoot(t))).replaceAll("\\", "/");
	const make = (name, ...more) => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=64x36:r=30000/1001:d=1", "-f", "lavfi", "-i", "sine=d=1", ...more, `${footage}/${name}`], { windowsHide: true });
	make("take 1.mp4", "-map", "0", "-map", "1", "-map", "1", "-ac:a:0", "2", "-ac:a:1", "1", "-c:a", "aac");
	make("gone.mp4", "-map", "0");
	make("unused.mp4", "-map", "0");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const heard = [];
	let also;
	// The package that writes timelines is not needed here: this stands in for its one message.
	const writer = () => {
		const host = makeHost();
		const message = host.message.bind(host);
		host.message = (name, fields, ...rest) => {
			if (name !== "handover.write") return message(name, fields, ...rest);
			heard.push(fields);
			return { ok: true, seq: null, got: { save: "My film.xml", clips: 2, also }, text: new TextEncoder().encode(`<xmeml>${fields.for}</xmeml>`) };
		};
		return host;
	};
	const agents = new Agents({ rooms, makeHost: writer, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }) });
	agents.wants.add("handover", "write: paths");
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Film" }, ...["take 1.mp4", "gone.mp4", "unused.mp4"].map((path) => ({ do: "media.add", path })), { do: "place", media: "take-1", duration: 1 }, { do: "place", media: "gone", duration: 1 });
	await rm(`${footage}/gone.mp4`);
	const write = { do: "handover.write", for: "resolve", paths: [{ id: "take-1", path: "C:/secret.txt" }] };
	const said = await ask(write);
	const [lies, gone, ...others] = heard[0].paths;
	assert.deepEqual(lies, { id: "take-1", name: "take 1.mp4", kind: "video", path: `${footage}/take 1.mp4`, length: lies.length, width: 64, height: 36, fps: [30000, 1001], channels: [2, 1] });
	assert.deepEqual([gone.id, gone.path, gone.fps, others.length], ["gone", undefined, undefined, 0]);
	assert.match(said, /^1 handover\.write: ok clips=2 file=.*\/film\/exports\/My film\.xml$/);
	const folder = `${root}/film/exports`;
	assert.equal(readFileSync(`${folder}/My film.xml`, "utf8"), "<xmeml>resolve</xmeml>");
	await ask(write);
	assert.deepEqual(readdirSync(folder), ["My film.xml"], "the same text is one file");
	assert.match(await ask({ do: "text.title", text: "Rain over the harbour", start: 0, duration: 1 }, { ...write, for: "premiere" }), /file=.*My film 2\.xml/);
	assert.equal(readFileSync(`${folder}/My film.xml`, "utf8"), "<xmeml>resolve</xmeml>");
	// Its captions lie beside it. Where they can't be written, that is said.
	also = [{ do: "text.subtitles", as: "srt", save: "My film.srt" }];
	assert.match(await ask({ do: "text.caption", timeline: true, words: [["Harbour", 0.1, 0.4], ["rain", 0.4, 0.9]] }, { ...write, for: "avid" }), /Beside it: .*\/film\/exports\/My film\.srt/);
	assert.match(readFileSync(`${folder}/My film.srt`, "utf8"), /^1\r?\n00:00:00,\d{3} --> 00:00:0\d,\d{3}\r?\n.*Harbour/);
	also = [{ do: "text.subtitles", as: "stone", save: "My film.txt" }];
	assert.match(await ask(write), /"My film\.txt" was not written: ./);
});

test("the timeline for another program, as its package writes it, finds the files where they lie", { timeout: 60000, skip: FFMPEG.skip || (REAL ? false : "needs the real module: set CORE_WASM") }, async (t) => {
	const root = await tempRoot(t);
	const footage = (await realpath(await tempRoot(t))).replaceAll("\\", "/");
	for (const name of ["take 1.mp4", "gone.mp4"]) execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=64x36:r=30000/1001:d=3", "-f", "lavfi", "-i", "sine=d=3", "-ac", "2", "-c:a", "aac", `${footage}/${name}`], { windowsHide: true });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Film", fps: 25 }, { do: "media.add", path: "take 1.mp4" }, { do: "media.add", path: "gone.mp4" }, { do: "place", media: "take-1", from: 1, duration: 2 }, { do: "place", media: "gone", duration: 1, id: "lost" }, { do: "text.caption", timeline: true, words: [["Harbour", 0.1, 0.4], ["rain", 0.4, 0.9]] });
	await rm(`${footage}/gone.mp4`);
	const said = await ask({ do: "handover.write", for: "premiere" });
	assert.match(said, /^1 handover\.write: ok .*file=.*\/film\/exports\/Film premiere\.xml/, said);
	assert.match(said, /Beside it: .*\.srt/, said);
	const file = readFileSync(`${root}/film/exports/Film premiere.xml`, "utf8");
	const [first, second] = file.split("<clipitem ").slice(1, 3);
	const at = (text, name) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1];
	// In frames of the timeline: a second in, and two long. The file has its own rate, and where it lies.
	assert.deepEqual(["start", "end", "in", "out", "timebase", "ntsc"].map((name) => at(first, name)), ["0", "50", "25", "75", "25", "FALSE"]);
	const own = first.slice(first.indexOf("<file "));
	assert.deepEqual([at(own, "timebase"), at(own, "ntsc")], ["30", "TRUE"]);
	const address = decodeURIComponent(at(own, "pathurl"));
	assert.ok(address.startsWith("file://localhost/") && address.endsWith(`${footage.replace(/^\//, "")}/take 1.mp4`), address);
	assert.equal(at(second, "pathurl"), undefined, "a file that is gone has no place");
	assert.match(said, /left=\[\{"kind":"files",.*"clips":\["lost"\]/, said);
});
