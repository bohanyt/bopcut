// What the effects do while the film plays: how much a compressor takes away, hearing a clip or a whole track without
// them, the mark on a track that has some, and the audio track of a file that is chosen. It needs WebGPU, for the real
// mixer, and FFmpeg: it runs beside `film`, see blood.yml.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 165;

const S = 120_000;
const LONG = 20;
const COMP = { compOn: true, compThreshold: -30, compRatio: 4, compRelease: 60 };
const clip = (id, name, mediaId, params) => ({
	id, name, type: "audio", sourceType: "upload", mediaId, startTime: 0, duration: LONG * S, sourceDuration: LONG * S, trimStart: 0, trimEnd: 0, params,
});
const LOUD = project("Loud", [
	scene(
		"s",
		"Main scene",
		[],
		track("t1", "Video", "video", []),
		[
			track("t2", "Band", "audio", [clip("c1", "Song", "a1", COMP)], { audioFx: { ...COMP, compThreshold: -50 } }),
			track("t3", "Game", "audio", [clip("c2", "Recording", "a2", COMP)]),
		],
		{ isMain: true },
	),
]);

/** A file with two audio tracks: the first silent, the second a loud tone. */
function twoTracks() {
	const file = path.join(os.tmpdir(), `two-${process.pid}.mkv`);
	const from = (what) => ["-f", "lavfi", "-t", String(LONG), "-i", what];
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...from("anullsrc=r=48000:cl=mono"), ...from("aevalsrc=0.5*sin(440*2*PI*t):s=48000"), "-map", "0", "-map", "1", "-c:a", "pcm_s16le", file]);
	const bytes = fs.readFileSync(file);
	fs.rmSync(file);
	return bytes;
}

export default async function (first, check, { steps }) {
	const id = "loud";
	await steps.make(id, JSON.stringify(LOUD));
	steps.fill(id, [
		{ id: "a1", name: "song.wav", kind: "audio", duration: LONG, audio: 1, bytes: wav(LONG, tone(0.5)) },
		{ id: "a2", name: "recording.mkv", kind: "audio", duration: LONG, audio: 2, bytes: twoTracks() },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await page.readZoom();
	await page.until(() => editor.picture(), "the real preview", 15000);
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const part = (key) => tab.locator(`#settings [data-key="${key}"]`);
	const text = async () => JSON.parse(await tab.evaluate(() => editor.projectText())).scenes[0].tracks.audio;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	/** The decibels a meter shows, once they are what is expected and stay so for a moment. */
	const shows = async (key, isRight, what) => {
		let now;
		for (let i = 0, right = 0; i < 80; i++) {
			await page.wait(100);
			now = Number(await part(key).getAttribute("aria-valuenow"));
			right = isRight(now) ? right + 1 : 0;
			if (right === 3) return now;
		}
		throw Error(`${what}: ${now} dB. The page says "${await note()}", the sound ${JSON.stringify(await tab.evaluate(() => editor.picture()))}`);
	};
	const play = async (from = 500) => {
		if ((await page.report()).playing) await page.key("Space");
		await page.seek(from);
		await page.key("Space");
		await page.until(() => editor.report().playing, "the film to play", 10000);
	};

	await check("the mark on a track with effects opens them", async () => {
		equal(await page.offers("Effects of Game"), false, "a mark on a track without effects");
		await page.press("Effects of Band");
		await page.wait(300);
		equal(await part("bus").isVisible(), true, "the effects of the track");
		const isInView = await part("bus").evaluate((title) => {
			const [box, room] = [title.getBoundingClientRect(), document.querySelector("#settings").getBoundingClientRect()];
			return box.top >= room.top - 1 && box.bottom <= room.bottom + 1;
		});
		equal(isInView, true, "in view");
		await page.look("track-effects");
	});

	await check("a compressor shows how much it takes away while it plays", async () => {
		await select("Song");
		await part("fx:comp").click();
		equal(await part("meter:comp").getAttribute("aria-valuenow"), "0.0", "before it plays");
		await play();
		// 24 dB over its threshold, a quarter of that left.
		const down = await shows("meter:comp", (now) => now > 12 && now < 22, "it takes away");
		await part("meter:comp").scrollIntoViewIfNeeded();
		await page.look("compressor");
		return `${down} dB, "${await part("meter:comp").innerText()}"`;
	});

	await check("the sound stands behind the curve of the equalizer while it plays, at its pitch", async () => {
		await select("Song");
		await part("add").locator("select").selectOption("equalizer");
		const graph = part("bands:eq");
		if (!(await graph.isVisible())) await part("fx:eq").click();
		await graph.scrollIntoViewIfNeeded();
		if ((await page.report()).playing) await page.key("Space");
		const area = () => graph.locator(".tones").getAttribute("d");
		await page.until(() => !document.querySelector("#settings .bands .tones").getAttribute("d"), "nothing behind it while the film stands", 5000);
		await play();
		/** Where the area is highest, as a pitch: the song is one tone of 440 Hz. */
		let pitch = 0;
		for (let i = 0; i < 80 && !(pitch > 400 && pitch < 490); i++) {
			await page.wait(100);
			const places = [...((await area()) ?? "").matchAll(/L(\S+) (\S+?)(?=[LV])/g)].map(([, x, y]) => [Number(x), Number(y)]);
			if (places.length) pitch = 20 * 1000 ** (places.reduce((best, one) => (one[1] < best[1] ? one : best))[0] / 240);
		}
		if (!(pitch > 400 && pitch < 490)) throw Error(`the highest is at ${Math.round(pitch)} Hz`);
		await page.look("equalizer-sound");
		await page.key("Space");
		await page.until(() => !document.querySelector("#settings .bands .tones").getAttribute("d"), "nothing behind it once the film stands", 5000);
		await page.key("Control+z");
		return `${Math.round(pitch)} Hz`;
	});

	await check("a clip is heard without its effects, and with them again", async () => {
		const before = JSON.stringify(await text());
		await play();
		await part("bus:fx:comp").click();
		const quiet = await shows("bus:meter:comp", (now) => now > 3, "the track takes away");
		await part("dry").click();
		await shows("meter:comp", (now) => now === 0, "the clip still takes away");
		// Louder than before, it reaches the effects of the track, which take more away.
		const loud = await shows("bus:meter:comp", (now) => now > quiet + 5, `the track takes away, ${quiet} dB before`);
		equal(await part("dry").getAttribute("aria-checked"), "true", "the switch");
		await page.look("dry");
		await play();
		await part("dry").click();
		await shows("meter:comp", (now) => now > 12, "with them again it takes away");
		equal(JSON.stringify(await text()), before, "the project");
		return `the track took ${quiet} dB, and ${loud} dB without the effects of the clip`;
	});

	await check("a whole track is heard without its effects", async () => {
		await play();
		await part("bus:dry").click();
		await shows("bus:meter:comp", (now) => now === 0, "the track still takes away");
		await shows("meter:comp", (now) => now > 12, "its clip takes away");
		await part("bus:dry").click();
		await shows("bus:meter:comp", (now) => now > 3, "with them again it takes away");
	});

	await check("the audio track that is chosen is the one that is heard", async () => {
		await page.key("Space");
		await select("Recording");
		await play();
		await page.wait(1000);
		equal(await part("meter:comp").getAttribute("aria-valuenow"), "0.0", "the silent one");
		// The clip shows the one that plays.
		const inks = async (name) => {
			const at = await page.look(name);
			const { x, y, width, height } = await page.clip("Recording");
			const [low, high] = [await at(x + width * 0.7, y + height - 3), await at(x + width * 0.7, y + height - 9)];
			return Math.max(...low.map((c, k) => Math.abs(c - high[k]))) < 12 ? "loud" : "silent";
		};
		equal(await inks("track-1"), "silent", "the drawing of the first");
		await part("plays").locator("select").selectOption("2");
		// No file is begun while it plays.
		await page.key("Space");
		await page.settle();
		equal(await inks("track-2"), "loud", "the drawing of the second");
		await play();
		await shows("meter:comp", (now) => now > 12, "the second one is not heard");
		await page.key("Space");
		await shows("meter:comp", (now) => now === 0, "nothing plays, and it takes away");
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
