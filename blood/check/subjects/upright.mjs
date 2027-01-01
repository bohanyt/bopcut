// Tall-frame editing: another cut in 9:16, halves, fill, moments quick tools, handover export.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { project, scene, track, video } from "../lib/project.mjs";
import { knocks, talk, wav } from "../lib/sounds.mjs";

export const seconds = 90;

const S = 120_000;
/** `BEAT_INK` and `BAR_INK` in editor/heard.blood. */
const BEATS = [[0xff, 0xe4, 0x9a], [0xff, 0xae, 0x1a]];
const WORDS = [
	["so", 0.5, 1],
	["this", 1.2, 2],
	["door", 4, 5],
	["ehm", 6, 6.3],
	["opens.", 7, 8],
].map(([text, start, end]) => ({ text, start, end }));
const clip = (id, name, what, start, len) => ({
	id,
	name,
	...what,
	startTime: start * S,
	duration: len * S,
	sourceDuration: len * S,
	trimStart: 0,
	trimEnd: 0,
	params: {},
});

const WIDE = project("Upright", [
	scene(
		"s",
		"Main scene",
		[],
		track("main", "Video", "video", [clip("wide", "Wide", video("v1"), 0, 6)]),
		[
			track("voice", "Voice", "audio", [
				clip("take", "Take", { type: "audio", sourceType: "upload", mediaId: "a1" }, 0, 10, {
					caption: {
						approximate: false,
						words: WORDS,
					},
				}),
			]),
			track("music", "Music", "audio", [clip("song", "Song", { type: "audio", sourceType: "upload", mediaId: "a2" }, 0, 20)]),
		],
		{ isMain: true },
	),
]);

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	if (!process.env.FILM) {
		await check("a test film is set", () => {
			throw Error("FILM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `upright-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(WIDE));
	const film = fs.readFileSync(process.env.FILM);
	const greenPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "upright-")), "green.mp4");
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=lime:s=320x180:r=30:d=6", "-pix_fmt", "yuv420p", greenPath]);
	steps.fill(id, [
		{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: film, words: [{ text: "cut", start: 0, end: 0.4 }] },
		{ id: "v2", name: "green.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(greenPath) },
		{ id: "a1", name: "take.wav", kind: "audio", duration: 10, audio: 1, bytes: wav(10, talk()), words: WORDS },
		{ id: "a2", name: "song.wav", kind: "audio", duration: 20, audio: 1, bytes: wav(20, knocks) },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	await page.openShared(id);
	await page.settle();
	await page.readZoom();
	await tab.evaluate(() => {
		window.showSaveFilePicker = undefined;
	});

	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const sizes = async () => {
		const { scenes, settings } = await read();
		return scenes
			.map(({ canvasSize: own, id }) => {
				const { width, height } = own ?? settings.canvasSize;
				return `${id}:${width}x${height}`;
			})
			.join(" ");
	};
	const openCut = async (which) => {
		await page.press("Scenes", "#tabs");
		await page.wait(200);
		await tab.locator('#bin [data-key^="open:"]').nth(which).click();
		await page.wait(300);
	};
	const pick = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const previewRGB = async (shareY) => {
		await page.go(1);
		await page.wait(400);
		const box = await tab.evaluate(() => {
			const el = document.getElementById("preview");
			const { left, top, width, height } = el.getBoundingClientRect();
			return { left, top, width, height };
		});
		const at = await page.look("upright-frame");
		const x = box.left + box.width * 0.5;
		const y = box.top + box.height * shareY;
		return at(x, y);
	};
	const barShare = async () => {
		const at = await page.look("upright-bars");
		const box = await tab.evaluate(() => {
			const { left, top, width, height } = document.getElementById("preview").getBoundingClientRect();
			return { left, top, width, height };
		});
		let dark = 0;
		let n = 0;
		for (let x = 0.05; x <= 0.95; x += 0.08) {
			for (const y of [0.04, 0.96]) {
				n++;
				const [r, g, b] = await at(box.left + box.width * x, box.top + box.height * y);
				if (r < 45 && g < 45 && b < 50) dark++;
			}
		}
		return dark / n;
	};
	/** Where the voice ends. The music plays on. */
	const voiceEnd = async () => {
		const { scene } = await tab.evaluate(() => editor.where());
		const { audio } = (await read()).scenes.find(({ id }) => id === scene).tracks;
		return Math.max(...audio.flatMap(({ elements }) => elements).filter(({ mediaId }) => mediaId === "a1").map((one) => (one.startTime + one.duration) / S));
	};

	await check("a wide cut gets a tall copy, and the first stays wide", async () => {
		const before = await sizes();
		equal(before.includes("s:1920x1080"), true, "wide cut");
		await page.press("Scenes", "#tabs");
		await page.wait(200);
		await page.press("Duplicate as a new scene", "#bin");
		await page.wait(300);
		const two = await sizes();
		if (!/1920x1080/.test(two)) throw Error(`lost wide size: ${two}`);
		if (two.split(" ").length !== 2) throw Error(`expected two cuts, got ${two}`);
		await page.press("9:16", "#bin");
		await page.wait(400);
		const tall = await sizes();
		if (!/1080x1920/.test(tall)) throw Error(`tall size missing: ${tall}`);
		await openCut(0);
		equal((await sizes()).includes("s:1920x1080"), true, "first cut still wide");
		await openCut(1);
		return two;
	});

	await check("in the tall cut two clips fill the top and bottom halves", async () => {
		await page.press("Media", "#tabs");
		await tab.locator('#bin .tile[aria-label^="green.mp4"]').dblclick();
		if (await tab.locator("#trimmer").isVisible()) await page.press("Add all", "#trimmer");
		await page.settle();
		await page
			.until(() => {
				const scene = JSON.parse(editor.projectText()).scenes.find((s) => s.id === editor.where().scene);
				return scene.tracks.main.elements.length >= 2;
			}, "two clips on the main track", 15000)
			.catch(() => {
				throw Error("no second video clip on the timeline");
			});
		const secondName = await tab.evaluate(() => {
			const scene = JSON.parse(editor.projectText()).scenes.find((s) => s.id === editor.where().scene);
			const clips = scene.tracks.main.elements;
			return clips.length >= 2 ? clips[clips.length - 1].name : "";
		});
		if (!secondName) throw Error("no name for the second clip");
		await pick(secondName);
		const secondBox = await page.clip(secondName);
		await page.drag([secondBox.x + secondBox.width * 0.2, secondBox.y + secondBox.height / 2], [page.x(500), secondBox.y + secondBox.height / 2]);
		await page.wait(300);
		const box = await page.clip("Wide");
		await page.drag([box.x + box.width / 2, box.y + box.height / 2], [page.x(6000), box.y + box.height / 2]);
		await page.wait(400);
		await pick("Wide");
		await page.press("Top half", "#settings");
		await page.wait(400);
		await pick(secondName);
		await page.press("Bottom half", "#settings");
		await page.wait(400);
		const top = await previewRGB(0.22);
		const bottom = await previewRGB(0.78);
		if (!(top[0] > top[1] + 30 && top[0] > top[2] + 30)) throw Error(`top looks ${top}`);
		if (!(bottom[1] > bottom[0] + 30 && bottom[1] > bottom[2] + 30)) throw Error(`bottom looks ${bottom}`);
		await page.key("Control+z");
		await page.wait(400);
		const undone = await previewRGB(0.78);
		if (undone[1] > undone[0] + 25) throw Error(`undo did not undo the last half (${undone})`);
		return `top ${top.join()} bottom ${bottom.join()}`;
	});

	await check("Fill on a wide clip in the tall frame leaves no empty bars", async () => {
		await pick("Wide");
		await page.press("Fill", "#settings");
		await page.wait(500);
		await page.go(1);
		const share = await barShare();
		if (share > 0.25) throw Error(`${(share * 100).toFixed(0)}% of the top and bottom edge looks empty`);
		return `${(share * 100).toFixed(0)}% dark edge`;
	});

	await check("handover export names each clip and its times", async () => {
		await openCut(0);
		await tab.evaluate(() => {
			window.showSaveFilePicker = undefined;
		});
		await page.press("Export", "#head");
		await tab.locator('#export select[aria-label="Format"]').selectOption("premiere");
		await page.wait(400);
		const download = tab.waitForEvent("download", { timeout: 30000 });
		await tab.locator("#export .go").click();
		const file = await download;
		const xml = fs.readFileSync(await file.path(), "utf8");
		if (!xml.includes("<name>Wide</name>") || !xml.includes("<name>Take</name>") || !xml.includes("<name>Song</name>"))
			throw Error("clip names missing from export");
		if (!/<in>\d+<\/in>/.test(xml) || !/<out>\d+<\/out>/.test(xml)) throw Error("no in/out times in export");
		await page.key("Escape");
		return file.suggestedFilename();
	});

	const quickTool = async (key) => {
		const fold = tab.locator('#settings [data-key="moments"]');
		if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
		await page.look(`upright-${key}`);
		await tab.locator(`#settings [data-key="moments tool:${key}"]`).click({ timeout: 5000 });
	};

	await check("Tighten pauses shortens a spoken clip", async () => {
		const lenBefore = await voiceEnd();
		await pick("Take");
		await page.wait(400);
		equal((await page.report()).selected, 1, "Take is selected");
		await quickTool("tighten");
		await tab.locator("#pauses .go:not(:disabled)").click({ timeout: 20000 });
		let lenAfter = lenBefore;
		for (let i = 0; i < 100 && lenAfter > lenBefore - 0.5; i++) {
			await page.wait(100);
			lenAfter = await voiceEnd();
		}
		const note = await tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
		if (!(lenAfter < lenBefore - 0.5))
			throw Error(`the voice stayed ${lenBefore.toFixed(2)} s (${note})`);
		return `${lenBefore.toFixed(1)}→${lenAfter.toFixed(1)} s`;
	});

	await check("Show beats draws beat lines on the music clip", async () => {
		await pick("Song");
		await page.wait(400);
		await quickTool("beats");
		for (let i = 0; i < 30; i++) {
			const has = await tab.evaluate(() => /"sound\.beats"/.test(editor.projectText()));
			if (has) break;
			await page.wait(500);
		}
		const beatTimes = await tab.evaluate(() => {
			const song = JSON.parse(editor.projectText()).scenes.flatMap((s) => [...s.tracks.overlay, s.tracks.main, ...s.tracks.audio]).flatMap((t) => t.elements).find((c) => c.name === "Song");
			const raw = song?.params?.["sound.beats"];
			if (!raw) return [];
			const beats = typeof raw === "string" ? JSON.parse(raw) : raw;
			return beats.at ?? [];
		});
		if (beatTimes.length < 8) {
			const note = await tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
			throw Error(`only ${beatTimes.length} beats (${note})`);
		}
		await page.key("Escape");
		const { x, y, width, height } = await page.clip("Song");
		const at = await page.look("upright-beats");
		const isDotAt = async (px, py) => {
			const seen = await at(px, py);
			return BEATS.some((ink) => seen.every((c, k) => Math.abs(c - ink[k]) < 28));
		};
		let dots = 0;
		let was = false;
		for (let i = 0; i < width - 4; i++) {
			let isDot = false;
			for (let up = 4; up < 10 && !isDot; up++) isDot = await isDotAt(x + i, y + height - up);
			if (isDot && !was) dots++;
			was = isDot;
		}
		if (dots < 6) throw Error(`${dots} dots for ${beatTimes.length} beats`);
		return `${dots} dots`;
	});

	await page.noErrors();
	await page.close();
}
