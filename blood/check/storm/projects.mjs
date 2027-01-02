// The projects a storm begins with, and the files they play. Everything is made here.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { big, clip, compound, project, scene, simple, sound, TEXT, track, video } from "../lib/project.mjs";
import { wav } from "../lib/sounds.mjs";
import { oldProjects } from "../random/old.mjs";
import { busy } from "../random/project.mjs";

/** The files of every project: their names give the ids `film`, `phone`, `photo`, `song`. */
export const FILES = ["film.mp4", "phone.mp4", "photo.png", "song.wav"];
/** What is dropped in later, and taken out again. */
export const LATER = ["later.mp4", "extra.png", "boom.wav"];

/** Makes them in `folder`, once. They are small: nobody looks at them here. */
export function makeFiles(folder) {
	mkdirSync(folder, { recursive: true });
	const at = (name) => join(folder, name);
	const ffmpeg = (...args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "inherit"] });
	const film = (name, size, seconds) => existsSync(at(name)) || ffmpeg("-f", "lavfi", "-i", `testsrc2=s=${size}:r=10:d=${seconds}`, "-f", "lavfi", "-i", `sine=440:d=${seconds}`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "30", "-c:a", "aac", at(name));
	film("film.mp4", "192x108", 30);
	film("phone.mp4", "108x192", 30);
	film("later.mp4", "160x90", 4);
	for (const [name, color] of [["photo.png", "orange"], ["extra.png", "teal"]]) if (!existsSync(at(name))) ffmpeg("-f", "lavfi", "-i", `color=${color}:s=160x120`, "-frames:v", "1", at(name));
	const tone = (hertz) => (second) => 0.2 * Math.sin(second * hertz * 2 * Math.PI);
	if (!existsSync(at("song.wav"))) writeFileSync(at("song.wav"), wav(60, tone(330)));
	if (!existsSync(at("boom.wav"))) writeFileSync(at("boom.wav"), wav(1, tone(110)));
}

/** A few clips, some texts and a song, closed up on the main track. */
function small(random) {
	const lengths = Array.from({ length: 1 + random.below(6) }, () => 500 + 100 * random.below(30));
	let at = 0;
	const clips = lengths.map((length, i) => clip(`v${i}`, `Take ${i + 1}`, random.below(5) ? video(random.below(2) ? "film" : "phone") : { type: "image", mediaId: "photo" }, (at += length) - length, length));
	const texts = Array.from({ length: random.below(4) }, (_, i) => clip(`w${i}`, `Title ${i + 1}`, TEXT, i * 1500, 1200, { params: { content: `Words ${i + 1}` } }));
	const made = simple(clips, texts.length ? [track("words", "Titles", "text", texts)] : [], random.below(3) ? [track("music", "Music", "audio", [clip("song", "Song", sound("song"), 0, 8000, { params: { volume: -12 } })])] : []);
	made.settings.ripplesMain = random.below(3) > 0;
	return JSON.stringify(made);
}

/** A compound clip in a compound clip. */
const nested = () =>
	JSON.stringify(
		project("Nested", [
			scene("s", "Main scene", [], track("t1", "Main track", "video", [clip("a", "Start", video("film"), 0, 3000), clip("b", "Intro card", compound("inner"), 3000, 6000)]), [], { isMain: true }),
			scene("inner", "Intro card", [track("t2", "", "text", [clip("c", "Hello", TEXT, 1000, 3000)])], track("t1", "", "video", [clip("d", "Deeper", compound("deep"), 0, 9000)]), [], { kind: "compound" }),
			scene("deep", "The deepest scene", [], track("t1", "", "video", [clip("e", "Film", video("phone"), 0, 12000)]), [], { kind: "compound" }),
		]),
	);

/** Many short clips of the files that are there. */
const many = () => JSON.stringify(big(150)).replaceAll(/"m[13]"/g, '"film"').replaceAll(/"m[24]"/g, '"phone"').replaceAll('"s1"', '"song"');

/** One with every kind of clip. Nothing is asked of another computer. */
const every = (random) => busy(random).replaceAll("https://example.com/", "http://127.0.0.1:9/");

/** One that older versions of the editor wrote, in any of their ways. Its own files are not here. */
let olds = null;
const old = (random) => random.pick((olds ??= oldProjects())).text.replaceAll(/https?:\/\/[^/"]+\//g, "http://127.0.0.1:9/");

const KINDS = { small, busy: every, nested, many, old, empty: () => JSON.stringify(simple([])) };

/** A project by chance: `{ kind, text }`. */
export function anyProject(random) {
	const kind = random.pick(["small", "small", "busy", "busy", "busy", "nested", "many", "old", "empty"]);
	return { kind, text: KINDS[kind](random) };
}
