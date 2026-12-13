// Stand-ins for ffmpeg, ffprobe and a matting tool, for tests (CI has no ffmpeg). A "video" here is a
// JSON file: {"seconds", "width", "height"}, with "alpha" on a cutout; one without a size has no picture.
// "codec" and "pixelFormat" are what ffprobe says of its picture; a conversion writes the codec it encodes.
import { promises as fs } from "node:fs";
import path from "node:path";

export async function writeFakeVideoTools(folder: string) {
	const scripts = { ffmpeg: path.join(folder, "fake-ffmpeg.js"), ffprobe: path.join(folder, "fake-ffprobe.js"), matting: path.join(folder, "fake-matting.js") };
	await fs.writeFile(scripts.ffmpeg, `
		const fs = require("node:fs");
		const argv = process.argv.slice(2);
		const value = (flag) => argv[argv.indexOf(flag) + 1];
		const inputs = argv.flatMap((arg, i) => arg === "-i" ? [argv[i + 1]] : []);
		const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
		const out = argv.at(-1);
		if (argv.includes("-encoders")) {
			console.log(" V....D libx264              libx264 H.264 (codec h264)");
		} else if (argv.includes("-progress")) {
			// A conversion (convert_video): half the length reported on the way.
			const source = read(inputs[0]);
			console.log("out_time_us=" + Math.round(source.seconds * 500000));
			fs.writeFileSync(out, JSON.stringify({ ...source, codec: argv.includes("libvpx-vp9") ? "vp9" : "h264" }));
		} else if (argv.includes("-filter_complex")) {
			// Picture and matte joined: the picture's length and size, with transparency.
			fs.writeFileSync(out, JSON.stringify({ ...read(inputs[0]), alpha: true }));
		} else {
			// The range, at an even size.
			const source = read(inputs[0]);
			const seconds = Math.max(0, Math.min(source.seconds - Number(value("-ss")), Number(value("-t"))));
			fs.writeFileSync(out, JSON.stringify(source.width ? { seconds, width: source.width - source.width % 2, height: source.height - source.height % 2 } : { seconds }));
		}
	`);
	await fs.writeFile(scripts.ffprobe, `
		const fs = require("node:fs");
		let video;
		try { video = JSON.parse(fs.readFileSync(process.argv.at(-1), "utf8")); } catch { console.error("Invalid data found when processing input"); process.exit(1); }
		const streams = video.width && video.seconds > 0 ? [{ width: video.width, height: video.height, codec_name: video.codec, pix_fmt: video.pixelFormat }] : [];
		console.log(JSON.stringify({ streams, format: { duration: String(video.seconds) } }));
	`);
	// Writes a smaller matte as long as --in, or misbehaves as its first argument says.
	await fs.writeFile(scripts.matting, `
		const fs = require("node:fs");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const mode = process.argv[2];
		if (mode === "fail") { console.error("matting model missing"); process.exit(3); }
		const input = JSON.parse(fs.readFileSync(arg("--in"), "utf8"));
		if (mode !== "none") fs.writeFileSync(arg("--matte"), JSON.stringify({ seconds: input.seconds - (mode === "short" ? 0.5 : 0), width: 16, height: 9 }));
	`);
	return {
		ffmpeg: [process.execPath, scripts.ffmpeg],
		ffprobe: [process.execPath, scripts.ffprobe],
		/** BOPENCUT_CUTOUT for the stand-in tool: `ok`, `short`, `none` or `fail`. */
		matting: (mode = "ok") => `"${process.execPath}" "${scripts.matting}" ${mode}`,
	};
}

/** A stand-in video file of `seconds` at a size (none: no picture). */
export const fakeVideo = (seconds: number, size?: { width: number; height: number }) => JSON.stringify({ seconds, ...size });
