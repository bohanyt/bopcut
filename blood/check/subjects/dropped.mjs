// Files dropped on the timeline that are no plain video: a GIF, a photo of a phone, subtitles, and several at once. And a
// clip played backwards from its menu, and one held steady.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { FILM, MENUS, SIDE } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone as sine, wav } from "../lib/sounds.mjs";
import { madeHeic } from "../../server/tests/made-heic.mjs";

export const seconds = 130;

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

const STILL = path.join(tmp, "still.png");
ffmpeg(["-f", "lavfi", "-i", "color=c=orange:size=320x180", "-frames:v", "1", STILL]);

const HEIC = path.join(tmp, "phone.heic");
fs.writeFileSync(HEIC, madeHeic());

const dropBytes = (page, x, y, name, type, bytes) => dropAll(page, x, y, [[name, type, bytes]]);

/** Lets several files go together. Each is `[name, type, bytes]`. */
async function dropAll(page, x, y, files) {
	await page.tab.evaluate(
		([x, y, files]) => {
			const dataTransfer = new DataTransfer();
			for (const [name, type, bytes] of files) dataTransfer.items.add(new File([Uint8Array.from(bytes)], name, { type }));
			const surface = document.getElementById("surface");
			const where = { clientX: x, clientY: y, bubbles: true, cancelable: true };
			for (const kind of ["dragover", "drop"])
				surface.dispatchEvent(new DragEvent(kind, { ...where, dataTransfer }));
		},
		[x, y, files.map(([name, type, bytes]) => [name, type, [...bytes]])],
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

	await check("an animated GIF on the timeline shows the picture of each moment, and the same one when it comes back", async () => {
		// Drawn as a person sees it: in the plain preview the browser plays a GIF by its own clock, and not by the film's.
		const page = await first.another({ project: EMPTY, film: true });
		try {
			await dropBytes(page, SIDE + 80, FILM, "anim.gif", "image/gif", fs.readFileSync(GIF));
			await page.until(() => editor.report().clips === 1, "the clip", 15000);
			// Points all over the picture: one that is looked for by its colour may be a stripe that stands still.
			const pointsAt = async (t) => {
				const pixel = await page.stillAt(t, `gif-${t}`);
				const points = [];
				for (let x = 16; x < 320; x += 16) for (let y = 54; y < 171; y += 9) points.push(await pixel(x, y));
				return points;
			};
			const differ = (one, other) => one.filter((rgb, k) => rgb.some((c, n) => Math.abs(c - other[k][n]) > 60)).length;
			const seen = [];
			for (const t of [0.05, 0.2, 0.35, 0.5, 0.65]) seen.push(await pointsAt(t));
			const moved = seen.slice(1).map((points, i) => differ(points, seen[i]));
			if (moved.some((count) => count <= 5)) throw Error(`the moving picture does not change (${moved.join(", ")} points)`);
			equal(differ(await pointsAt(0.2), seen[1]), 0, "points that differ when it is at the same moment again");
			return `${moved.join(", ")} points`;
		} finally {
			await page.close();
		}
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

	await check("files dropped together begin where they were let go, and one that is broken is named with its reason", async () => {
		await page0.setStyle("plain", "id");
		if (steps) {
			const id = `together-${Date.now().toString(36)}`;
			await steps.make(id, JSON.stringify(EMPTY));
			await tab.evaluate((id) => editor.openShared(id), id);
			await page0.settle();
		} else await page0.openProject(EMPTY);
		const shake = fs.readFileSync(SHAKE);
		const clips = () =>
			tab.evaluate(() => {
				const { overlay, main, audio } = JSON.parse(editor.projectText()).scenes[0].tracks;
				const all = [...overlay, main, ...audio].flatMap(({ elements }) => elements);
				return Object.fromEntries(all.map((one) => [one.name, { from: one.startTime / 120000, to: (one.startTime + one.duration) / 120000 }]));
			});
		const count = async () => (await page0.report()).clips;

		await page0.key("Control+v");
		await settles(async () => (await note()) === "Belum ada yang bisa ditempel.", "why nothing is pasted");

		await dropBytes(page0, SIDE + 80, FILM, "shake.mp4", "video/mp4", shake);
		await settles(async () => (await count()) === 1, "the first video");
		await page0.settle();
		await page0.readZoom();
		const x = SIDE + 850;
		const at = 850 / (page0.x(1000) - page0.x(0));
		await dropAll(page0, x, FILM, [
			["second.mp4", "video/mp4", shake],
			["half.mp4", "video/mp4", shake.subarray(0, Math.floor(shake.length / 2))],
			["tone.wav", "audio/wav", wav(1, sine(0.3, 440), 11050)],
			["still.png", "image/png", fs.readFileSync(STILL)],
		]);
		await settles(async () => (await count()) === 4, "the three that open");
		await settles(async () => /^3 dari 4 file ditambahkan\. 1 tidak bisa dibuka\. half\.mp4: rekamannya terputus/.test(await note()), "which one did not open, and why");
		const said = await note();
		await page0.settle();
		await page0.look("together");
		const { "second.mp4": second, "still.png": still, "tone.wav": tone, "shake.mp4": first } = await clips();
		if (Math.abs(tone.from - at) > 0.25) throw Error(`the sound begins at ${tone.from}, not where it was let go, at ${at}`);
		if (second.from < first.to - 0.001) throw Error(`the video begins at ${second.from}, over the one before`);
		equal(still.from, second.to, "the picture begins where the video before it ends");
		await page0.key("Control+z");
		await settles(async () => (await count()) === 1, "one undo for all of them");

		await dropBytes(page0, x, FILM, "note.txt", "text/plain", Buffer.from("words"));
		await settles(async () => /note\.txt/.test(await note()) && /jenis file ini tidak didukung/.test(await note()), "why a text is not taken");
		return said;
	});

	if (steps)
		await check("the same file dropped again is the one in Media, and the page says so", async () => {
			const before = (await page0.report()).clips;
			await dropBytes(page0, SIDE + 850, FILM, "shake.mp4", "video/mp4", fs.readFileSync(SHAKE));
			await settles(async () => (await page0.report()).clips === before + 1, "the clip");
			await settles(async () => (await note()) === "Sudah ada di Media, jadi yang itu dipakai: shake.mp4", "that it is there already");
			await page0.press("Media", "#tabs");
			await tab.locator("#bin .tile", { hasText: "shake" }).first().waitFor();
			equal(await tab.locator("#bin .tile", { hasText: "shake" }).count(), 1, "tiles of it");
			await page0.look("same");
		});

	await page0.setStyle("plain", "en");
	await page0.close();
}
