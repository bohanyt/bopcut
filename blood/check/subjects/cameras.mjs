// Three recordings of one moment, as real videos with sound: their speed drawn by hand, their sound in the window that
// opens a file, and the three as one clip whose cameras are switched. Like `film` it needs WebGPU, FFmpeg and FILM.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal, sameColor } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { knocks, talk, wav } from "../lib/sounds.mjs";

export const seconds = 240;

const S = 120_000;
const video = (id, name, mediaId) => ({ id, name, type: "video", mediaId, startTime: 0, duration: 6 * S, sourceDuration: 6 * S, trimStart: 0, trimEnd: 0, params: {} });
const TALK = project("Talk", [
	scene(
		"s",
		"Main scene",
		[track("t3", "", "video", [video("c3", "Wide", "v3")]), track("t2", "", "video", [video("c2", "Guest", "v2")])],
		track("t1", "", "video", [video("c1", "Host", "v1")]),
		[],
		{ isMain: true },
	),
]);

/** Six seconds of a camera that was started `late` seconds after the first one. */
function camera(picture, late) {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "camera-"));
	try {
		fs.writeFileSync(`${folder}/talk.wav`, wav(6, talk(late), 48000));
		execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...picture, "-i", `${folder}/talk.wav`, "-map", "0:v", "-map", "1:a", "-t", "6", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "30", "-c:a", "aac", `${folder}/camera.mp4`]);
		return fs.readFileSync(`${folder}/camera.mp4`);
	} finally {
		fs.rmSync(folder, { recursive: true, force: true });
	}
}
const drawn = (what) => ["-f", "lavfi", "-i", `${what}=s=320x180:r=30:d=6`];

export default async function (first, check, { steps }) {
	const id = "cameras";
	await steps.make(id, JSON.stringify(TALK));
	const about = { kind: "video", duration: 6, width: 320, height: 180, audio: 1 };
	steps.fill(id, [
		{ id: "v1", name: "host.mp4", ...about, bytes: camera(["-i", process.env.FILM], 0) },
		{ id: "v2", name: "guest.mp4", ...about, bytes: camera(drawn("testsrc2"), 0.75) },
		{ id: "v3", name: "wide.mp4", ...about, bytes: camera(drawn("smptehdbars"), 0.3) },
		{ id: "a1", name: "knocks.wav", kind: "audio", duration: 6, bytes: wav(6, knocks) },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await page.readZoom();
	const scenes = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes);
	const open = async () => {
		const { tracks } = (await scenes()).find((one) => one.id === "s");
		return [...tracks.overlay, tracks.main].flatMap((row) => row.elements).sort((a, b) => a.startTime - b.startTime);
	};
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const press = async (name, how) => {
		const { x, y, width, height } = await page.clip(name);
		await page.click(x + width / 2, y + height / 2, how);
	};
	const part = (key) => tab.locator(`#settings [data-key="${key}"]`).first();

	const host = async () => (await open()).find((one) => one.id === "c1");
	const graph = tab.locator('#settings [data-key="paceLine"] .graph');
	const inGraph = async (x, y) => {
		await graph.evaluate((element) => element.scrollIntoView({ block: "center" }));
		const box = await graph.boundingBox();
		return [box.x + box.width * x, box.y + box.height * (1 - y)];
	};
	const drag = async (from, to, held) => {
		await tab.mouse.move(...(await inGraph(...from)));
		await tab.mouse.down();
		await tab.mouse.move(...(await inGraph(...to)), { steps: 4 });
		await held?.();
		await tab.mouse.up();
		await page.wait(200);
	};
	/** Where the points of the graph are, as shares of it. */
	const dots = () => graph.evaluate((element) => [...element.querySelectorAll("circle")].map((dot) => [dot.cx.baseVal.value / 200, 1 - dot.cy.baseVal.value / 200]));

	const asLong = async (when) => {
		const { duration } = await host();
		equal(duration, 6 * S, `the length ${when}`);
	};

	await check("the speed is a curve: a point is added, dragged and taken away, and the clip gets shorter", async () => {
		await press("Host");
		await tab.locator('#title button[data-key="place"]').click();
		if (!(await graph.isVisible())) await part("pace").click();
		equal((await dots()).length, 2, "points of an even speed");
		let held = "";
		await drag([0.5, 0.5], [0.5, 0.8], async () => {
			held = await graph.locator(".says").textContent();
			await page.look("speed-held");
		});
		equal(held, "4x", "what the held point says");
		const [, added] = await dots();
		if (Math.abs(added[0] - 0.5) > 0.03 || Math.abs(added[1] - 0.8) > 0.03) throw Error(`the point is at ${added}`);
		const faster = (await host()).duration / S;
		if (!(faster > 2 && faster < 3)) throw Error(`the clip is ${faster} s long. The page says "${await note()}"`);
		await page.look("speed");
		// Out of the graph it goes.
		await drag(added, [0.5, 1.4]);
		equal((await dots()).length, 2, "points after it was dragged out");
		await asLong("after that");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(JSON.stringify((await host()).retime ?? null), "null", "the speed after two times undo");
		return `${faster.toFixed(2)} s long`;
	});

	await check("a ready-made curve is the start of one, in CapCut's style too", async () => {
		await tab.locator('#settings [data-ramp="fast-middle"]').click();
		await page.wait(200);
		const made = (await dots()).length;
		if (!(made > 2)) throw Error(`${made} points, ${JSON.stringify(await dots())} for ${JSON.stringify((await host()).retime)}. The page says "${await note()}"`);
		if (!((await host()).duration < 6 * S)) throw Error("the clip is as long as before");
		try {
			for (const lang of ["en", "id"])
				for (const [width, height] of [[1100, 720], [1920, 1080]]) {
					await page.setStyle("capcut", lang);
					await tab.setViewportSize({ width, height });
					await page.wait(300);
					await tab.locator('#title button[data-key="place"]').click();
					await graph.evaluate((element) => element.scrollIntoView({ block: "center" }));
					await page.look(`speed-${lang}-${width}`);
				}
		} finally {
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.setStyle("plain", "en");
		}
		await tab.locator('#settings [data-ramp="none"]').click();
		await page.wait(200);
		await asLong("without it");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(JSON.stringify((await host()).retime ?? null), "null", "the speed after undo");
		return `${made} points`;
	});

	const tile = (name) => tab.locator(`#bin .tile[aria-label^="${name}"]`);
	const strip = tab.locator("#trimmer .strip");
	/** How many pixels of a row of the strip have the colour of the drawn sound, by shares of its width. */
	const waves = (color, share) =>
		tab.evaluate(
			([[r, g, b], share]) => {
				const canvas = document.querySelector("#trimmer .strip canvas");
				const { data } = canvas.getContext("2d").getImageData(0, Math.round(canvas.height * share), canvas.width, 1);
				let count = 0;
				for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 24) count++;
				return count;
			},
			[color, share],
		);
	const drawnWave = async (color, share, what) => {
		let count = 0;
		for (let i = 0; i < 150 && !count; i++) {
			await page.wait(100);
			count = await waves(color, share);
		}
		if (!count) throw Error(`${what}: no sound in the strip`);
		// All of it is heard by then.
		await page.wait(1500);
		return waves(color, share);
	};

	await check("a file that is opened shows its sound, and that of a video under its pictures", async () => {
		await page.press("Media", "#tabs");
		await tile("knocks.wav").dblclick();
		const [low, high] = [await drawnWave([127, 209, 174], 0.5, "knocks.wav"), await waves([127, 209, 174], 0.2)];
		// A line all along the middle, and knocks that stand out of it.
		if (!(low > 3 * high && high > 5)) throw Error(`${low} points in the middle and ${high} above it`);
		await page.look("sound-of-a-sound");
		await page.key("Escape");
		await tile("host.mp4").dblclick();
		await drawnWave([255, 255, 255], 0.9, "host.mp4");
		equal(await waves([255, 255, 255], 0.3), 0, "points of the sound over the pictures");
		await page.key("Escape");
		await page.pictures("sound-of-a-video", "#trimmer", async () => {
			await page.press("Media", "#tabs");
			await tile("host.mp4").dblclick();
			await page.wait(1200);
		});
		return `${low} and ${high}`;
	});

	await check("a dragged end stops one picture before the other, where I and O push it away", async () => {
		await tile("host.mp4").dblclick();
		await tab.locator("#trimmer").waitFor();
		const { x, y, width, height } = await strip.boundingBox();
		const at = (seconds) => [x + (width * seconds) / 6, y + height / 2];
		const ends = () => tab.evaluate(() => {
			const wide = document.querySelector("#trimmer .strip").clientWidth;
			const [a, b] = [...document.querySelectorAll("#trimmer .strip .off")].map((one) => (one.clientWidth / wide) * 6);
			return [a, 6 - b];
		});
		const pull = async (from, to) => {
			await tab.mouse.move(...at(from));
			await tab.mouse.down();
			await tab.mouse.move(...at(to), { steps: 6 });
			await tab.mouse.up();
			await page.wait();
		};
		// Within the strip: its last point is the next one's.
		await pull(0.03, 2);
		await pull(5.97, 4);
		let [from, to] = await ends();
		if (Math.abs(from - 2) > 0.1 || Math.abs(to - 4) > 0.06) throw Error(`the part: ${from} to ${to}`);
		await pull(2, 5);
		[from, to] = await ends();
		if (Math.abs(to - 4) > 0.06 || to - from > 0.08) throw Error(`In past Out: ${from} to ${to}`);
		await page.look("ends-meet");
		await pull(from - 0.03, 2);
		[from, to] = await ends();
		if (Math.abs(from - 2) > 0.1 || Math.abs(to - 4) > 0.06) throw Error(`In back again: ${from} to ${to}`);
		await pull(4, 1);
		[from, to] = await ends();
		if (Math.abs(from - 2) > 0.1 || to - from > 0.08) throw Error(`Out past In: ${from} to ${to}`);
		// With the keys the other mark goes to the end of the file.
		await page.click(...at(5));
		await page.key("i");
		[from, to] = await ends();
		if (Math.abs(from - 5) > 0.1 || to !== 6) throw Error(`I past Out: ${from} to ${to}`);
		await page.key("Escape");
	});

	const row = tab.locator("#angles");
	const buttons = row.locator(".list button");
	const pieces = async () => (await open()).filter((one) => one.type === "compound");
	/** The number of the camera that shows at the playhead. */
	const shown = () => tab.evaluate(() => [...document.querySelectorAll("#angles .list button")].findIndex((one) => one.ariaPressed === "true") + 1);

	await check("three recordings become one clip, lined up by their sound", async () => {
		await press("Host");
		await tab.keyboard.down("Control");
		await press("Guest");
		await press("Wide");
		await tab.keyboard.up("Control");
		await press("Wide", { button: "right" });
		await page.look("multicam-menu");
		await page.press("Make a multicam clip", "#menu");
		for (let i = 0; i < 200 && !(await pieces()).length; i++) await page.wait(100);
		equal((await open()).map((one) => one.type).join(), "compound", `the clips (${await note()})`);
		await row.waitFor();
		equal((await buttons.evaluateAll((all) => all.map((one) => one.ariaLabel))).join("; "), "1, Host; 2, Guest; 3, Wide", "the cameras");
		equal(await shown(), 1, "the camera that shows");
		const inside = (await scenes()).find((one) => one.id !== "s").tracks;
		const starts = Object.fromEntries([...inside.overlay, inside.main].flatMap((one) => one.elements).map((one) => [one.name, one.startTime / S]));
		if (Math.abs(starts.Guest - starts.Host - 0.75) > 0.05 || Math.abs(starts.Wide - starts.Host - 0.3) > 0.05) throw Error(`they start at ${JSON.stringify(starts)}. The page says "${await note()}"`);
		return JSON.stringify(starts);
	});

	await check("a number and a press switch the camera from the playhead on, one step each", async () => {
		await page.seek(3000);
		await page.wait(500);
		// Every button has what its camera saw then: the host's is green at 3 s.
		sameColor(await tab.evaluate(() => [...document.querySelector("#angles canvas").getContext("2d").getImageData(64, 36, 1, 1).data.slice(0, 3)]), [0, 255, 0], "the first small picture", 40);
		await page.key("2");
		equal((await pieces()).length, 2, `pieces after 2 (${await note()})`);
		equal((await pieces())[1].startTime, 3 * S, "where it was cut");
		equal(await shown(), 2, "the camera after 2");
		await page.look("angles");
		await page.key("Control+z");
		equal((await pieces()).length, 1, "pieces after undo");
		equal(await shown(), 1, "the camera after undo");
		await buttons.nth(2).click();
		await page.wait();
		equal(`${(await pieces()).length}, ${await shown()}`, "2, 3", "pieces and camera after a press");
		// The whole piece, without another cut.
		await page.key("Alt+Digit2");
		equal(`${(await pieces()).length}, ${await shown()}`, "2, 2", "pieces and camera after Alt+2");
		await page.key("Control+z");
		await page.key("Control+z");
		equal((await pieces()).length, 1, "pieces after two times undo");
	});

	await check("it switches while it plays, and goes on", async () => {
		await page.seek(1000);
		await page.key("Space");
		await page.until(() => editor.report().playhead > 2 * 120_000, "the playhead at 2 s", 20000);
		await tab.keyboard.press("3");
		await page.until(() => [...document.querySelectorAll("#angles .list button")][2].ariaPressed === "true", "the third camera", 5000);
		equal((await page.report()).playing, true, "playing after it");
		await page.until(() => editor.report().playhead > 3.2 * 120_000, "the playhead at 3.2 s", 20000);
		await tab.keyboard.press("2");
		await page.until(() => [...document.querySelectorAll("#angles .list button")][1].ariaPressed === "true", "the second camera", 5000);
		await page.key("Space");
		const cuts = (await pieces()).map((one) => (one.startTime / S).toFixed(2));
		equal(cuts.length, 3, "pieces");
		return `cuts at ${cuts.join(", ")} s`;
	});

	await check("the row in CapCut's style, closed and opened again", async () => {
		try {
			for (const lang of ["en", "id"])
				for (const [width, height] of [[1100, 720], [1920, 1080]]) {
					await page.setStyle("capcut", lang);
					await tab.setViewportSize({ width, height });
					await page.wait(500);
					equal(await row.isVisible(), true, `the row, ${width} wide`);
					await page.look(`angles-${lang}-${width}`);
					equal(await row.getAttribute("aria-label"), lang === "id" ? "Kamera" : "Cameras", "its name");
				}
		} finally {
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.setStyle("plain", "en");
		}
		await page.press("Close", "#angles");
		equal(await row.isVisible(), false, "the row after it was closed");
		await page.key("1");
		equal((await pieces()).length, 3, "pieces after a number without the row");
		await press((await pieces())[0].name, { button: "right" });
		await page.press("Angles", "#menu");
		equal(await row.isVisible(), true, "the row from the menu");
	});

	await check("recordings chosen in Media become one clip, without a clip of them before", async () => {
		const made = await tab.evaluate(async () => (await import("./projects.js")).post("scenes.new", { name: "From Media", empty: true }));
		await tab.evaluate((scene) => editor.send({ kind: "openCut", scene }), made.scene);
		await page.wait(500);
		await page.press("Media", "#tabs");
		const tile = (name) => tab.locator(`#bin button.tile[aria-label^="${name}"]`);
		await tile("host.mp4").click({ modifiers: ["Control"] });
		await tile("guest.mp4").click({ modifiers: ["Control"] });
		equal(await tab.locator('#bin button.tile[aria-pressed="true"]').count(), 2, "the chosen files");
		await page.look("chosen");
		await tile("guest.mp4").click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Make a multicam clip" }).click();
		const now = () => tab.evaluate((open) => {
			const { overlay, main, audio } = JSON.parse(editor.projectText()).scenes.find(({ id }) => id === open).tracks;
			return [...overlay, main, ...audio].flatMap(({ elements }) => elements).map(({ type, startTime }) => `${type} ${startTime / 120000}`).join();
		}, made.scene);
		for (let i = 0; i < 200 && !(await now()); i++) await page.wait(100);
		equal(await now(), "compound 0", `what stands on the timeline (${await note()})`);
		await page.look("from-media");
		await page.key("Control+z");
		equal(await now(), "", "after one undo");
		// Without a choice a window asks which.
		await tile("wide.mp4").click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Multicam clip with…" }).click();
		equal(await tab.locator("#cameras button.go").isDisabled(), true, "the button with one of them");
		await tab.locator("#cameras label", { hasText: "host.mp4" }).click();
		await page.look("ask");
		equal(await tab.locator("#cameras button.go").isDisabled(), false, "the button with two");
		await tab.keyboard.press("Escape");
		// It goes a moment after it shut.
		for (let i = 0; i < 40 && (await tab.locator("#cameras").count()); i++) await page.wait(50);
		equal(await tab.locator("#cameras").count(), 0, "the window after Escape");
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
