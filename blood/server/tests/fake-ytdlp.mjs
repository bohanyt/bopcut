// Stands in for yt-dlp in the checks: it fetches nothing. The path of the link says what happens. Every
// call is written, a line each, to the file FAKE_CALLS names.
import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const url = new URL(args.at(-1));
const after = (name) => args[args.indexOf(name) + 1];
appendFileSync(process.env.FAKE_CALLS, `${JSON.stringify(args)}\n`);
const fail = (why) => {
	console.error(`WARNING: something else\nERROR: [site] v1: ${why}`);
	process.exit(1);
};
const what = url.pathname.slice(1);
if (url.protocol === "ytsearch15:") {
	const entries = [
		{ url: "https://videos.test/song", title: "Rain song", channel: "Ann", duration: 2 },
		{ url: "https://videos.test/album", title: "Rain, ten hours", channel: "Ann", duration: 36000 },
		{ url: "https://videos.test/now", title: "Rain now", live_status: "is_live" },
	];
	console.log(JSON.stringify({ _type: "playlist", entries }));
	process.exit(0);
}
if (what === "gone") fail("Video unavailable. See  https://example.com/help for more");

if (args.includes("-J")) {
	const about = { title: "Big: day?", channel: "Ann", duration: 3725.5, language: "id", subtitles: { en: [{}], live_chat: [{}] }, automatic_captions: { en: [{}], id: [{}], "id-orig": [{}] } };
	const all = {
		long: about,
		slow: { ...about, title: "Slow", duration: 30 },
		clip: { ...about, title: "Clip", duration: 30, subtitles: {}, automatic_captions: {} },
		song: { title: "Rain song", channel: "Ann", duration: 2 },
		list: { _type: "playlist", title: "Many" },
		soon: { ...about, live_status: "is_upcoming" },
		live: { title: "Now", is_live: true, ...(what === "live" && JSON.parse(readFileSync(process.env.FAKE_LIVE, "utf8"))) },
	};
	console.log(JSON.stringify(all[what]));
	process.exit(0);
}
if (args.includes("--skip-download")) {
	const language = after("--sub-langs");
	const lines = [
		{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "The" }, { utf8: " big", tOffsetMs: 300 }, { utf8: " goal", tOffsetMs: 700 }] },
		{ tStartMs: 3000, dDurationMs: 10, aAppend: 1, segs: [{ utf8: "\n" }] },
		{ tStartMs: 9000, dDurationMs: 1000, segs: [{ utf8: language }] },
	];
	writeFileSync(`${after("-o")}.${language}.json3`, JSON.stringify({ events: lines }));
	process.exit(0);
}
if (what === "song") {
	copyFileSync(process.env.FAKE_SOUND, after("-o").replace("%(ext)s", "m4a"));
	process.exit(0);
}
if (what === "slow") {
	for (let part = 1; part <= 100; part += 1) {
		console.log(`blood ${part * 1048576} ${100 * 1048576} NA ${100 - part}`);
		await new Promise((done) => setTimeout(done, 15));
	}
}
writeFileSync(after("-o").replace("%(ext)s", args.includes("-x") ? "m4a" : "mp4"), `${after("--download-sections")} of ${what}`);
