// A program that takes a voice apart, as BLOOD_SEPARATE names one: the voice is half of the sound, and so is the rest.
//   node fake-separate.mjs [short|fails|slow] --in IN.wav --voice VOICE.wav --background BACKGROUND.wav
import { readFileSync, writeFileSync } from "node:fs";

const given = process.argv.slice(2);
const after = (name) => given[given.indexOf(name) + 1];
const how = given[0];
if (how === "fails") {
	console.error("loading\nno room on the graphics card");
	process.exit(3);
}
if (how === "slow") await new Promise((done) => setTimeout(done, 30000));
const sound = readFileSync(after("--in"));
const half = Buffer.from(sound);
for (let i = 44; i + 1 < half.length; i += 2) half.writeInt16LE(sound.readInt16LE(i) >> 1, i);
writeFileSync(after("--voice"), half);
const cut = how === "short" ? Buffer.from(half.subarray(0, 44 + Math.floor((half.length - 44) / 8) * 4)) : half;
if (how === "short") {
	cut.writeUInt32LE(cut.length - 8, 4);
	cut.writeUInt32LE(cut.length - 44, 40);
}
writeFileSync(after("--background"), cut);
