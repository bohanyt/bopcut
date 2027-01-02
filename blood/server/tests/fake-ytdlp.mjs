// Stands in for yt-dlp in the checks: it fetches nothing. The path of the link says what happens. Every
// call is written, a line each, to the file FAKE_CALLS names.
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const url = new URL(args.at(-1));
const after = (name) => args[args.indexOf(name) + 1];
appendFileSync(process.env.FAKE_CALLS, `${JSON.stringify(args)}\n`);
const fail = (why) => {
	console.error(`WARNING: something else\nERROR: [site] v1: ${why}`);
	process.exit(1);
};
const what = url.pathname.slice(1);
if (Object.keys(process.env).some((name) => /^no_proxy$/i.test(name))) fail("it may go around the proxy");
if (args.includes("--simulate")) {
	// As yt-dlp does: it reads the cookies first, and then looks at the link.
	const has = { firefox: "Extracted 1234 cookies from firefox", chrome: "Extracted 9 cookies from chrome (9 could not be decrypted)" }[after("--cookies-from-browser")];
	if (!has) fail(`could not find ${after("--cookies-from-browser")} cookies database in "somewhere"`);
	console.log(has);
	fail("file:// URLs are disabled by default");
}
if (/^ytsearch\d+:$/.test(url.protocol)) {
	const entries = [
		{ url: "https://videos.test/song", title: "Rain song", channel: "Ann", duration: 2, view_count: 1200, thumbnails: [{ url: "https://videos.test/small.jpg" }] },
		{ url: "https://videos.test/album", title: "Rain, ten hours", channel: "Ann", duration: 36000, live_status: "was_live" },
		{ url: "https://videos.test/now", title: "Rain now", live_status: "is_live" },
	];
	console.log(JSON.stringify({ _type: "playlist", entries }));
	process.exit(0);
}
if (what === "members") fail("Sign in to confirm who you are. Use --cookies-from-browser");
if (what === "gone") fail("Video unavailable. See  https://example.com/help for more");

if (args.includes("-J")) {
	const about = { title: "Big: day?", channel: "Ann", duration: 3725.5, language: "id", subtitles: { en: [{}], live_chat: [{}] }, automatic_captions: { en: [{}], id: [{}], "id-orig": [{}] }, thumbnail: "https://videos.test/large.jpg", thumbnails: [{ url: "https://videos.test/tiny.jpg", width: 120 }, { url: "https://videos.test/card.jpg", width: 336 }, { url: "https://videos.test/large.jpg", width: 1280 }] };
	const all = {
		long: about,
		slow: { ...about, title: "Slow", duration: 30 },
		clip: { ...about, title: "Clip", duration: 30, subtitles: {}, automatic_captions: {} },
		big: { title: "Trip", duration: 30, formats: [{ vcodec: "none" }, { width: 640, height: 360, fps: 30 }, { width: 1920, height: 1080, fps: 60 }, { width: 3840, height: 2160 }] },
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
	if (language === "live_chat") {
		const wrote = (seconds, who, ...runs) => ({
			replayChatItemAction: {
				actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { message: { runs }, authorName: { simpleText: `${who}!` }, authorExternalChannelId: who } } } }],
				videoOffsetTimeMsec: String(seconds * 1000),
			},
		});
		const wow = { emoji: { emojiId: "x/1", isCustomEmoji: true, shortcuts: [":wow:"] } };
		const chat = [
			wrote(0, "early", { text: "hello?" }),
			wrote(61, "a", { text: "Wow" }),
			wrote(62, "b", { text: "wow " }),
			wrote(63, "c", { text: "WOW" }),
			wrote(64, "c", { text: "what a goal" }),
			{ replayChatItemAction: { actions: [{ addBannerToLiveChatCommand: {} }], videoOffsetTimeMsec: "65000" } },
			wrote(72, "a", { text: "so " }, wow),
			wrote(400, "a", { text: "late" }),
		];
		writeFileSync(`${after("-o")}.live_chat.json`, `${chat.map((one) => JSON.stringify(one)).join("\n")}\n{"replayChat`);
		process.exit(0);
	}
	const lines = [
		{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "The" }, { utf8: " big", tOffsetMs: 300 }, { utf8: " goal", tOffsetMs: 700 }] },
		{ tStartMs: 3000, dDurationMs: 10, aAppend: 1, segs: [{ utf8: "\n" }] },
		{ tStartMs: 9000, dDurationMs: 1000, segs: [{ utf8: language }] },
	];
	writeFileSync(`${after("-o")}.${language}.json3`, JSON.stringify({ events: lines }));
	process.exit(0);
}
if (what === "big") {
	// A small one is there at once, a large one when the check says so.
	const asked = after("-S").split(",")[0];
	while (asked !== "res:360" && !existsSync(process.env.FAKE_GO)) await new Promise((done) => setTimeout(done, 20));
	const film = process.env[asked === "res:360" ? "FAKE_SMALL" : "FAKE_FILM"];
	if (film) copyFileSync(film, after("-o").replace("%(ext)s", "mp4"));
	else writeFileSync(after("-o").replace("%(ext)s", "mp4"), asked);
	process.exit(0);
}
if (what === "song") {
	copyFileSync(process.env.FAKE_SOUND, after("-o").replace("%(ext)s", "m4a"));
	process.exit(0);
}
if (["clip", "long"].includes(what) && process.env.FAKE_FILM) {
	copyFileSync(process.env.FAKE_FILM, after("-o").replace("%(ext)s", "mp4"));
	process.exit(0);
}
if (what === "slow") {
	for (let part = 1; part <= 100; part += 1) {
		console.log(`blood ${part * 1048576} ${100 * 1048576} NA ${100 - part}`);
		await new Promise((done) => setTimeout(done, Number(process.env.FAKE_STEP ?? 40)));
	}
}
writeFileSync(after("-o").replace("%(ext)s", args.includes("-x") ? "m4a" : "mp4"), `${after("--download-sections")} of ${what}`);
