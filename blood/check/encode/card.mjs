#!/usr/bin/env node
// Stands in for an FFmpeg with the encoder of a graphics card, on a computer that has none: it is called as FFmpeg is, and
// where "h264_nvenc" is asked for it has the FFmpeg of the system do it with libx264. Everything else goes through as it is.
// Name it in BLOOD_FFMPEG (`standIn` of this file writes a command for that).
//
//   CARD_FAILS   none      there is no card: the encoder can't be opened
//                start     it works for a trial, and ends before the first picture of a film
//                middle    it ends by itself after CARD_AFTER pictures of a film (30)
//                hangs     after as many it takes nothing more and says nothing
//                short     it ends as if all was well, and the last pictures are missing
//                broken    what it gives is no H.264
//   CARD_SAYS    a file that gets a line for each start: what it was called with
import { spawn } from "node:child_process";
import { appendFileSync, chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Writes the command to name in BLOOD_FFMPEG into `folder`, and answers where it is. `env` are settings of it. */
export function standIn(folder, env = {}) {
	const path = join(folder, "ffmpeg-with-a-card");
	const words = Object.entries(env).map(([name, value]) => `${name}='${value}'`);
	writeFileSync(path, `#!/bin/sh\n${words.length ? `export ${words.join(" ")}\n` : ""}exec '${process.execPath}' '${fileURLToPath(import.meta.url)}' "$@"\n`);
	chmodSync(path, 0o755);
	return path;
}

function main(words) {
	const { CARD_FAILS: fails = "", CARD_AFTER: after = "30", CARD_SAYS: says } = process.env;
	if (says) appendFileSync(says, `${words.join(" ")}\n`);
	const isCard = words.includes("h264_nvenc");
	const isFilm = isCard && words.includes("pipe:0");
	const gone = (why) => {
		console.error(why);
		process.exit(1);
	};
	if (words.some((word) => /^h264_(qsv|amf)$/.test(word))) gone("[h264 @ 0x1] Error creating a session");
	if (isCard && fails === "none") gone("[h264_nvenc @ 0x1] Cannot load nvcuda.dll");
	if (isFilm && fails === "start") gone("[h264_nvenc @ 0x1] OpenEncodeSessionEx failed: out of memory (10)");
	const given = [];
	for (let i = 0; i < words.length; i++) {
		// What only the card knows is left out. Its presets have names of their own.
		if (isCard && ["-tune", "-rc", "-cq", "-forced-idr", "-rc-lookahead"].includes(words[i])) i++;
		else if (isCard && words[i] === "-preset") given.push("-preset", "veryfast"), i++;
		else given.push(words[i] === "h264_nvenc" ? "libx264" : words[i]);
	}
	const size = /^(\d+)x(\d+)$/.exec(words[words.indexOf("-video_size") + 1] ?? "");
	const most = (Number(size?.[1]) * Number(size?.[2]) * 3) / 2 * Number(after);
	const child = spawn("ffmpeg", given, { stdio: [isFilm ? "pipe" : "inherit", isFilm && fails === "broken" ? "pipe" : "inherit", "inherit"] });
	// Ended from outside, as the real one is, nothing of it stays: its pictures end, and with them the other one.
	child.once("close", (code) => process.exit(code ?? 1));
	if (!isFilm) return;
	child.stdin.on("error", () => {});
	child.stdout?.on("data", (part) => process.stdout.write(part.map((byte) => byte ^ 0x55)));
	let came = 0;
	process.stdin.on("data", (part) => {
		came += part.length;
		if (came > most && fails === "middle") {
			child.kill("SIGKILL");
			gone("[h264_nvenc @ 0x1] EncodePicture failed!: device lost (3)");
		}
		if (came > most && fails === "hangs") return process.stdin.pause();
		if (came > most && fails === "short") return child.stdin.end();
		if (!child.stdin.write(part)) process.stdin.pause();
	});
	child.stdin.on("drain", () => process.stdin.resume());
	process.stdin.on("end", () => child.stdin.end());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
