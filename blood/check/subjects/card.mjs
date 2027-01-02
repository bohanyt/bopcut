// An export with the encoder of a graphics card (web/encode, server/encode), from the window a person uses, on a phone in
// Indonesian and for an agent, with a stand-in for the card (check/encode/card.mjs). It needs WebGPU and the video in FILM:
// see blood.yml. What the film itself is like is checked by check/encode/run.mjs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { standIn } from "../encode/card.mjs";
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { wav } from "../lib/sounds.mjs";

export const seconds = 240;

const S = 120_000;
const whole = { trimStart: 0, trimEnd: 0, params: {} };
/** An upright short: a video and a tone. */
const SHORT = project("Short", [
	scene(
		"s",
		"Main scene",
		[track("t1", "Words", "text", [{ id: "x1", name: "Words", type: "text", startTime: 0, duration: 6 * S, ...whole, params: { content: "WORDS", fontSize: 30, color: "#ffffff" } }])],
		track("t2", "Video", "video", [{ id: "c1", name: "Colors", type: "video", mediaId: "v1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole }]),
		[track("t3", "Tone", "audio", [{ id: "c2", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole }])],
		{ isMain: true },
	),
]);
const PICTURES = 6 * 24;

export default async function (first, check, { steps }) {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "card-"));
	/** What the stand-in was called with for a film, one line for each. */
	const films = () => (fs.existsSync(`${folder}/says`) ? fs.readFileSync(`${folder}/says`, "utf8").split("\n").filter((line) => line.includes("pipe:0")) : []);
	const card = (env = {}) => steps.cardBy(standIn(folder, { ...env, CARD_SAYS: `${folder}/says` }));
	const open = async (id, how) => {
		await steps.make(id, JSON.stringify({ ...SHORT, metadata: { ...SHORT.metadata, id, name: "Short" } }));
		steps.fill(id, [
			{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
			{ id: "a1", name: "tone.wav", kind: "audio", duration: 6, bytes: wav(6, (at) => 0.3 * Math.sin(at * 2 * Math.PI * 220)) },
		]);
		const page = await first.another({ film: true, project: null, ...how });
		const said = [];
		page.tab.on("console", (line) => said.push(line.text()));
		equal(await page.tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
		// The window to choose a file is the browser's: without it the video is downloaded.
		await page.tab.evaluate(() => void (window.showSaveFilePicker = undefined));
		return { page, said };
	};
	const press = (page, key) => page.tab.locator(key)[page.tab.touchscreen && page.hand ? "tap" : "click"]();
	/** Exports with the window of the page, as small as it goes. Answers the lines it showed and the file. */
	const exported = async ({ page, said }, { about, size, stop = false }) => {
		const { tab } = page;
		if (!(await tab.locator("#export").evaluate((dialog) => dialog.open))) await press(page, '#head [data-key="export"]');
		if (await tab.locator("#export .ready").isVisible()) await tab.locator("#export .ready button").nth(2).click();
		await page.until((about) => document.querySelector("#export footer .line")?.textContent.startsWith(about), "the plan", 40000, about);
		await tab.locator(`#export select[aria-label="${size}"]`).selectOption("540");
		await tab.locator('#export select[aria-label="FPS"]').selectOption("24");
		await page.until((about) => document.querySelector("#export footer .line")?.textContent.startsWith(about) && !document.querySelector("#export .go").disabled, "the plan", 20000, about);
		await tab.evaluate(() => {
			window.lines = [];
			const line = document.querySelector("#export footer .line");
			new MutationObserver(() => window.lines.push(line.textContent)).observe(line, { childList: true, characterData: true, subtree: true });
		});
		const download = stop ? null : tab.waitForEvent("download", { timeout: 120000 });
		download?.catch(() => {});
		await press(page, "#export .go");
		if (stop) {
			await page.until(() => /GPU/.test(document.querySelector("#export footer .line").textContent) && document.querySelector("#export progress").value > 0.1, "the first pictures", 60000);
			await page.look(`card-${stop}`);
			await press(page, "#export .go");
			await page.until(() => /^(Stopped|Dihentikan)$/.test(document.querySelector("#export footer .line").textContent), "the end of it", 20000);
			return page.key("Escape");
		}
		const file = await download.catch(async () => {
			throw Error(`no file. The window says "${await tab.textContent("#export footer .line")}"`);
		});
		await page.until(() => document.querySelector("#export .ready h3")?.getClientRects().length && !/Looking through|Sedang dicek/.test(document.querySelector("#export footer .line").textContent), "the look through it", 60000);
		equal(await tab.locator("#export .looks").textContent(), "", "what is odd in the file");
		const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", await file.path()]));
		const picture = streams.find((one) => one.codec_type === "video");
		equal(`${picture.codec_name} ${picture.width} x ${picture.height}, ${picture.nb_frames}`, `h264 960 x 540, ${PICTURES}`, "the picture");
		equal(streams.some((one) => one.codec_type === "audio"), true, "a sound in it");
		return { ...seenIn(await file.path()), lines: await tab.evaluate(() => window.lines), by: /encoded by ([\w ]+)/.exec(said.findLast((line) => line.startsWith("Export:")))?.[1] };
	};
	/** The sound of a file, and the colours of its corner in each second. */
	const seenIn = (file) => {
		const read = (...words) => execFileSync("ffmpeg", ["-v", "error", "-i", file, ...words, "-"], { maxBuffer: 1 << 26 });
		return {
			sound: read("-vn", "-ac", "2", "-ar", "48000", "-f", "s16le"),
			colours: [...read("-an", "-vf", "fps=1,crop=64:64:0:0,scale=1:1:flags=area:in_color_matrix=bt709,format=rgb24", "-f", "rawvideo")],
		};
	};
	/** That a film has the pictures and the sound of another one. */
	const isLike = (one, other, what) => {
		equal(one.sound.equals(other.sound), true, `the sound is that of ${what} (${one.sound.length} and ${other.sound.length} bytes)`);
		equal(one.colours.length, other.colours.length, `as many seconds as ${what}`);
		equal(one.colours.every((value, i) => Math.abs(value - other.colours[i]) <= 3), true, `the colours of ${what} (${one.colours} and ${other.colours})`);
	};
	const isGpu = (line) => /^\d+% · GPU$/.test(line);

	try {
		let runs = card();
		const one = await open("short");
		const english = { about: "About", size: "Size" };
		let byCard = null;
		let begunAgain = null;
		await check("an export is encoded by the card by itself, and the line says so", async () => {
			const { lines, by } = (byCard = await exported(one, english));
			equal(by, "h264_nvenc", "who encoded");
			equal(lines.some(isGpu), true, `a line with GPU (${lines.slice(0, 6).join(" | ")})`);
			equal(films().length, 1, "the films the card got");
			equal(runs(), 0, "what still runs");
		});
		await check("stopped it ends at once, and nothing goes on", async () => {
			await exported(one, { ...english, stop: "exporting" });
			for (let i = 0; i < 40 && runs(); i++) await one.page.wait(50);
			equal(runs(), 0, "what still runs");
		});
		await check("when the card fails in the middle the person has the whole film, and no line of a fault", async () => {
			runs = card({ CARD_FAILS: "middle", CARD_AFTER: "40" });
			const { lines, by } = (begunAgain = await exported(one, english));
			equal(by, "the browser", "who encoded");
			equal(lines.some(isGpu) && !isGpu(lines.findLast((line) => /%/.test(line))), true, "GPU at first, and no more at the end");
			// The size it may have is written once more until the press.
			equal(lines.slice(Math.max(0, lines.indexOf("Getting ready"))).every((line) => /^(Getting ready|\d+%( · GPU)?|Done: .*)$/.test(line)), true, `the lines (${[...new Set(lines)].filter((line) => !/%/.test(line)).join(" | ")})`);
			equal(runs(), 0, "what still runs");
		});
		await check("with no card it is as before, without a word, and the others have the same pictures and sound", async () => {
			card({ CARD_FAILS: "none" });
			const plain = await exported(one, english);
			equal(plain.by, "the browser", "who encoded");
			equal(plain.lines.some((line) => /GPU/.test(line)), false, "a word of it");
			isLike(byCard, plain, "the browser's");
			isLike(begunAgain, plain, "the one that did not begin again");
		});
		await one.page.noErrors();
		await one.page.close();
		await check("on a phone, in Indonesian, with a finger", async () => {
			runs = card();
			const phone = await open("pendek", { hand: [390, 844], lang: "id", sharpness: 2 });
			await exported(phone, { about: "Sekitar", size: "Ukuran", stop: "phone-indonesian" });
			const { by } = await exported(phone, { about: "Sekitar", size: "Ukuran" });
			equal(by, "h264_nvenc", "who encoded");
			await phone.page.noErrors();
			await phone.page.close();
		});
		await check("what an agent exports without a page goes the same way", async () => {
			const before = films().length;
			let answer = null;
			while (!answer) {
				answer = await steps.edit("short", [{ do: "export.video", from: 1, to: 3 }]).catch((error) => {
					if (!/still being made/.test(error.message)) throw error;
				});
			}
			const { got, text } = answer.results[0];
			equal(got.problems, 0, `problems found in it (${text})`);
			equal(films().length, before + 1, "the films the card got");
			const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-count_frames", "-show_entries", "stream=codec_type,nb_read_frames", got.file]));
			equal(streams.find((one) => one.codec_type === "video").nb_read_frames, "60", "pictures in the file");
			equal(runs(), 0, "what still runs");
		});
	} finally {
		fs.rmSync(folder, { recursive: true, force: true });
	}
}
