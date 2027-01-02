// A Lottie animation: dropped on the timeline, at each moment, over a video, with sharp edges when it is large, twice at
// once, in an exported file, and nothing of what draws it asked for by a film without one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { DOT_LOTTIE, LOTTIE } from "../lib/lottie.mjs";
import { FILM, SIDE } from "../lib/page.mjs";
import { clip, project, scene, track, video } from "../lib/project.mjs";

export const seconds = 120;

const EMPTY = project("Drop", [scene("s", "Main scene", [], track("m", "Video", "video", []), [], { isMain: true })]);
// Somebody chose its frame: else the first picture gives it its own, and this one is square.
EMPTY.settings.canvasSizeChosen = true;
const S = 120_000;
/** The film is red, green and blue for 2 s each: this is its green. */
const green = clip("v", "Colors", video("v1"), 0, 2000, { trimStart: 2 * S, trimEnd: 2 * S, sourceDuration: 6 * S });
const square = (id, at, params) => clip(id, id, { type: "image", mediaId: "sq" }, at, 2000 - at, { trimStart: 0, trimEnd: 0, params });
const OVER = project("Over", [
	scene("s", "Main scene", [track("o2", "Small", "video", [square("small", 500, { "transform.positionX": 700, "transform.scaleX": 0.2, "transform.scaleY": 0.2 })]), track("o", "Over", "video", [square("large", 0, {})])], track("m", "Video", "video", [green]), [], { isMain: true }),
]);

/** Where the red of one row of a picture begins and ends, in shares of its width, and how many of its pixels are between two colours. */
const redIn = ({ data, width, y, from = 0, to = 1 }) => {
	const share = (x) => {
		const at = (y * width + x) * 4;
		return (data[at] / 255) * (1 - data[at + 1] / 255);
	};
	let [first, last, soft] = [-1, -1, 0];
	for (let x = Math.round(from * width); x < Math.round(to * width); x++) {
		if (share(x) > 0.5) {
			if (first < 0) first = x;
			last = x + 1;
		}
		if (share(x) > 0.12 && share(x) < 0.88) soft++;
	}
	return { from: first / width, to: last / width, soft };
};

async function rowOf(tab, how, part = {}) {
	const { row, width } = await tab.evaluate(async (how) => {
		const bitmap = await editor.still(how);
		const ink = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
		ink.drawImage(bitmap, 0, 0);
		return { row: [...ink.getImageData(0, bitmap.height >> 1, bitmap.width, 1).data], width: bitmap.width };
	}, how);
	return redIn({ data: row, width, y: 0, ...part });
}

function isAt(red, middle, what) {
	const at = (red.from + red.to) / 2;
	if (red.from < 0 || Math.abs(at - middle) > 0.012) throw Error(`${what}: the square is at ${at.toFixed(3)} of the width, not at ${middle}`);
}

async function dropBytes(page, name, type, bytes) {
	await page.tab.evaluate(
		([x, y, name, type, bytes]) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(new File([Uint8Array.from(bytes)], name, { type }));
			for (const kind of ["dragover", "drop"])
				document.getElementById("surface").dispatchEvent(new DragEvent(kind, { clientX: x, clientY: y, bubbles: true, cancelable: true, dataTransfer }));
		},
		[SIDE + 80, FILM, name, type, [...bytes]],
	);
}

const asked = (tab) => tab.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => name).filter((name) => /dotlottie/i.test(name)));
/** The animation is as high as the film and in its middle; its square goes from 0.1 to 0.9 of it. */
const place = (share) => 0.5 + ((0.1 + 0.8 * share - 0.5) * 9) / 16;

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const alone = await first.another({ film: true, project: EMPTY });
	const note = () => alone.tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	await check("a .json that is no animation is refused, and nothing that draws one is asked for", async () => {
		await dropBytes(alone, "notes.json", "application/json", Buffer.from('{"hello":"world"}'));
		await alone.until(() => /not a project file/.test(document.querySelector("#note")?.textContent), "a word about it", 10000);
		equal((await alone.report()).clips, 0, "clips");
		equal((await asked(alone.tab)).join(), "", "what was asked for");
		return note();
	});
	await check("one saved as .json is dropped on the timeline and plays, again and again", async () => {
		await dropBytes(alone, "move.json", "application/json", Buffer.from(LOTTIE));
		for (let i = 0; i < 100 && (await alone.report()).clips !== 1; i++) await alone.wait(100);
		equal((await alone.report()).clips, 1, `clips. The page says "${await note()}"`);
		for (const [at, share] of [[0, 0], [0.5, 0.5], [0.9, 0.9], [1.5, 0.5]]) {
			await alone.stillAt(at, `drop-${at}`);
			isAt(await rowOf(alone.tab, { width: 640, height: 360 }), place(share), `at ${at} s`);
		}
	});
	await alone.close();

	const id = `lottie-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(OVER));
	steps.fill(id, [
		{ id: "sq", name: "move.lottie", kind: "image", width: 200, height: 200, bytes: DOT_LOTTIE },
		{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	// A browser remembers 250 files of a page, and the editor has nearly as many.
	await tab.evaluate(() => performance.setResourceTimingBufferSize(2000));
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await check("over a video it leaves the video to be seen around it", async () => {
		const pixel = await page.stillAt(0.25, "over");
		const [r, g] = await pixel(0.5, 0.1);
		if (!(g > 90 && r < 60)) throw Error(`${r}, ${g}: that is not the green of the video`);
		isAt(await rowOf(tab, { width: 640, height: 360 }), place(0.25), "at 0.25 s");
	});
	await check("its edges are sharp in a large picture, which a picture of 200 made larger is not", async () => {
		const red = await rowOf(tab, { width: 1920, height: 1080 });
		isAt(red, place(0.25), "in the large picture");
		if (red.soft > 4) throw Error(`${red.soft} pixels between two colours`);
		return `${red.soft} soft pixels`;
	});
	await check("two clips of one file are each at their own moment and size", async () => {
		await page.stillAt(0.75, "two");
		const how = { width: 1920, height: 1080 };
		isAt(await rowOf(tab, how, { to: 0.78 }), place(0.75), "the large one");
		isAt(await rowOf(tab, how, { from: 0.8 }), 0.5 + 700 / 1920 + (0.3 - 0.5) * 0.2 * (9 / 16), "the small one");
	});
	await check("only this server is asked for what draws it", async () => {
		const all = await asked(tab);
		if (!all.length) throw Error("nothing was asked for: what drew it?");
		const others = await tab.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => new URL(name)).filter(({ host, protocol }) => /^http/.test(protocol) && host !== location.host).map(String));
		equal(others.join(), "", "what other servers were asked for");
	});
	await check("in the exported film it is where the preview has it", async () => {
		// The window to choose a file is the browser's: without it the film is downloaded.
		await tab.evaluate(() => void (window.showSaveFilePicker = undefined));
		await page.press("Export", "#head");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent) && !document.querySelector("#export .go").disabled, "the plan", 30000);
		const download = tab.waitForEvent("download", { timeout: 90000 });
		await tab.locator("#export .go").click();
		const file = await (await download).path();
		const [width, height] = [640, 360];
		for (const [at, share] of [[0.25, 0.25], [0.4, 0.4], [1.25, 0.25]]) {
			const data = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", file, "-ss", String(at), "-frames:v", "1", "-vf", `scale=${width}:${height}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 1 << 24 });
			isAt(redIn({ data, width, y: height >> 1, to: 0.78 }), place(share), `in the file at ${at} s`);
		}
	});
	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
