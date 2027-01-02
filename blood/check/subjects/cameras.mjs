// Three recordings of one moment, as real videos with sound: their speed drawn by hand, their sound in the window that
// opens a file, and the three as one clip whose cameras are switched. Like `film` it needs WebGPU, FFmpeg and FILM.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal, sameColor } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { knocks, talk, wav } from "../lib/sounds.mjs";

export const seconds = 360;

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
		await tile("host.mp4").click();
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

	const tiles = tab.locator("#bin button.tile[data-many]");
	const names = () => tab.evaluate(() => [...document.querySelectorAll("#bin button.tile[data-many]")].map((one) => one.querySelector(".label").textContent));
	const chosen = () => tab.evaluate(() => [...document.querySelectorAll('#bin button.tile[data-many][aria-pressed="true"]')].map((one) => one.querySelector(".label").textContent).join());
	const face = (i) => tiles.nth(i).locator(".face");
	/** What stands in the open scene: the name, the kind, and the start and the end in seconds. */
	const placed = () => tab.evaluate(() => {
		const { overlay, main, audio } = JSON.parse(editor.projectText()).scenes.find(({ name }) => name === "From Media").tracks;
		return [...overlay, main, ...audio].flatMap(({ elements }) => elements).map(({ name, type, startTime, duration }) => ({ name, type, from: startTime / 120000, to: (startTime + duration) / 120000 })).sort((one, other) => one.from - other.from);
	});
	const offer = tab.locator("#gone-line");
	/** They were let go over the start, which is a point wide: a frame beside it is the start too. */
	const atStart = (clips) => clips.forEach(({ name, from }) => {
		if (from > 0.05) throw Error(`${name} starts at ${from} s`);
	});
	const files = async (count, what) => {
		for (let i = 0; i < 100 && (await tiles.count()) !== count; i++) await page.wait(100);
		equal(await tiles.count(), count, `files ${what} (${await note()})`);
	};
	const fills = async (count, what) => {
		for (let i = 0; i < 200 && (await placed()).length !== count; i++) await page.wait(100);
		equal((await placed()).length, count, `clips ${what} (${await note()})`);
	};

	await check("files of Media are chosen with Shift, with a box, and by keys", async () => {
		const all = await names();
		equal(all.length, 4, "files");
		await face(0).click();
		equal(await chosen(), all[0], "after a press");
		await face(2).click({ modifiers: ["Shift"] });
		equal(await chosen(), all.slice(0, 3).join(), "up to the one pressed with Shift");
		await face(1).click({ modifiers: ["Control"] });
		equal(await chosen(), [all[0], all[2]].join(), "without the one pressed with Ctrl");
		await face(3).click();
		await page.key("Control+a");
		equal(await chosen(), all.join(), "after Ctrl+A");
		await page.look("all-chosen");
		await page.key("Escape");
		equal(await chosen(), "", "after Escape");
		await face(0).click();
		await page.key("Shift+ArrowRight");
		await page.key("Shift+ArrowRight");
		equal(await chosen(), all.slice(0, 3).join(), "after two times Shift with an arrow");
		await page.key("Shift+ArrowLeft");
		equal(await chosen(), all.slice(0, 2).join(), "one back");
		// After a plain press the arrows are still the timeline's, and the file stays the one that is chosen.
		await face(1).click();
		await page.key("ArrowRight");
		equal(await chosen(), all[1], "after an arrow alone");
		equal((await page.report()).playhead > 0, true, "the arrow moved the playhead");
		await page.key("ArrowLeft");
		// From the empty ground to the middle of the first file.
		const ground = await tab.evaluate(() => {
			const panel = document.querySelector("#bin .panel");
			const { left, top, right, bottom } = panel.getBoundingClientRect();
			for (let y = bottom - 4; y > top; y -= 4)
				for (let x = right - 20; x > left; x -= 4) {
					const there = document.elementFromPoint(x, y);
					if (panel.contains(there) && !there.closest("button, input, select, textarea, label, a")) return [x, y];
				}
			return null;
		});
		if (!ground) throw Error("no empty ground beside the files");
		await page.click(...ground);
		equal(await chosen(), "", "after a press on the ground");
		const to = await face(0).boundingBox();
		await tab.mouse.move(...ground);
		await tab.mouse.down();
		await tab.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
		await page.wait(200);
		equal((await chosen()).includes(all[0]), true, "the first file is in the box");
		equal(await tab.locator("#pulled").count(), 1, "the box");
		await page.look("box");
		await page.key("Escape");
		equal(`${await chosen()}, ${await tab.locator("#pulled").count()}`, ", 0", "after Escape");
		await tab.mouse.up();
	});

	/** Takes hold of this file and lets go over the start of the timeline. Answers how many the picture beside the pointer says. */
	const drop = (i) => tab.evaluate(([i, x, y]) => {
		const tile = document.querySelectorAll("#bin button.tile[data-many]")[i];
		const how = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
		tile.dispatchEvent(new DragEvent("dragstart", how));
		const count = tile.querySelector(".count")?.textContent ?? "";
		document.querySelector("#surface").dispatchEvent(new DragEvent("drop", { ...how, clientX: x, clientY: y }));
		tile.dispatchEvent(new DragEvent("dragend", how));
		return count;
	}, [i, page.x(0), FILM]);

	await check("chosen files are dragged to the timeline together, one after another, as one step", async () => {
		const all = await names();
		await fills(0, "before");
		await page.go(0);
		await face(0).click();
		await page.key("Control+a");
		equal(await drop(1), "4", "how many the picture says");
		await fills(4, "after the drop");
		await page.settle();
		const there = await placed();
		const films = there.filter(({ type }) => type === "video");
		const sounds = there.filter(({ type }) => type === "audio");
		equal(films.map(({ name }) => name).join(), all.filter((name) => name.endsWith(".mp4")).join(), "the videos, in the order of the bin");
		for (const [i, { from }] of films.entries()) if (Math.abs(from - (films[i - 1]?.to ?? 0)) > 0.05) throw Error(`video ${i + 1} starts at ${from} s`);
		equal(sounds.map(({ name }) => name).join(), "knocks.wav", "the sound");
		atStart(sounds);
		await page.look("dropped");
		await page.key("Control+z");
		await fills(0, "after one undo");
		// One that is not among the chosen goes alone.
		await face(0).click();
		equal(await drop(1), "", "no number on one file");
		await fills(1, "after one file");
		await page.key("Control+z");
		await fills(0, "after its undo");
	});

	await check("the menu of several files adds them all, and removes those that no clip uses", async () => {
		const lines = () => tab.evaluate(() => [...document.querySelectorAll("#tile-menu button")].map((one) => one.textContent));
		await face(0).click();
		await page.key("Control+a");
		await face(2).click({ button: "right" });
		const said = await lines();
		await page.look("menu-of-many");
		for (const line of ["Add 4 to the timeline", "Make a multicam clip", "Remove 4 from the project"]) if (!said.includes(line)) throw Error(`no "${line}" in ${said.join(", ")}`);
		if (said.some((line) => line.startsWith("Rename"))) throw Error("a new name for four files");
		await tab.locator("#tile-menu button", { hasText: "Add 4" }).click();
		await fills(4, "after the menu");
		await page.key("Control+z");
		await fills(0, "after one undo");
		await face(0).click();
		await page.key("Control+a");
		await face(2).click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Remove 4" }).click();
		await page.until(() => /^\d+ clips still use 3 files\./.test(document.querySelector("#note")?.textContent), "why three stay", 10000);
		await files(3, "after the sound was removed");
		equal(await offer.locator("span").textContent(), "knocks.wav removed. Kept for 30 days.", "the line that offers it back");
		await page.look("removed");
		return note();
	});

	await check("removed files come back: by a key, by the line, and with the clip that plays them", async () => {
		// Right after it, with the keys still in Media.
		await page.key("Control+z");
		await files(4, "after undo in Media");
		await offer.waitFor({ state: "detached", timeout: 5000 });
		const sound = (await names()).indexOf("knocks.wav");
		const remove = async () => {
			await face(sound).click({ button: "right" });
			await tab.locator("#tile-menu button", { hasText: "Remove" }).click();
			await files(3, "after Remove");
		};
		await remove();
		await offer.locator("button").click();
		await files(4, "after Undo on the line");
		equal((await names())[sound], "knocks.wav", "the sound is where it was");
		// What was let go on the timeline is what the next keys are for.
		await face(sound).click();
		await drop(sound);
		await fills(1, "after the drop");
		equal(await chosen(), "", "chosen after the drop");
		await page.key("Delete");
		await fills(0, "after Delete");
		await files(4, "after Delete on the timeline");
		// Its clip is deleted, then the file goes, then a step back brings the clip.
		await remove();
		const told = await note();
		await tab.evaluate(() => editor.seat().undo());
		await fills(1, "after undo on the timeline");
		await files(4, "after its clip came back");
		await page.wait(1000);
		equal(await note(), told, "nothing is said of a missing file");
		equal(await tab.locator('#asides [data-key="gone"]').count(), 0, "cards of missing files");
		// What the line still offers is there by now.
		if (await offer.count()) await offer.locator("button").click();
		await offer.waitFor({ state: "detached", timeout: 15000 });
		await files(4, "after the line");
		await tab.evaluate(() => editor.seat().undo());
		await fills(0, "after another undo");
	});

	await check("with no file chosen Ctrl+A is the timeline's, and Space never adds a file", async () => {
		await tab.evaluate(async () => {
			(await import("./chosen.js")).choose([]);
			document.querySelector("#bin .panel").focus();
		});
		await page.key("Control+a");
		equal(await chosen(), "", "chosen by Ctrl+A alone");
		await face(0).click();
		await page.key("Space");
		await page.key("Space");
		await page.wait(500);
		await fills(0, "after two times Space");
		equal(await tab.evaluate(() => editor.report().playing), false, "playing after two times Space");
	});

	await check("files of an opened folder go on the timeline together too", async () => {
		steps.footage("More sounds", { "one.wav": wav(2, knocks), "two.wav": wav(3, knocks) });
		await page.press("Open folder", "#bin");
		const inFolder = (name) => tab.locator(`#bin button.tile[data-key^="at:"][data-key$="${name}"]`);
		await inFolder("two.wav").waitFor();
		await inFolder("one.wav").locator(".face").click();
		await inFolder("two.wav").locator(".face").click({ modifiers: ["Shift"] });
		equal(await chosen(), "one.wav,two.wav", "the chosen files");
		equal(await drop((await names()).lastIndexOf("one.wav")), "2", "how many the picture says");
		await fills(2, "after the drop");
		equal((await placed()).map(({ name }) => name).sort().join(), "one.wav,two.wav", "the sounds");
		atStart(await placed());
		await page.key("Control+z");
		await fills(0, "after one undo");
		// Folders are open for every project: the other subjects want none.
		const folder = tab.locator("#bin .more", { hasText: "More sounds" });
		await folder.click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Close folder" }).click();
		await folder.waitFor({ state: "detached" });
	});

	await check("a removal goes on in its own project only, whichever is opened meanwhile", async () => {
		const other = `${id}-other`;
		await steps.make(other, JSON.stringify(TALK));
		const sound = { name: "knocks.wav", kind: "audio", duration: 6, bytes: wav(6, knocks) };
		steps.fill(other, [{ id: "a1", ...sound }, { id: "a2", ...sound, name: "more.wav" }]);
		let go = () => {};
		const asked = [];
		await tab.route(/\/media\/[^/]+$/, async (route) => {
			const sent = route.request().method() === "POST" ? route.request().postDataJSON() : null;
			if (sent?.do !== "take") return route.fallback();
			asked.push(new URL(route.request().url()).pathname.split("/").at(-1));
			await new Promise((resolve) => (go = resolve));
			return route.fallback();
		});
		await offer.waitFor({ state: "detached", timeout: 15000 });
		await face((await names()).indexOf("knocks.wav")).click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Remove" }).click();
		for (let i = 0; i < 50 && !asked.length; i++) await page.wait(50);
		equal(await tab.evaluate((id) => editor.openShared(id), other), true, "opened");
		await page.settle();
		go();
		await page.wait(1000);
		equal(asked.join(), id, "where it was asked");
		equal(await tab.evaluate(async () => (await (await import("./projects.js")).filesThere()).map((one) => one.id).join()), "a1,a2", "the files of the project that is open");
		equal(await offer.count(), 0, "a line about the other project");
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
