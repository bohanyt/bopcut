// A voice and a cover become a reel: the wave of the sound on the picture. It is added from the tab of shapes with the
// sound selected, moves in the preview, is flat where nobody speaks, and is the same in the exported film. It needs a
// graphics card, or Chrome's software one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { decode, encode } from "../gpu/png.mjs";
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, sound, track } from "../lib/project.mjs";
import { talk, wav } from "../lib/sounds.mjs";

export const seconds = 200;

const LONG = 8;
const [WIDE, HIGH] = [540, 960];
/** Somebody speaks for 3 seconds, says nothing for 2, and goes on. */
const said = talk(0, 11);
const voice = (t) => (t > 3 && t < 5 ? 0 : Math.max(-0.95, Math.min(0.95, 1.5 * said(t) * (0.55 + 0.45 * Math.sin(t * 9)))));

/** A cover in dark colours, so that the wave is what is bright. */
function cover() {
	const data = new Uint8ClampedArray(WIDE * HIGH * 4);
	for (let y = 0; y < HIGH; y++)
		for (let x = 0; x < WIDE; x++) {
			const round = Math.hypot(x - WIDE / 2, y - HIGH * 0.36) < 150;
			data.set(round ? [236, 122, 92, 255] : [32 + (y / HIGH) * 50, 24, 70 + (x / WIDE) * 40, 255], (y * WIDE + x) * 4);
		}
	return encode({ width: WIDE, height: HIGH, data });
}

const whole = { trimStart: 0, trimEnd: 0 };
const REEL = project("Reel", [
	scene("s", "Main scene", [], track("m", "Video", "video", [clip("cover", "Cover", { type: "image", mediaId: "p1" }, 0, LONG * 1000, whole)]), [track("a", "Voice", "audio", [clip("voice", "Voice", sound("a1"), 0, LONG * 1000, { ...whole, sourceDuration: LONG * 120000 })])], { isMain: true }),
]);
/** Small, so that the export ends in time on a slow machine without a graphics card. */
REEL.settings.canvasSize = { width: WIDE, height: HIGH };

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `waved-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(REEL));
	steps.fill(id, [
		{ id: "p1", name: "cover.png", kind: "image", width: WIDE, height: HIGH, bytes: cover() },
		{ id: "a1", name: "voice.wav", kind: "audio", duration: LONG, audio: 1, bytes: wav(LONG, voice) },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const waves = async () => (await read()).scenes[0].tracks.overlay.flatMap((row) => row.elements).filter((one) => one.definitionId === "wave");
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const settles = async (passes, what, tries = 150) => {
		for (let i = 0; i < tries; i++) {
			if (await passes()) return;
			await page.wait(100);
		}
		await page.look("stuck");
		throw Error(`${what}. The page says "${await note()}"`);
	};
	const pick = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		await page.click(x + width / 2, y + height / 2);
	};
	/** How high the bright part of the picture is, in pixels of one 540 wide. */
	const heightAt = async (at, name) => {
		await page.go(at);
		await page.until((at) => {
			const { seconds, left } = editor.picture() ?? {};
			return left && left.sources + left.spaces === 0 && Math.abs(seconds - at) < 0.05;
		}, `the picture at ${at} s`, 15000, at);
		await page.still(name, { width: WIDE, height: HIGH });
		return brightIn(decode(fs.readFileSync(`${page.picture}-${name}.png`)).data);
	};
	const brightIn = (data) => {
		let [top, bottom] = [HIGH, 0];
		for (let y = HIGH * 0.6; y < HIGH * 0.9; y += 2)
			for (let x = 200; x < 340; x += 2) {
				const i = (y * WIDE + x) * 4;
				if (Math.min(data[i], data[i + 1], data[i + 2]) > 200) [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
			}
		return Math.max(0, bottom - top + 2);
	};
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await page.readZoom();
	await page.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
	await tab.evaluate(() => { window.showSaveFilePicker = undefined; });

	await check("with the sound selected, a press on a tile puts its wave on the picture", async () => {
		await pick("Voice");
		await page.press("Shapes", "#tabs");
		const tile = tab.locator('#bin .tile[data-key="wave:bars"]');
		await tile.scrollIntoViewIfNeeded();
		await page.wait(500);
		await page.look("tiles");
		await tile.click();
		await settles(async () => (await waves()).length === 1, "no wave");
		const [one] = await waves();
		equal([one.captionOf, one.startTime, one.duration].join(), ["voice", 0, LONG * 120000].join(), "what it goes with");
		equal(Object.keys((await read()).packageData ?? {}).filter((key) => key.startsWith("shapes.wave.")).join(), "shapes.wave.a1", "what is kept");
	});

	await check("it is high while somebody speaks, another at each moment, and flat in a pause", async () => {
		const high = [];
		for (const at of [0.6, 1, 1.4, 1.8, 2.2]) high.push(await heightAt(at, `bars-${at}`));
		const flat = await heightAt(4.6, "bars-silent");
		if (!(Math.max(...high) > 50 && new Set(high).size > 2)) throw Error(`the wave is ${high.join(", ")} high`);
		if (!(flat > 2 && flat < 16)) throw Error(`in the pause it is ${flat} high`);
		return `${high.join(", ")} high, ${flat} in the pause`;
	});

	await check("its look and its color are changed in the panel, and it is there in Indonesian too", async () => {
		await page.go(1);
		await pick("Sound wave");
		const look = tab.locator('#settings [data-key="style"] select');
		await look.waitFor({ timeout: 8000 });
		for (const style of ["line", "dots"]) {
			await look.selectOption(style);
			await settles(async () => (await waves())[0].params.style === style, `not ${style}`);
			if (!((await heightAt(1.4, style)) > 30)) throw Error(`${style}: nothing moves`);
			await heightAt(4.6, `${style}-silent`);
		}
		await page.go(1.4);
		await page.look("panel");
		await page.setStyle("capcut", "id");
		await page.settle();
		await page.look("panel-indonesian");
		await page.setStyle("bopcut", "en");
		await page.settle();
		await page.key("Control+z");
		await page.key("Control+z");
		equal((await waves())[0].params.style, "bars", "the look after two undos");
	});

	await check("the exported film has it as the preview does", async () => {
		await page.press("Export", "#head");
		const line = () => tab.textContent("#export footer .line");
		await settles(async () => /^About/.test(await line()) && (await tab.locator("#export .go").isEnabled()), "no plan", 300);
		const download = tab.waitForEvent("download", { timeout: 120000 });
		await tab.locator("#export .go").click();
		const file = await (await download.catch(async () => {
			throw Error(`no file. The window says "${await line()}"`);
		})).path();
		const at = (second) => {
			const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(second), "-i", file, "-frames:v", "1", "-vf", `scale=${WIDE}:${HIGH}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 1 << 26 });
			fs.writeFileSync(`${page.picture}-exported-${second}.png`, encode({ width: WIDE, height: HIGH, data: raw }));
			return brightIn(raw);
		};
		const [loud, silent] = [at(1.4), at(4.6)];
		await page.key("Escape");
		const shown = await heightAt(1.4, "again");
		if (Math.abs(loud - shown) > 12) throw Error(`${loud} high in the file, ${shown} in the preview`);
		if (!(silent < 16)) throw Error(`in the pause it is ${silent} high in the file`);
		return `${loud} high in the file, ${shown} in the preview`;
	});

	await check("a copy of the sound has a wave of its own, and one undo takes both away", async () => {
		await pick("Voice");
		await page.key("Control+c");
		await page.go(LONG);
		await page.key("Control+v");
		await settles(async () => (await waves()).length === 2, "no wave with the copy");
		const copy = (await waves()).find((one) => one.captionOf !== "voice");
		const { tracks } = (await read()).scenes[0];
		const sound = tracks.audio.flatMap((row) => row.elements).find((one) => one.id === copy?.captionOf);
		equal([sound?.startTime, copy?.startTime, copy?.duration].join(), [LONG * 120000, LONG * 120000, LONG * 120000].join(), "the copy and its wave");
		await page.key("Control+z");
		await settles(async () => (await waves()).length === 1, "the copy stays after undo");
	});

	await check("a second page that has the project open shows the wave too", async () => {
		const other = await first.another({ film: true, project: null });
		equal(await other.tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await other.settle();
		const shown = JSON.parse(await other.tab.evaluate(() => editor.projectText()));
		equal(shown.scenes[0].tracks.overlay.flatMap((row) => row.elements).filter((one) => one.definitionId === "wave").length, 1, "waves");
		equal(Object.keys(shown.packageData ?? {}).includes("shapes.wave.a1"), true, "its levels");
		await other.tab.close();
	});

	await check("without its sound the wave goes too, and one undo brings both back", async () => {
		await pick("Voice");
		await page.key("Delete");
		await settles(async () => (await waves()).length === 0, "a wave without a sound");
		await page.key("Control+z");
		await settles(async () => (await waves()).length === 1, "no wave after undo");
	});
}
