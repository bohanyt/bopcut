// The colours of a video beside those the browser's own player shows. Files say how their colours were written, in
// themselves or in what holds them, or they do not.
//
//   SCRATCH=<a folder outside the repository, with media/> node colours-run.mjs [make | hevc]
//
// `make` only writes the files, for a machine whose browser reads more kinds than the one that has ffmpeg. `hevc` looks at
// the H.265 files alone and fails when the browser does not play them.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { open, scratch, serve, tally } from "./lib.mjs";

const wish = process.argv[2] ?? "";
const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const said709 = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
const x264 = ["-c:v", "libx264"];
const x265 = ["-c:v", "libx265", "-tag:v", "hvc1", "-x265-params", "log-level=error"];
const inside = (what) => ["-c:v", "libx265", "-tag:v", "hvc1", "-x265-params", `log-level=error:${what}`];
const files = [
	["untold.mp4", "320x180", "bt601", ...x264],
	["told.mp4", "320x180", "bt709", ...x264, ...said709],
	["told-inside.mp4", "320x180", "bt709", ...x264, ...said709, "-movflags", "-write_colr"],
	["untold-large.mp4", "1280x720", "bt709", ...x264],
	["untold-full.mp4", "320x180", "bt601", ...x264, "-color_range", "pc"],
	["untold-tall.mp4", "360x640", "bt601", ...x264],
	["untold-taller.mp4", "408x720", "bt709", ...x264],
	["untold.webm", "320x180", "bt601", "-c:v", "libvpx-vp9"],
	["h265-untold.mp4", "640x360", "bt601", ...x265],
	["h265-told.mp4", "640x360", "bt709", ...x265, ...said709],
	["h265-told-inside.mp4", "640x360", "bt709", ...inside("colorprim=bt709:transfer=bt709:colormatrix=bt709"), "-movflags", "-write_colr"],
	["h265-untold-large.mp4", "1280x720", "bt709", ...x265],
	["h265-untold-tall.mp4", "360x640", "bt601", ...x265],
];
const six = ["red", "lime", "blue", "yellow", "gray", "0x804020"];
for (const [name, size, matrix, ...more] of files) {
	if (fs.existsSync(path.join(media, name))) continue;
	const [width, height] = size.split("x").map(Number);
	const inputs = six.flatMap((colour) => ["-f", "lavfi", "-i", `color=${colour}:s=${Math.ceil(width / 6 / 2) * 2}x${height}:r=30:d=1,format=rgb24`]);
	const picture = `hstack=inputs=6,scale=${width}:${height}:flags=neighbor:out_color_matrix=${matrix}:out_range=${name.includes("full") ? "pc" : "tv"},format=yuv420p,setsar=1`;
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", picture, ...more, path.join(media, name)]);
}
if (wish === "make") process.exit(0);

const t = tally();
const { server } = await serve();
const { chrome, tab } = await open("video.html");
try {
	for (const [name] of files) {
		const isNew = name.startsWith("h265");
		if (wish === "hevc" && !isNew) continue;
		if (isNew && !(await tab.evaluate((x) => window.check.plays(x), { name }))) {
			if (wish === "hevc") t.fail(`${name}: this browser does not play it, so it is not checked`);
			else console.log(`       ${name}: this browser does not play it, so it is not checked here`);
			continue;
		}
		try {
			const { ours, theirs, space, notes } = await tab.evaluate((x) => window.check.colours(x), { name });
			const off = Math.max(...ours.flatMap((colour, i) => colour.map((x, k) => Math.abs(x - theirs[i][k]))));
			t.check(off >= 0 && off <= 3 && ours[0][0] > 200 && ours[2][0] < 60, `${name}: its colours are those of the browser's own player`, `${off} of 255 off; ${ours.map((one) => one.join(",")).join(" ")}, the player ${theirs.map((one) => one.join(",")).join(" ")}; ${JSON.stringify(space)} ${notes.join(" ")}`);
		} catch (e) {
			t.fail(`${name}: ${String(e?.stack ?? e).slice(0, 500)}`);
		}
	}
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
