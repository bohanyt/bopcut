import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { assembleCommand } from "./assemble-command";

/** A silent 16-bit mono PCM WAV of `seconds` at 8 kHz (the same layout assemble.test.ts writes). */
function wav(seconds: number) {
	const rate = 8000, bytes = Math.round(seconds * rate) * 2;
	const out = new Uint8Array(44 + bytes);
	const view = new DataView(out.buffer);
	const tag = (at: number, text: string) => [...text].forEach((char, i) => { out[at + i] = char.charCodeAt(0); });
	tag(0, "RIFF"); view.setUint32(4, 36 + bytes, true); tag(8, "WAVE");
	tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
	view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
	tag(36, "data"); view.setUint32(40, bytes, true);
	return out;
}

let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "assemble-wav-")); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

// AGENT.md (Voices): "A WAV's length comes from its header." Only the first 1 MiB of a WAV is read to find
// its data chunk; the audio still runs to that chunk's end (#1303).
test("a WAV voice take longer than 1 MiB keeps its full length, so the lines after it are not pulled forward", async () => {
	await fs.mkdir(path.join(root, "voice"));
	await fs.writeFile(path.join(root, "naskah.txt"), "A01. Satu panjang.\nA02. Dua.");
	// 70 s at 8 kHz, 16-bit mono: 1.12 MB.
	await fs.writeFile(path.join(root, "voice", "A01.wav"), wav(70));
	await fs.writeFile(path.join(root, "voice", "A02.wav"), wav(2));
	const summary = await assembleCommand({ script: "naskah.txt", name: "long" }, root, root);
	expect(summary).toMatchObject({ voiced: 2, missing: [] });
	const draft = JSON.parse(await fs.readFile(path.join(root, "assemble", "long.draft.json"), "utf8"));
	const voice = (id: string) => (draft.ops as { element: { agent_id: string; start: number; duration: number } }[]).find((op) => op.element.agent_id === id)!.element;
	expect(voice("vo-A01").duration).toBe(70);
	expect(voice("vo-A02").start).toBe(70);
	expect(summary.duration).toBe(72);
});
