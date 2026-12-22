import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownVoices, parseOwnVoices } from "./own-voices";
import { voiceCommand } from "./voice";
import { handleOwnVoicesGet, handleVoicePost } from "./voice-route";

let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "own-voices-")); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

/** A stand-in voice: writes half a second of silence, notes what it was called with, and answers --list-voices with `list` (or fails on it). */
async function command(name: string, list: string | null) {
	const file = path.join(root, `${name}.js`);
	await fs.writeFile(file, `
		const fs = require("node:fs");
		const args = process.argv.slice(2);
		if (args.includes("--list-voices")) {
			fs.appendFileSync(${JSON.stringify(path.join(root, `${name}.asked`))}, "x");
			${list === null ? 'console.error("unrecognized arguments"); process.exit(2);' : `console.log(${JSON.stringify(list)}); process.exit(0);`}
		}
		if (!args.includes("--out")) process.exit(2);
		const out = Buffer.alloc(44 + 8000);
		out.write("RIFF", 0); out.writeUInt32LE(36 + 8000, 4); out.write("WAVE", 8); out.write("fmt ", 12);
		out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(8000, 24);
		out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(8000, 40);
		fs.writeFileSync(args[args.indexOf("--out") + 1], out);
		fs.writeFileSync(${JSON.stringify(path.join(root, `${name}.args`))}, JSON.stringify(args.slice(args.indexOf("--words") + 2)));
	`);
	return {
		setting: `"${process.execPath}" "${file}"`,
		args: async () => JSON.parse(await fs.readFile(path.join(root, `${name}.args`), "utf8")),
		asked: () => fs.readFile(path.join(root, `${name}.asked`), "utf8").then((text) => text.length, () => 0),
	};
}
const signal = () => AbortSignal.timeout(20_000);
const LIST = JSON.stringify({ voices: [{ id: "id-f1", name: "Sari" }, "Budi Tua"], speed: true });

test("a list of voices is read as an object or an array, after what a tool prints first; anything else is no list", () => {
	expect(parseOwnVoices(LIST)).toEqual({ voices: [{ id: "id-f1", name: "Sari" }, { id: "Budi Tua", name: "Budi Tua" }], speed: true });
	expect(parseOwnVoices('Loading the model...\n["a", {"id": "b"}]\n')).toEqual({ voices: [{ id: "a", name: "a" }, { id: "b", name: "b" }], speed: false });
	expect(parseOwnVoices('{"speed": true}')).toEqual({ voices: [], speed: true });
	// Nothing that could be read as an option, or that is not a list.
	for (const printed of ["", "a, b", "[broken", '["--out"]', '[{"name": "x"}]', '{"voices": "a"}', '["a\\nb"]', "[null]"]) expect(parseOwnVoices(printed)).toBeNull();
});

test("a listed voice and a speed go to the command; others are refused, naming the ones there are, and it is asked once", async () => {
	const { setting, args, asked } = await command("lists", LIST);
	const speak = (input: { voice?: string; speed?: number; style?: string }) => voiceCommand({ name: "hook", text: "Halo", replace: true, ...input }, root, signal(), setting);
	await speak({ voice: "Budi Tua", speed: 1.25 });
	expect(await args()).toEqual(["--voice", "Budi Tua", "--speed", "1.25"]);
	await speak({});
	expect(await args()).toEqual([]);
	await expect(speak({ voice: "Kore" })).rejects.toThrow('has no voice "Kore". It has: id-f1, Budi Tua.');
	await expect(speak({ speed: 9 })).rejects.toThrow("Pass a speed from 0.5 to 2");
	await expect(speak({ speed: Number.NaN })).rejects.toThrow("Pass a speed");
	await expect(speak({ style: "calm" })).rejects.toThrow("takes none");
	expect(await asked()).toBe(1);
});

test("a command that knows no list keeps working and is never given a voice or a speed", async () => {
	const { setting, args } = await command("plain", null);
	expect(await ownVoices(setting, signal())).toEqual({ voices: [], speed: false });
	await expect(voiceCommand({ name: "hook", text: "Halo", replace: true, voice: "a" }, root, signal(), setting)).rejects.toThrow("lists no voices");
	await expect(voiceCommand({ name: "hook", text: "Halo", replace: true, speed: 1.1 }, root, signal(), setting)).rejects.toThrow("does not say it takes a speed");
	// The editor may still remember a voice of another command: this one speaks in its own.
	const response = await handleVoicePost(new Request("http://localhost/api/agent/voice", { method: "POST", body: JSON.stringify({ text: "Halo", voice: "id-f1", speed: 1.5 }) }), { filesRoot: root, tool: setting });
	expect(response.status).toBe(200);
	expect(await args()).toEqual([]);
});

test("the Voice tab gets the list, and Read aloud speaks in the voice it picks", async () => {
	const { setting, args } = await command("tab", LIST);
	const get = (tool: string | undefined) => handleOwnVoicesGet(new Request("http://localhost/api/agent/voice?own=1"), tool).then((response) => response.json());
	expect(await get(setting)).toEqual({ voices: [{ id: "id-f1", name: "Sari" }, { id: "Budi Tua", name: "Budi Tua" }], speed: true });
	expect(await get(" ")).toEqual({ voices: [], speed: false });
	const post = async (body: object) => (await (await handleVoicePost(new Request("http://localhost/api/agent/voice", { method: "POST", body: JSON.stringify(body) }), { filesRoot: root, tool: setting })).json()).path;
	const quick = await post({ text: "Halo", voice: "id-f1", speed: 1.5 });
	expect(await args()).toEqual(["--voice", "id-f1", "--speed", "1.5"]);
	// Another speed is another file.
	expect(await post({ text: "Halo", voice: "id-f1" })).not.toBe(quick);
	expect(await args()).toEqual(["--voice", "id-f1"]);
});
