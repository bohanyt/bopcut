// Files dropped on the timeline that are no plain video: a GIF, a photo of a phone, subtitles. And a clip played
// backwards from its menu, and one held steady.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { FILM, MENUS, SIDE } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { madeHeic } from "../../server/tests/made-heic.mjs";

export const seconds = 90;

const EMPTY = project("Drop", [
	scene("s", "Main scene", [], track("m", "Video", "video", []), [], { isMain: true }),
]);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dropped-"));

function ffmpeg(args) {
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "pipe" });
}

const GIF = path.join(tmp, "anim.gif");
ffmpeg([
	"-f",
	"lavfi",
	"-i",
	"testsrc2=size=320x180:rate=8:duration=1",
	"-frames:v",
	"8",
	GIF,
]);

const SHAKE = path.join(tmp, "shake.mp4");
ffmpeg([
	"-f",
	"lavfi",
	"-i",
	"testsrc2=size=320x180:rate=12:duration=2",
	"-vf",
	"crop=260:140:x='30*sin(n*PI/2)':y='25*cos(n*PI/2)'",
	"-c:v",
	"libx264",
	"-pix_fmt",
	"yuv420p",
	SHAKE,
]);

const HEIC = path.join(tmp, "phone.heic");
fs.writeFileSync(HEIC, madeHeic());

async function dropBytes(page, x, y, name, type, bytes) {
	await page.tab.evaluate(
		([x, y, name, type, bytes]) => {
			const file = new File([Uint8Array.from(bytes)], name, { type });
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(file);
			const surface = document.getElementById("surface");
			const where = { clientX: x, clientY: y, bubbles: true, cancelable: true };
			for (const kind of ["dragover", "drop"])
				surface.dispatchEvent(new DragEvent(kind, { ...where, dataTransfer }));
		},
		[x, y, name, type, [...bytes]],
	);
}

async function share(tab, [x, y]) {
	const box = await tab.locator("#preview").boundingBox();
	return [box.x + x * box.width, box.y + y * box.height];
}

async function markerX(page, pixel) {
	let best = { x: 0, score: 0 };
	for (let x = 0.2; x < 0.8; x += 0.02) {
		const at = await share(page.tab, [x, 0.5]);
		const [r, g, b] = await pixel(at[0], at[1]);
		const score = r + g - b;
		if (score > best.score) best = { x, score };
	}
	return best.x;
}

async function colour(page, tab, seconds) {
	await page.go(seconds);
	await page.wait(600);
	await page.settle();
	const pixel = await page.look(`t-${seconds}`);
	const at = await share(tab, [0.5, 0.5]);
	return pixel(at[0], at[1]);
}

async function markerAt(page, tab, seconds) {
	await page.go(seconds);
	await page.wait(400);
	const pixel = await page.look(`m-${seconds}`);
	return markerX(page, pixel);
}

export default async function (first, check, { steps }) {
	const page0 = await first.another({ project: EMPTY });
	const { tab } = page0;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const settles = async (passes, what, tries = 150) => {
		for (let i = 0; i < tries; i++) {
			if (await passes()) return;
			await page0.wait(100);
		}
		throw Error(`${what}. The page says "${await note()}"`);
	};

	await check("an animated GIF on the timeline shows different pictures at different times", async () => {
		await dropBytes(page0, SIDE + 80, FILM, "anim.gif", "image/gif", fs.readFileSync(GIF));
		await settles(async () => (await page0.report()).clips === 1, "the clip");
		await page0.settle();
		let best = 0;
		const marks = [];
		for (const t of [0.05, 0.2, 0.35, 0.5, 0.65]) marks.push(await markerAt(page0, tab, t));
		for (let i = 1; i < marks.length; i++) best = Math.max(best, Math.abs(marks[i] - marks[0]));
		if (best < 0.04) throw Error(`the moving picture does not change (${marks.map((x) => x.toFixed(2)).join(", ")})`);
		return `Δx ${best.toFixed(2)}`;
	});

	await check("a HEIC photo opens as a clip, or the page names what went wrong", async () => {
		if (!steps) {
			await dropBytes(page0, SIDE + 200, FILM, "phone.heic", "image/heic", fs.readFileSync(HEIC));
			await page0.wait(500);
			const said = await note();
			if (said && /can't open|not supported|tidak bisa/i.test(said)) return said.slice(0, 80);
			throw Error(`expected a refusal in the note, got "${said}"`);
		}
		const id = `drop-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(EMPTY));
		await tab.evaluate((id) => editor.openShared(id), id);
		await page0.settle();
		await dropBytes(page0, SIDE + 200, FILM, "phone.heic", "image/heic", fs.readFileSync(HEIC));
		await settles(async () => (await page0.report()).clips === 1, "HEIC clip");
		await settles(async () => /added phone/i.test(await note()), "the note");
		await page0.settle();
		const sample = await colour(page0, tab, 0.5);
		if (sample[0] + sample[1] + sample[2] < 80) throw Error(`preview too dark (${sample})`);
		return "phone.heic";
	});

	await check("Reverse then Reverse again: the first picture is the last of the clip", async () => {
		await page0.openProject(EMPTY);
		await dropBytes(page0, SIDE + 80, FILM, "shake.mp4", "video/mp4", fs.readFileSync(SHAKE));
		await settles(async () => (await page0.report()).clips === 1, "video clip");
		await page0.settle();
		const { x, y, width, height } = await page0.clip("shake.mp4");
		const mid = [x + width / 2, y + height / 2];
		const xStart = await markerAt(page0, tab, 0.15);
		const xEnd = await markerAt(page0, tab, 1.7);
		if (Math.abs(xStart - xEnd) < 0.04) throw Error(`start and end sit alike (${xStart}, ${xEnd})`);
		await page0.openMenu(mid[0], mid[1]);
		await page0.press("Reverse", MENUS);
		await page0.settle();
		equal(
			await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0].params["place.back"] > 0),
			true,
			"backwards",
		);
		const xRev = await markerAt(page0, tab, 0.05);
		if (Math.abs(xRev - xEnd) > 0.06) throw Error(`after reverse marker ${xRev} is not the old end ${xEnd}`);
		await page0.openMenu(mid[0], mid[1]);
		await page0.press("Reverse", MENUS);
		await page0.settle();
		equal(
			await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0].params["place.back"] ?? 0),
			0,
			"forwards again",
		);
		const xBack = await markerAt(page0, tab, 0.05);
		if (Math.abs(xBack - xStart) > 0.14) throw Error(`forward again marker ${xBack} is not the old start ${xStart}`);
		return `marker ${xStart.toFixed(2)} ↔ ${xEnd.toFixed(2)}`;
	});

	await check("subtitles in a file become captions at their times, also from an old program", async () => {
		await page0.openProject(EMPTY);
		const lines = [[1, 2, "Selamat pagi"], [2.5, 4, "Café ini tutup"], [5, 6.2, "Sampai besok"]];
		const at = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace(".", ",");
		const text = lines.map(([from, to, words], i) => `${i + 1}\r\n${at(from)} --> ${at(to)}\r\n${words}\r\n`).join("\r\n");
		const captions = () =>
			tab.evaluate(() =>
				JSON.parse(editor.projectText())
					.scenes[0].tracks.overlay.flatMap(({ elements }) => elements)
					.map((one) => [one.startTime / 120000, (one.startTime + one.duration) / 120000, one.params.content.replaceAll("\n", " ")])
					.sort((a, b) => a[0] - b[0]),
			);
		for (const kind of ["utf8", "latin1"]) {
			await dropBytes(page0, SIDE + 200, FILM, "Lines.SRT", "", Buffer.from(text, kind));
			await settles(async () => (await captions()).length === 3, "three captions");
			equal(JSON.stringify(await captions()), JSON.stringify(lines), `the captions of the file in ${kind}`);
			await page0.key("Control+z");
			await settles(async () => (await captions()).length === 0, "one undo");
		}
		await dropBytes(page0, SIDE + 200, FILM, "empty.srt", "", Buffer.from("nothing here"));
		await settles(async () => /empty\.srt/.test(await note()), "why an empty file is not taken");
		return note();
	});

	// Plain preview in CI (NO_GPU) plays files without place effects (web/preview.js); moves and undo are checked here.
	await check("stabilize measures the shake, stores the way, and undo takes it back", async () => {
		const box = await page0.clip("shake.mp4");
		await page0.click(box.x + box.width / 2, box.y + box.height / 2);
		await page0.wait(200);
		for (const key of ["place", "animation", "looks"]) {
			const tabBtn = tab.locator(`#title button[data-key="${key}"]`);
			if (await tabBtn.count()) {
				await tabBtn.click();
				await page0.wait(200);
				if (await tab.locator('#settings [data-key="steady"]').count()) break;
			}
		}
		const steadySel = tab.locator('#settings [data-key="steady"] select');
		await steadySel.waitFor({ timeout: 8000 });
		await steadySel.selectOption("light");
		await settles(async () => {
			const params = await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0]?.params ?? {});
			return params["steady.like"] === "light" && (params["steady.moves"]?.length ?? 0) > 20;
		}, "measuring and stabilizing", 250);
		await page0.wait(400);
		await page0.look("stabilized");
		const moves = await tab.evaluate(
			() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0]?.params?.["steady.moves"]?.length ?? 0,
		);
		await page0.key("Control+z");
		await page0.wait(300);
		const steadyAfter = await tab.evaluate(
			() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0]?.params?.["steady.like"] ?? "",
		);
		equal(steadyAfter, "", "steady after undo");
		return `${moves} bytes of moves`;
	});

	await page0.close();
}
