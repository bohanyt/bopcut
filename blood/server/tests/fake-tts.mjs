// A program that reads a text aloud, as BLOOD_TTS names one: 0.5 seconds for each word, times the speed.
//   node fake-tts.mjs [plain|fails|slow|mute] --text-file IN.txt --out OUT.wav --words OUT.json [--voice ID] [--speed N]
//   node fake-tts.mjs … --list-voices
// `plain` answers no list and tells no words.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { waveOf } from "../speak.js";

const given = process.argv.slice(2);
const after = (name) => (given.includes(name) ? given[given.indexOf(name) + 1] : undefined);
const how = given[0];
if (process.env.FAKE_TTS_CALLS) appendFileSync(process.env.FAKE_TTS_CALLS, `${given.filter((word) => !/[\\/]/.test(word)).join(" ")}\n`);
if (given.includes("--list-voices")) {
	if (how === "plain") process.exit(1);
	console.log(JSON.stringify({ voices: [{ id: "id-f1", name: "Sari" }, "id-m1"], speed: true }));
	process.exit(0);
}
if (how === "fails") {
	console.error("loading\nno room on the graphics card");
	process.exit(3);
}
if (how === "slow") await new Promise((done) => setTimeout(done, 30000));
if (how !== "mute") {
	const words = readFileSync(after("--text-file"), "utf8").trim().split(/\s+/);
	const each = 0.5 / Number(after("--speed") ?? 1);
	writeFileSync(after("--out"), waveOf(Buffer.alloc(Math.round(words.length * each * 16000) * 2), { rate: 16000 }));
	if (how !== "plain") writeFileSync(after("--words"), JSON.stringify(words.map((text, i) => ({ text, start: i * each, end: (i + 0.8) * each }))));
}
