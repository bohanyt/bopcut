// What the recorder does with sounds (web/voice), on made-up ones: pieces in their place, the file, what it tells about
// a microphone and a take, and a zip of them.
//   node blood/check/voice/sounds.mjs

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, finish, noise, within } from "../sound/lib.mjs";
import { zip } from "../../web/voice/files.js";
import { linesOf, oddLines } from "../../web/voice/lines.js";
import { judge, Listener } from "../../web/voice/listen.js";
import { frameAt, layOut, samplesOf, wav } from "../../web/voice/track.js";

const RATE = 48000;
const same = (name, is, want) => check(name, JSON.stringify(is) === JSON.stringify(want), JSON.stringify(is).slice(0, 200));
const joined = (some) => Int16Array.from([...some].flatMap((part) => [...part]));

// ---- pieces in their place

/** Pieces of a tenth of a second whose samples count up. `late(n)` are the milliseconds one is held up. */
function pieces(count, late = () => 0, first = 960, rate = 8000) {
	return Array.from({ length: count }, (_, n) => ({ frame: first + n * (rate / 10), ms: 5e11 + 1000 * (first / rate) + n * 100 + late(n), samples: new Int16Array(rate / 10).fill(n + 1) }));
}
const laid = layOut(pieces(30), 8000);
check("pieces lie one after another", laid.length === 24000 && laid.lost === 0 && laid.parts.every((part, n) => part.at === n * 800));
same("messages that come late move nothing", layOut(pieces(60, (n) => (n % 7 === 3 ? 400 : (n * 13) % 40)), 8000).lost, 0);
same("nor do the last ones", layOut(pieces(30, (n) => (n > 25 ? 900 : 0)), 8000).lost, 0);
const stopped = layOut(pieces(60, (n) => (n >= 20 ? 700 : 0) + ((n * 7) % 30)), 8000);
within("a stop of 0.7 seconds is a hole as long", stopped.lost / 8, 670, 730, " ms");
check("and what follows it is later", stopped.parts[19].at === 15200 && stopped.parts[20].at === 16000 + stopped.lost && stopped.parts[59].at === 47200 + stopped.lost);
const twice = layOut(pieces(90, (n) => (n >= 20 ? 700 : 0) + (n >= 26 ? 300 : 0)), 8000);
within("two stops soon after each other", twice.lost / 8, 990, 1010, " ms");
// Two clocks of a computer are up to 0.01% apart: 0.36 seconds in an hour.
same("an hour of clocks that are not alike is no hole", layOut(pieces(36000, (n) => n * 0.01), 8000).lost, 0);
const skipped = pieces(30);
skipped.splice(10, 2);
same("frames that never came are a hole", [layOut(skipped, 8000).lost, layOut(skipped, 8000).parts[10].at], [1600, 9600]);
const kept = pieces(30);
kept[28].samples = new Int16Array(2000).fill(29);
kept[29].samples = new Int16Array(160).fill(30);
same("what was kept when a page was closed reaches further than a shorter piece after it", layOut(kept, 8000).length, 24400);
same("no pieces at all", layOut([], 8000), { parts: [], length: 0, lost: 0 });

within("the frame of a moment", frameAt(pieces(30, (n) => (n % 3 ? 30 : 0)), 8000, 5e11 + 120 + 500), 3999, 4001);

const holes = [{ at: 0, samples: Int16Array.of(1, 2, 3) }, { at: 5, samples: Int16Array.of(6, 7, 8, 9) }];
same("samples with silence in the holes", [...joined(samplesOf(holes, 1, 8))], [2, 3, 0, 0, 6, 7, 8]);
same("beyond the end is silence", [...joined(samplesOf(holes, 7, 11))], [8, 9, 0, 0]);
same("from inside a hole", [...joined(samplesOf(holes, 4, 6))], [0, 6]);

const file = Buffer.from(await new Blob(wav(holes, RATE, 1, 8)).arrayBuffer());
same("a WAV file", [file.length, file.toString("latin1", 0, 4), file.readUInt32LE(4), file.toString("latin1", 8, 16), file.readUInt16LE(20), file.readUInt16LE(22), file.readUInt32LE(24), file.readUInt32LE(28), file.readUInt16LE(34), file.readUInt32LE(40), file.readInt16LE(44)], [58, "RIFF", 50, "WAVEfmt ", 1, 1, RATE, 96000, 16, 14, 2]);

// ---- what it tells

const decibels = (level) => 32767 * 10 ** (level / 20);
const hiss = noise(1, 11);
/** Noise at these levels, `[seconds, decibels]` one after another; null is exact silence. */
const sound = (parts) => Int16Array.from(parts.flatMap(([seconds, level]) => Array.from({ length: Math.round(seconds * RATE) }, () => (level === null ? 0 : Math.max(-32767, Math.min(32767, hiss() * decibels(level) * 1.73))))));
/** What is told after so many seconds of a sound. */
function told(parts, ...moments) {
	const listener = new Listener(RATE);
	const all = sound(parts);
	const out = [];
	for (let at = 0, n = 0; at < all.length; at += 4800, n++) {
		listener.add(all.subarray(at, at + 4800));
		if (moments.includes((n + 1) / 10)) out.push(listener.told);
	}
	return out;
}
same("a quiet room asks for a word", told([[5, -65]], 1, 2.9, 4), ["listening", "listening", "quiet"]);
same("a voice is heard, and stays so in its pauses", told([[1, -65], [1, -25], [3, -65]], 0.9, 2, 5), ["listening", "good", "good"]);
same("also of someone who speaks at once", told([[2, -20]], 1), ["good"]);
same("a knock is no voice", told([[1, -65], [0.1, -10], [3, -65]], 1.5, 4), ["listening", "quiet"]);
same("a muted microphone", told([[4, null]], 2.5, 3.1), ["listening", "silent"]);
same("one that is muted later, but not in a pause of its driver", told([[1, -65], [1, -20], [8, null]], 6, 8.1), ["good", "silent"]);
same("it hears again", told([[4, null], [1, -20]], 4, 5), ["silent", "good"]);
same("too loud, for two seconds", told([[1, -20], [0.3, 6], [4, -20]], 1.3, 3, 3.6), ["loud", "loud", "good"]);

const judged = (parts, lost) => judge([sound(parts)], RATE, lost);
same("a good take", judged([[0.5, -65], [2, -20], [0.3, -65], [2, -22], [0.5, -65]]).problem, "");
same("too loud", judged([[0.5, -65], [1, 8], [2, -20]]).problem, "take-loud");
same("hard to hear", judged([[0.5, -75], [2, -50], [0.5, -75]]).problem, "take-quiet");
same("one word after a long wait", judged([[40, -75], [0.6, -20], [5, -75]]).problem, "");
same("silent", [judged([[3, null]]).problem, judged([[3, -75]]).problem], ["take-silent", "take-silent"]);
same("with holes", [judged([[3, -20]], 0.05 * RATE).problem, judged([[3, -20]], 0.3 * RATE).problem], ["", "take-gaps"]);
const talk = judged([[0.8, -65], [1, -20], [1.5, -65], [1, -22], [0.4, -65], [1, -20], [0.9, -65]]);
same("its pauses", talk.pauses.map((pair) => pair.map((x) => Math.round(x * 20) / 20)), [[0, 0.8], [1.8, 3.3], [4.3, 4.7], [5.7, 6.6]]);
within("what they would save: the long ones inside it, and the one after the last word", talk.saves, 1.85, 2.05, " s");
same("in a loud room nobody can tell", judged([[1, -30], [1, -22], [1, -30], [1, -22]]).pauses, []);

// ---- a zip

const folder = mkdtempSync(join(tmpdir(), "takes-"));
const files = [["A01.wav", new Blob(wav(holes, RATE, 0, 9))], ["Rekaman 2 · é.wav", new Blob(["two"])], ["takes.json", new Blob(["{}"])]];
writeFileSync(join(folder, "takes.zip"), Buffer.from(await (await zip(files)).arrayBuffer()));
try {
	const read = "import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([z.testzip(), z.namelist(), z.read('Rekaman 2 · é.wav').decode()]))";
	const out = JSON.parse(execFileSync("python3", ["-c", read, join(folder, "takes.zip")], { encoding: "utf8" }));
	same("another program reads the zip", out, [null, files.map(([name]) => name), "two"]);
} catch (error) {
	check("another program reads the zip", false, String(error.message).slice(0, 300));
}
check("the first file in it begins as a WAV", readFileSync(join(folder, "takes.zip")).includes("RIFF"));
// ---- the lines of a script that is read in one go

{
	/** A take of these sounds with marks at these seconds, as `linesOf` cuts it. */
	const lines = (parts, marks) => {
		const samples = sound(parts);
		const tenth = RATE / 10;
		const all = Array.from({ length: Math.floor(samples.length / tenth) }, (_, n) => ({ frame: n * tenth, ms: 1000 + n * 100, samples: samples.subarray(n * tenth, (n + 1) * tenth) }));
		const { parts: laid, length } = layOut(all, RATE);
		return linesOf(marks.map(([code, at, anew]) => ({ code, ms: 1000 + at * 1000, anew })), all, { parts: laid, from: 0, to: length, rate: RATE }).map(([code, from, to]) => `${code} ${from.toFixed(1)}-${to.toFixed(1)}`);
	};
	const three = [[0.5, -70], [1, -20], [0.6, -70], [1, -20], [0.6, -70], [1, -20], [0.5, -70]];
	same("a mark in each pause", lines(three, [["A01", 0], ["A02", 1.8], ["A03", 3.4]]), ["A01 0.4-1.7", "A02 2.0-3.3", "A03 3.6-4.9"]);
	same("a key that came a little late or early takes no part of the line beside it", lines(three, [["A01", 0], ["A02", 2.4], ["A03", 2.9]]), ["A01 0.4-1.7", "A02 2.0-3.3", "A03 3.6-4.9"]);
	same("a line in which nothing was said, and one that began anew", lines(three, [["A01", 0], ["A01", 1.8, true], ["A02", 3.4], ["A03", 5]]), ["A01 2.0-3.3", "A02 3.6-4.9"]);
	same("lines without a pause are cut at the key", lines([[3, -20]], [["A01", 0], ["A02", 1.5]]).length, 2);
	same("a line that took far too long or short is odd", oddLines([["A01", 0, 2], ["A02", 2, 4], ["A03", 4, 4.5], ["A04", 5, 7], ["A05", 7, 12]], () => 30), ["A03", "A05"]);
}
finish();
