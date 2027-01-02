// The preview with the real drawer and the real sound (web/screen.js): a project of the server with a video
// and a tone, whose bytes come from there. It needs WebGPU, and the videos in FILM, THING and FACE: see blood.yml.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { equal, sameColor } from "../lib/checks.mjs";
import { faces, FPS, H, W } from "../measure/films.mjs";
import { noseOff } from "../measure/judge.mjs";
import { FILM, RULER } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { WINDOWS } from "../lib/windows.mjs";
import { crane } from "../space/made-up.mjs";

export const seconds = 460;
/** The pictures it looks at. */
const [WIDE, HIGH] = [320, 180];

/** The made-up film in FACE. */
const FACE = "behind something";

const S = 120_000;
const whole = { trimStart: 0, trimEnd: 0, params: {} };
const TALK = project("Colors", [
	scene(
		"s",
		"Main scene",
		[
			track("t1", "Words", "text", [
				{ id: "x1", name: "Words", type: "text", startTime: 4 * S, duration: 2 * S, ...whole, params: { content: "WORDS", fontSize: 30, fontWeight: "bold", color: "#ffffff" } },
			]),
		],
		track("t2", "Video", "video", [
			{ id: "c1", name: "Colors", type: "video", mediaId: "v1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole },
		]),
		[
			track("t3", "Tone", "audio", [
				{ id: "c2", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole, params: { volume: -20 } },
			]),
		],
		{ isMain: true },
	),
]);

/** Six seconds of a quiet tone as a WAV file. */
function tone() {
	const samples = 6 * 8000;
	const wav = Buffer.alloc(44 + samples);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + samples, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(8000, 24);
	wav.writeUInt32LE(8000, 28);
	wav.writeUInt16LE(1, 32);
	wav.writeUInt16LE(8, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(samples, 40);
	for (let i = 0; i < samples; i++) wav[44 + i] = Math.round(128 + 8 * Math.sin((i * 220 * 2 * Math.PI) / 8000));
	return wav;
}

export default async function (first, check, { steps }) {
	const id = "film";
	await steps.make(id, JSON.stringify(TALK));
	steps.fill(id, [
		{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
		{ id: "a1", name: "tone.wav", kind: "audio", duration: 6, bytes: tone() },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const film = () => tab.evaluate(() => editor.picture());
	/** When the server was asked for something, and how long that waited and took. */
	const asked = () =>
		tab.evaluate(() =>
			performance
				.getEntriesByType("resource")
				.filter(({ name }) => name.includes("/given/"))
				.map(({ startTime, requestStart, duration }) => `at ${Math.round(startTime)}: ${Math.round(requestStart - startTime)} of ${Math.round(duration)} ms`)
				.join(", "),
		);
	/** Waits until nothing of the picture is missing, and answers the colour at a place of it, in shares. */
	const seen = async (name, x = 0.1, y = 0.1) => {
		await page.wait(200);
		await page.until(
			() => {
				const { left } = editor.picture() ?? {};
				return left && left.sources + left.spaces === 0;
			},
			"the whole picture",
			15000,
		).catch(async (error) => {
			throw Error(`${error.message}: ${JSON.stringify(await film())}`);
		});
		return (await page.still(name))(WIDE * x, HIGH * y);
	};

	await check("the preview draws the film of the server's project", async () => {
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
		await page.seek(1000);
		sameColor(await seen("red"), [255, 0, 0], "at 1 s", 24);
		await page.seek(3000);
		sameColor(await seen("green"), [0, 255, 0], "at 3 s", 24);
		// What the drawer made is also what stands in the window.
		const box = await tab.locator("#preview").boundingBox();
		const at = await page.look("window");
		sameColor(await at(box.x + box.width / 2, box.y + box.height / 4), [0, 255, 0], "in the window at 3 s", 24);
		equal(JSON.stringify((await film()).notes), "[]", "what is not as it should be");
	});

	await check("a project gets its small picture when the page rests, once, and it is no change of the project", async () => {
		const other = "pictured";
		await steps.make(other, JSON.stringify({ ...TALK, metadata: { ...TALK.metadata, id: other, name: "Pictured" } }));
		steps.fill(other, [
			{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
			{ id: "a1", name: "tone.wav", kind: "audio", duration: 6, bytes: tone() },
		]);
		const before = steps.stored(other);
		const kept = () => fs.readdirSync(`${steps.root}/${other}`).filter((name) => name.startsWith("picture"));
		const visit = async (does) => {
			const guest = await first.another({ film: true, project: null });
			const sent = [];
			guest.tab.on("request", (request) => /\/projects\/[^/]+\/picture/.test(request.url()) && sent.push(request.method()));
			equal(await guest.tab.evaluate((id) => editor.openShared(id), other), true, "opened");
			await guest.settle();
			await guest.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
			await does(guest, sent);
			await guest.noErrors();
			await guest.close();
		};
		const arrives = async (name, sent) => {
			for (let i = 0; i < 160 && kept().join() !== name; i++) await page.wait(250);
			equal(kept().join(), name, `the picture in its folder (${sent.join()})`);
		};
		/** The colour near a corner of the picture that is kept, after its width and height. */
		const colourOf = (guest) =>
			guest.tab.evaluate(async (id) => {
				const bitmap = await createImageBitmap(await (await fetch(new URL(`../projects/${id}/picture`, location.href))).blob());
				const ink = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
				ink.drawImage(bitmap, 0, 0);
				return [bitmap.width, bitmap.height, ...ink.getImageData(20, 20, 1, 1).data.slice(0, 3)];
			}, other);
		let took = 0;
		await visit(async (guest, sent) => {
			// While somebody plays or moves nothing is drawn.
			await guest.key("Space");
			await guest.wait(1500);
			await guest.key("Space");
			equal(sent.join(), "", "requests before the page rests");
			const began = Date.now();
			await arrives("picture-0.webp", sent);
			took = Date.now() - began;
			const colour = await colourOf(guest);
			equal(Math.max(...colour.slice(0, 2)), 320, "its longer side");
			// One colour fills the frame until the words come.
			sameColor(colour.slice(2), [0, 0, 255], "in it, where the words are", 30);
			equal(steps.stored(other), before, "the project's file");
			equal(await guest.tab.evaluate(() => editor.seat().host.seen), 0, "steps");
			// A look around is no change.
			await guest.seek(3000);
			await guest.wait(12000);
			equal(sent.filter((method) => method === "PUT").length, 1, "how often it was sent");
		});
		await steps.edit(other, [{ do: "delete", clip: "x1" }], "Without the words");
		await visit(async (guest, sent) => {
			await arrives("picture-1.webp", sent);
			equal(sent.join(), "GET,PUT", "what it asked");
			// Nothing but one colour anywhere: the beginning.
			sameColor((await colourOf(guest)).slice(2), [255, 0, 0], "in it, at 1 s", 30);
		});
		await visit(async (guest, sent) => {
			await guest.wait(12000);
			equal(sent.join(), "GET", "what a page of a project with a picture asks");
		});
		await tab.bringToFront();
		return `${took} ms after the last touch`;
	});

	await check("without a graphics card the preview says so, and the export says why it is off", async () => {
		const said = [];
		for (const [name, prepare, words] of [
			["no-card", () => (GPU.prototype.requestAdapter = async () => null), /graphics acceleration/],
			["no-webgpu", () => Object.defineProperty(navigator, "gpu", { value: undefined }), /no WebGPU/],
		]) {
			const other = await page.another({ film: true, prepare });
			const line = () => other.tab.evaluate(() => document.querySelector("#preview").shadowRoot.querySelector("[role=status]")?.textContent ?? "");
			await other.until(() => document.querySelector("#preview").shadowRoot.querySelector("[role=status]"), "the line", 15000);
			await other.look(name);
			if (!words.test(await line())) throw Error(await line());
			await other.press("Export", "#head");
			await other.until((line) => document.querySelector("#note")?.textContent === line, "what the export says", 5000, await line());
			await other.look(`${name}-export`);
			said.push(await line());
			await other.noErrors();
			await other.close();
		}
		await tab.bringToFront();
		equal(await tab.evaluate(() => !!document.querySelector("#preview").shadowRoot.querySelector("[role=status]")), false, "a line with a card");
		return said.join(" / ");
	});

	await check("the pictures of its timeline are at hand for a video that is late", async () => {
		const near = (seconds) =>
			tab.evaluate(async (seconds) => {
				const { nearestTo } = await import("./media.js");
				const found = nearestTo("v1", seconds);
				if (!found) return null;
				const canvas = new OffscreenCanvas(1, 1).getContext("2d");
				canvas.drawImage(found.image, 0, 0, 1, 1);
				return { seconds: found.seconds, color: [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)] };
			}, seconds);
		let [start, end] = [null, null];
		for (let tries = 0; tries < 60; tries++) {
			[start, end] = [await near(1.4), await near(5.4)];
			if (start?.seconds < 2 && end?.seconds > 5) break;
			await page.wait(250);
		}
		if (!(start?.seconds < 2 && end?.seconds > 5)) throw Error(`at hand: ${JSON.stringify([start, end])}`);
		sameColor(start.color, [255, 0, 0], "near 1.4 s", 40);
		sameColor(end.color, [0, 0, 255], "near 5.4 s", 40);
		return `${start.seconds} s and ${end.seconds} s`;
	});

	await check("a text stands in it, and goes with its clip", async () => {
		await page.seek(5000);
		sameColor(await seen("words"), [0, 0, 255], "beside the text", 24);
		const white = async (name) => {
			await seen(name);
			let count = 0;
			const at = await page.still(name);
			// Letters are white, the video behind them is blue.
			for (let i = 0; i <= 40; i++) {
				const [red] = await at(WIDE * (0.2 + (0.6 * i) / 40), HIGH / 2);
				if (red > 200) count++;
			}
			return count;
		};
		if (!((await white("words-there")) > 4)) throw Error("no letters in the middle");
		const clip = await page.clip("Words");
		await page.click(clip.x + 20, clip.y + clip.height / 2);
		await page.key("Delete");
		equal(await white("words-gone"), 0, "letters after the clip was deleted");
		await page.key("Control+z");
		if (!((await white("words-back")) > 4)) throw Error("no letters after undo");
	});

	await check("a text goes along when the clip it goes with is pulled in the picture", async () => {
		const places = () =>
			tab.evaluate(async () => {
				const { placeOf } = await import("./placed.js");
				return ["c1", "x1"].map((id) => placeOf(id).at(0.5, 0.5).map((part) => Math.round(part * 1000)));
			});
		const clip = await page.clip("Words");
		await page.click(clip.x + 20, clip.y + clip.height / 2);
		await page.press("Transform", "#title");
		await tab.locator('#settings select[aria-label="Goes with"]').selectOption({ label: "Colors" });
		await page.wait(200);
		const before = await places();
		const box = await tab.locator("#preview").boundingBox();
		await tab.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.8);
		await tab.mouse.down();
		await tab.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.6, { steps: 6 });
		await tab.mouse.up();
		await page.wait(200);
		await page.look("pulled-along");
		const [leader, own] = (await places()).map((at, i) => at.map((part, k) => part - before[i][k]));
		if (leader[0] < 150 || leader[1] > -150) throw Error(`the clip went ${leader}`);
		if (own.some((part, k) => Math.abs(part - leader[k]) > 2)) throw Error(`the text went ${own}, and its clip ${leader}`);
		await page.key("Control+z");
		equal(JSON.stringify(await places()), JSON.stringify(before), "both after one undo");
		await page.key("Control+z");
		equal(await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements[0].attachedTo), undefined, "what it goes with after undo");
		return `${leader} thousandths of the picture`;
	});

	await check("twice on a text in the picture, and it is written over while one looks", async () => {
		const wide = async (name) => {
			const at = await page.still(name);
			let count = 0;
			for (let i = 0; i <= 40; i++) if ((await at(WIDE * (0.2 + (0.6 * i) / 40), HIGH / 2))[0] > 200) count++;
			return count;
		};
		const before = await wide("written-before");
		const box = await tab.locator("#preview").boundingBox();
		await tab.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
		await page.wait(200);
		await tab.keyboard.type("-");
		await page.wait(400);
		await page.look("written");
		// The box of before would not fit what is there now.
		const boxes = () => tab.locator("#handles polygon.box").count();
		equal(await boxes(), 0, "boxes while it is typed");
		const typed = await wide("written-typed");
		// Escape leaves the field, and the words that are seen stay. One undo takes them back.
		await page.key("Escape");
		await page.wait(400);
		const left = await wide("written-left");
		equal(await boxes(), 1, "boxes afterwards");
		await page.key("Control+z");
		await page.wait(400);
		const after = await wide("written-back");
		if (typed >= before || left !== typed || after !== before) throw Error(`letters: ${before}, then ${typed}, ${left} after Escape, ${after} after undo`);
	});

	await check("clips are taken, moved, sized and turned in the picture", async () => {
		const box = await tab.locator("#preview").boundingBox();
		const on = (x, y) => [box.x + box.width * x, box.y + box.height * y];
		const words = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements[0].params);
		const taken = () => tab.inputValue('#settings input[aria-label="Clip name"]');
		const drag = async (from, to) => {
			await tab.mouse.move(...from);
			await tab.mouse.down();
			await tab.mouse.move(...to, { steps: 5 });
			await page.look("held");
			await tab.mouse.up();
			await page.wait(100);
		};
		const handle = async (name) => {
			const at = await tab.locator(`#handles [data-handle="${name}"]`).boundingBox();
			return [at.x + at.width / 2, at.y + at.height / 2];
		};
		const before = await words();
		await page.click(...on(0.05, 0.9));
		equal(await taken(), "Colors", "the clip under the pointer");
		await page.look("handles-video");
		await page.click(...on(0.5, 0.5));
		equal(await taken(), "Words", "the clip on top");
		await page.wait(200);
		await drag(on(0.5, 0.5), on(0.6, 0.7));
		const { width, height } = await page.report();
		const moved = await words();
		const [x, y] = [moved["transform.positionX"] - (before["transform.positionX"] ?? 0), moved["transform.positionY"] - (before["transform.positionY"] ?? 0)];
		if (Math.abs(x - 0.1 * width) > 0.01 * width || Math.abs(y - 0.2 * height) > 0.02 * height) throw Error(`it moved by ${x}, ${y}`);
		const corner = await handle("bottom-right");
		await drag(corner, [corner[0] + 40, corner[1] + 12]);
		const sized = await words();
		if (!(sized["transform.scaleX"] > 1.1) || sized["transform.scaleX"] !== sized["transform.scaleY"]) throw Error(`its size is ${sized["transform.scaleX"]} by ${sized["transform.scaleY"]}`);
		const turner = await handle("turn");
		await drag(turner, [turner[0] + 30, turner[1] + 10]);
		const { "transform.rotate": turn } = await words();
		if (!(turn > 10 && turn < 80)) throw Error(`it is turned by ${turn}`);
		await page.look("handles");
		for (let i = 0; i < 3; i++) await page.key("Control+z");
		equal(JSON.stringify(await words()), JSON.stringify(before), "the text after three times undo");
		// Escape gives a drag up.
		await tab.mouse.move(...on(0.5, 0.5));
		await tab.mouse.down();
		await tab.mouse.move(...on(0.7, 0.5), { steps: 3 });
		await tab.keyboard.press("Escape");
		await tab.mouse.up();
		await page.wait(100);
		equal(JSON.stringify(await words()), JSON.stringify(before), "the text after Escape");
		await tab.mouse.click(...on(0.05, 0.9), { button: "right" });
		await page.wait(100);
		equal(await taken(), "Colors", "the clip under the right button");
		equal(await tab.locator("#menu .label").first().textContent(), "Split", "its menu");
		await page.look("handles-menu");
		await page.key("Escape");
		equal(await tab.locator("#menu").isVisible(), false, "the menu after Escape");
		return `sized to ${sized["transform.scaleX"].toFixed(2)}, turned by ${turn.toFixed(1)}°`;
	});

	await check("it plays with the sound as its clock, and stops", async () => {
		await page.seek(1500);
		const began = Date.now();
		await tab.keyboard.press("Space");
		await page.until(() => editor.report().playhead > 2.6 * 120_000, "the playhead at 2.6 s", 15000);
		const took = Date.now() - began;
		await page.look("playing");
		await page.key("Space");
		const { playhead, playing } = await page.report();
		equal(playing, false, "playing after the second Space");
		await page.wait(300);
		equal((await page.report()).playhead, playhead, "the playhead after that");
		equal((await film()).moving, false, "the film moves");
		const loud = await tab.locator(".levels .meter-row:nth-child(3) b").textContent();
		if (!(Number(loud) < -20)) throw Error(`the meter says "${loud}"`);
		if (took < 1000) throw Error(`1.1 s of film in ${took} ms`);
		sameColor(await seen("stopped"), playhead < 4 * S ? [0, 255, 0] : [0, 0, 255], "where it stopped", 24);
		return `1.1 s in ${took} ms, ${loud} LUFS`;
	});

	await check("L plays twice as fast at the second press, J goes back, and K stops", async () => {
		await page.seek(500);
		/** The seconds of film within one of the clock, from when it moves. */
		const speed = async () => {
			// The clock of the film: the playhead on the timeline goes by seldom on a computer that is too slow for both.
			const at = () => tab.evaluate(() => [editor.picture().seconds, performance.now() / 1000]);
			await page.wait(500);
			const [from, began] = await at();
			await page.wait(700);
			const [to, now] = await at();
			return (to - from) / (now - began);
		};
		await page.key("l");
		await page.key("l");
		const fast = await speed();
		await page.key("j");
		const back = await speed();
		await page.key("k");
		equal((await page.report()).playing, false, "playing after K");
		if (!(fast > 1.5 && fast < 2.5)) throw Error(`after L twice it plays at ${fast.toFixed(2)}`);
		if (!(back > -1.4 && back < -0.6)) throw Error(`after J it plays at ${back.toFixed(2)}`);
		return `${fast.toFixed(2)} and ${back.toFixed(2)} of its speed`;
	});

	await check("it ends at the end of the film", async () => {
		await page.seek(5500);
		await page.key("Space");
		await page.until(() => !editor.report().playing, "the end", 15000);
		equal((await page.report()).playhead, 6 * S, "the playhead");
		// Its last picture stays. Further on there is none.
		sameColor(await seen("at-the-end"), [0, 0, 255], "at the very end", 24);
		await page.go(7);
		await page.wait(300);
		sameColor(await seen("after-the-end"), [0, 0, 0], "a second later", 8);
		await page.go(6);
	});

	await check("the preview goes on after the graphics card went away", async () => {
		await tab.locator("#preview canvas").evaluateAll(async (all) => {
			const { device } = all.map((canvas) => canvas.getContext("webgpu")).find(Boolean).getConfiguration();
			// The browser has none to give at first, as after its own process for it stopped.
			const ask = navigator.gpu.requestAdapter;
			let left = 4;
			navigator.gpu.requestAdapter = (...how) => (left-- > 0 ? Promise.resolve(null) : ask.apply(navigator.gpu, how));
			window.lostCard = device;
			device.destroy();
			await device.lost;
		});
		await page.until(
			() => {
				const all = [...document.getElementById("preview").shadowRoot.querySelectorAll("canvas")];
				return all.some((canvas) => ![undefined, null, window.lostCard].includes(canvas.getContext("webgpu")?.getConfiguration()?.device));
			},
			"another card",
			10000,
		);
		await page.seek(3000);
		sameColor(await seen("another-card"), [0, 255, 0], "at 3 s", 24);
	});

	/** The page looks through what it wrote, and has nothing to say. */
	const lookedThrough = async () => {
		await page.until(() => !/Looking through/.test(document.querySelector("#export footer .line")?.textContent), "the end of the look through the file", 60000);
		const wrong = await tab.evaluate(() => (document.querySelector("#export .looks h3")?.textContent === "In the finished file" ? document.querySelector("#export .looks").textContent : ""));
		equal(wrong, "", "what is wrong in the file");
	};

	await check("the whole editor and its export window in the style that is used most", async () => {
		const settle = (style, lang) =>
			tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style, lang, upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
		const windows = WINDOWS.filter(({ style }) => style === "capcut");
		await page.seek(4500);
		for (const { style, lang, width, height, name } of windows) {
			await tab.setViewportSize({ width, height });
			await settle(style, lang);
			await page.wait(400);
			await page.look(name);
			await page.press(lang === "id" ? "Ekspor" : "Export", "#head");
			await page.until(() => document.querySelectorAll("#export .inside select").length > 3 && /\d/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 20000);
			const out = await tab.evaluate(() => {
				const box = document.querySelector("#export").getBoundingClientRect();
				return [...document.querySelectorAll("#export :is(button, select, input)")].filter((one) => one.offsetParent && (one.getBoundingClientRect().right > box.right || one.getBoundingClientRect().bottom > box.bottom)).map((one) => one.ariaLabel || one.textContent);
			});
			if (out.length) throw Error(`${name}: ${out.join(", ")} go out of the window`);
			await page.look(`${name}-export`);
			await page.key("Escape");
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
		await settle("plain", "en");
		await page.wait(250);
		return `${2 * windows.length} pictures`;
	});

	await check("the film is exported as a video, and can be stopped", async () => {
		// The window to choose a file is the browser's: without it the video is downloaded.
		await tab.evaluate(() => {
			window.showSaveFilePicker = undefined;
		});
		await page.press("Export", "#head");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "how large the file gets", 40000).catch(async (error) => {
			throw Error(`${error.message}. It says "${await tab.evaluate(() => `${document.querySelector("#export footer .line")?.textContent} / ${document.querySelector("#note")?.textContent}`)}", and asked ${await asked()}`);
		});
		const planned = await asked();
		const choose = (label, value) => tab.locator(`#export select[aria-label="${label}"]`).selectOption(value);
		await tab.locator('#export input[aria-label="Name"]').fill("My film");
		// So large that it is still at it when it is stopped, however long the presses take.
		await choose("Size", "1080");
		await choose("FPS", "60");
		await tab.locator("#export .go").click();
		await page.until(() => document.querySelector("#export progress").value > 0, "the first frames", 60000);
		await page.look("exporting");
		// With the window shut its button says how far it is.
		await page.key("Escape");
		await page.until(() => /^Export \d+%$/.test(document.querySelector('#head [data-key="export"]')?.textContent.trim()), "how far it is, on the button", 5000);
		await page.look("exporting-shut");
		await tab.locator('#head [data-key="export"]').click();
		await tab.locator("#export .go").click();
		await page.until(() => document.querySelector("#export footer .line").textContent === "Stopped", "the end of it", 20000);
		equal(await tab.locator('#head [data-key="export"]').innerText(), "Export", "the button when it is over");
		await choose("Size", "540");
		await choose("FPS", "24");
		await page.look("export");
		const began = Date.now();
		const download = tab.waitForEvent("download", { timeout: 150000 });
		await tab.locator("#export .go").click();
		const file = await download.catch(async () => {
			throw Error(`no file. The dialog says "${await tab.textContent("#export footer .line")}"`);
		});
		equal(file.suggestedFilename(), "My film.mp4", "its name");
		const took = ((Date.now() - began) / 1000).toFixed(1);
		const said = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_name,codec_type,width,height,nb_frames:format=duration", await file.path()]));
		const picture = said.streams.find((one) => one.codec_type === "video");
		equal(`${picture.width} x ${picture.height}, ${picture.nb_frames} frames`, "960 x 540, 144 frames", "the picture");
		equal(said.streams.some((one) => one.codec_type === "audio"), true, "a sound in it");
		if (Math.abs(said.format.duration - 6) > 0.1) throw Error(`${said.format.duration} s long`);
		await page.look("exported");
		await lookedThrough();
		// Another one, with the same settings to begin with.
		equal(await tab.locator("#export .ready h3").textContent(), "Your video is ready", "what it says");
		equal(await tab.locator("#export .panel").isVisible(), false, "the settings");
		await page.press("Export again", "#export");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan again", 20000);
		equal(await tab.locator('#export select[aria-label="Size"]').inputValue(), "540", "the size of before");
		equal(await tab.locator("#export .go").isEnabled(), true, "the button to export");
		await page.key("Escape");
		return `${said.streams.map((one) => one.codec_name).join(" and ")}, ${took} s for 6 s; the plan: ${planned}`;
	});

	await check("the sound alone is exported as loud as asked for, and the film as a GIF", async () => {
		const choose = (label, value) => tab.locator(`#export select[aria-label="${label}"]`).selectOption(value);
		// Chapters are the notes that begin so.
		await page.seek(2000);
		await page.key("m");
		await tab.locator('input[aria-label="Note text"]').focus();
		await tab.keyboard.type("Chapter: The blue one");
		await page.wait(100);
		await page.key("Escape");
		await page.wait(200);
		let texts = "";
		const exported = async (how) => {
			await page.press("Export", "#head");
			await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 20000);
			for (const [label, value] of how) await choose(label, value);
			await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent) && !document.querySelector("#export .go").disabled, "the plan", 20000);
			await page.wait(300);
			await page.look(`export-${how[0][1]}`);
			const download = tab.waitForEvent("download", { timeout: 90000 });
			await tab.locator("#export .go").click();
			const file = await download.catch(async () => {
				throw Error(`no file. The dialog says "${await tab.textContent("#export footer .line")}"`);
			});
			await page.until(() => /^Done/.test(document.querySelector("#export footer .line")?.textContent), "the end of it", 5000);
			await page.look(`exported-${how[0][1]}`);
			await lookedThrough();
			texts = await tab.evaluate(() => [...document.querySelectorAll("#export .texts pre")].map((one) => one.textContent).join("; "));
			await page.key("Escape");
			const said = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_name,sample_rate,channels,width,nb_read_packets:format=duration", "-count_packets", await file.path()]));
			return { name: file.suggestedFilename(), ...said.streams[0], long: Number(said.format.duration) };
		};
		const wav = await exported([["Format", "wav"], ["Loudness", "-14"]]);
		equal(`${wav.name.split(".").at(-1)}, ${wav.codec_name}, ${wav.sample_rate}, ${wav.channels}`, "wav, pcm_s16le, 48000, 2", "the sound");
		if (Math.abs(wav.long - 6) > 0.05) throw Error(`the sound is ${wav.long} s long`);
		equal(texts, "0:00 The beginning\n0:02 The blue one", "the chapters");
		// Only what lies between In and Out. The same key at the same place takes a mark off again.
		const marks = async () => {
			for (const [at, key] of [[1000, "i"], [3000, "o"]]) {
				await page.seek(at);
				await page.key(key);
			}
		};
		await marks();
		const part = await exported([["Format", "wav"], ["Part", "marks"]]);
		if (Math.abs(part.long - 2) > 0.05) throw Error(`two seconds of the sound are ${part.long} s long`);
		await marks();
		const gif = await exported([["Format", "gif"]]);
		equal(`${gif.name.split(".").at(-1)}, ${gif.codec_name}`, "gif, gif", "the GIF");
		if (Math.abs(gif.long - 6) > 0.3) throw Error(`the GIF is ${gif.long} s long`);
		// As it was, for the next one.
		await page.press("Export", "#head");
		await choose("Format", "mp4");
		await page.key("Escape");
		await page.seek(2000);
		await page.key("m");
		return `${gif.width} pixels wide, ${gif.nb_read_packets} pictures`;
	});

	await check("a film is written without its sound, and what was chosen is there again after a reload", async () => {
		const planned = () => page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent) && !document.querySelector("#export .go").disabled, "the plan", 20000);
		const choice = (label) => tab.locator(`#export select[aria-label="${label}"]`);
		await page.press("Export", "#head");
		await planned();
		await choice("Quality").selectOption("low");
		await choice("Loudness").selectOption("-14");
		await page.press("With sound", "#export");
		equal(await choice("Loudness").count(), 0, "lists for the loudness of no sound");
		await page.wait(300);
		await planned();
		const quiet = () => tab.locator("#export .looks button", { hasText: "Music that is hardly heard" }).count();
		equal(await quiet(), 0, "lines about music that will not be there");
		await page.look("export-mute");
		const download = tab.waitForEvent("download", { timeout: 150000 });
		await tab.locator("#export .go").click();
		const file = await download.catch(async () => {
			throw Error(`no file. The dialog says "${await tab.textContent("#export footer .line")}"`);
		});
		const said = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_type", await file.path()]));
		equal(said.streams.map((one) => one.codec_type).join(), "video", "what is in the file");
		await lookedThrough();
		await page.key("Escape");
		// A second tab of this browser has what the browser keeps, as a page that is loaded again.
		const next = new page.constructor(await tab.context().newPage(), page.eye, page.picture);
		try {
			await next.open(tab.url(), null);
			equal(await next.tab.evaluate((id) => editor.openShared(id), id), true, "opened");
			await next.settle();
			await next.press("Export", "#head");
			await next.until(() => document.querySelector('#export select[aria-label="Quality"]'), "the window", 20000);
			equal(await next.tab.locator('#export select[aria-label="Quality"]').inputValue(), "low", "the quality");
			equal(await next.tab.locator('#export select[aria-label="Loudness"]').count(), 0, "lists for the loudness");
			await next.press("With sound", "#export");
			equal(await next.tab.locator('#export select[aria-label="Loudness"]').inputValue(), "-14", "the loudness");
			await next.tab.locator('#export select[aria-label="Loudness"]').selectOption("");
			await next.tab.locator('#export select[aria-label="Quality"]').selectOption("very_high");
		} finally {
			await next.tab.close();
			await tab.bringToFront();
		}
		// This page has it from before: as it was, for the next one.
		await page.press("Export", "#head");
		await planned();
		await page.press("With sound", "#export");
		await choice("Loudness").selectOption("");
		await choice("Quality").selectOption("very_high");
		await page.key("Escape");
	});

	await check("the timeline goes to another editor as a file, and what stays behind is told", async () => {
		await page.press("Export", "#head");
		const list = tab.locator('#export select[aria-label="Format"]');
		await list.selectOption("premiere");
		equal(await tab.locator("#export .inside select").count(), 1, "lists for such a file");
		const coming = tab.waitForEvent("download", { timeout: 15000 });
		await tab.locator("#export .go").click();
		const file = await coming.catch(async () => {
			throw Error(`no file. It says "${await tab.textContent("#export footer .line")}"`);
		});
		const text = fs.readFileSync(await file.path(), "utf8");
		if (!text.startsWith("<?xml") || !text.includes("colors.mp4")) throw Error(`the file begins with "${text.slice(0, 80)}"`);
		await page.wait(200);
		const said = await tab.locator("#export .texts").innerText();
		if (!said.trim()) throw Error("nothing says what to do next");
		await page.look("handed-over");
		await list.selectOption("mp4");
		equal(await tab.locator("#export .texts").innerText(), "", "what is told of another format");
		await page.key("Escape");
		return `${file.suggestedFilename()}, ${text.length} letters`;
	});

	await check("a cover takes its picture out of the video", async () => {
		await page.seek(3000);
		await page.press("Scenes", "#tabs");
		await page.press("Make a cover", "#bin");
		const hasPicture = () => JSON.parse(editor.projectText()).scenes.slice(1).flatMap(({ tracks }) => [tracks.main, ...tracks.overlay]).flatMap((row) => row.elements).some((one) => one.type === "image");
		await page.until(hasPicture, "a cut with a picture", 15000).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.evaluate(() => document.querySelector("#note")?.textContent)}"`);
		});
		sameColor(await seen("cover", 0.02, 0.02), [0, 255, 0], "the frame at 3 s", 40);
		// The cover is open now. The rest is about the film.
		await page.until(() => /^cover/.test(editor.where().scene), "the cover, opened", 5000);
		await tab.evaluate(() => editor.send({ kind: "openCut", scene: JSON.parse(editor.projectText()).scenes.find(({ isMain }) => isMain).id }));
		await page.wait(300);
	});

	await check("the preview is drawn with fewer pixels, and a frame is saved as a file", async () => {
		const wide = () => tab.evaluate(() => document.getElementById("preview").shadowRoot.querySelector("canvas").width);
		const all = await wide();
		await page.press("Preview", "#bar");
		await page.look("quality");
		await page.press("Quarter", "#menu");
		await page.until((all) => document.getElementById("preview").shadowRoot.querySelector("canvas").width < all / 3, "a smaller canvas", 5000, all);
		equal(await tab.evaluate(() => localStorage.getItem("editor.quality")), "quarter", "what the browser keeps");
		await page.press("Preview", "#bar");
		await page.press("Automatic", "#menu");
		await page.until((all) => document.getElementById("preview").shadowRoot.querySelector("canvas").width === all, "the canvas as before", 5000, all);
		await page.press("Preview", "#bar");
		const download = tab.waitForEvent("download", { timeout: 30000 });
		await page.press("Save frame", "#menu");
		const file = await download;
		const bytes = fs.readFileSync(await file.path());
		equal(bytes.toString("latin1", 1, 4), "PNG", "what the file is");
		return `${file.suggestedFilename()}, ${bytes.readUInt32BE(16)} by ${bytes.readUInt32BE(20)}`;
	});

	await check("the tiles of the effects show what they do", async () => {
		const before = await tab.evaluate(() => editor.projectText());
		await page.press("Effects", "#tabs");
		const start = Date.now();
		await page.until(() => [...document.querySelectorAll('#bin .tile[data-key^="look:"]')].length > 3, "the tiles");
		// Only a tile that is in view gets its picture.
		await tab.locator('#bin .tile[data-key="look:noir"]').scrollIntoViewIfNeeded();
		await page.until(() => !document.querySelector('#bin .tile[data-key="look:noir"] svg.kind'), "the picture of Noir", 40000);
		const first = Date.now() - start;
		const grey = await tab.evaluate(() => {
			const { data } = document.querySelector('#bin .tile[data-key="look:noir"] canvas').getContext("2d").getImageData(10, 10, 1, 1);
			return Math.max(data[0], data[1], data[2]) - Math.min(data[0], data[1], data[2]);
		});
		if (grey > 12) throw Error(`Noir has colors in it: ${grey}`);
		await page.wait(4000);
		const [seen, all] = await tab.evaluate(() => {
			const tiles = [...document.querySelectorAll("#bin .tile")];
			return [tiles.filter((one) => !one.querySelector("svg.kind")).length, tiles.length];
		});
		await page.look("effects");
		await page.press("Transitions", "#tabs").catch(() => {});
		await tab.locator('#bin .tile[data-key^="cut:"]').last().scrollIntoViewIfNeeded();
		await page.wait(5000);
		await page.look("transitions");
		equal(await tab.evaluate(() => editor.projectText()), before, "the project");
		await page.press("Media", "#tabs");
		return `Noir after ${first} ms, ${seen} of ${all} tiles 4 s later`;
	});

	await check("a green screen finds its color, and the tones of the frame stand behind the curves", async () => {
		// Two seconds of red, two of green, two of blue.
		await page.seek(3000);
		await page.click((await page.clip("Colors")).x + 20, FILM);
		await page.press("Effects", "#title");
		const part = (key) => tab.locator(`#settings [data-key^="${key}"]`).first();
		await part("is:green-screen").click();
		await tab.locator('#settings [data-key="has:green-screen"] [role="switch"], #settings [data-key="has:green-screen"][role="switch"]').first().click();
		const color = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0].effects?.[0]?.params.color ?? "");
		const usual = await color();
		await part("findColor:").click();
		await page.until((usual) => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0].effects[0].params.color !== usual, "another color", 10000, usual).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.textContent("#note")}"`);
		});
		const found = await color();
		sameColor(found.match(/[0-9a-f]{2}/gi).map((two) => Number.parseInt(two, 16)), [0, 255, 0], "the color that was found", 40);
		await part("is:curves").click();
		const line = () => tab.getAttribute("#settings .graph .tones", "d");
		await page.until(() => document.querySelector("#settings .graph .tones")?.getAttribute("d"), "the tones", 10000);
		const green = await line();
		await page.look("tones");
		await tab.locator('#settings .channels button').nth(1).click();
		if ((await line()) === green) throw Error("red has the tones of all colors");
		await part("is:curves").click();
		// The switch and the color are one step each.
		for (let i = 0; i < 2; i++) await page.key("Control+z");
		equal(await color(), "", "the effect after undo");
		return found;
	});

	await check("a shape drawn on the picture cuts the film out, its curves too", async () => {
		await page.seek(1000);
		const clip = await page.clip("Colors");
		await page.click(clip.x + 20, clip.y + clip.height / 2);
		await page.press("Effects", "#title");
		await page.press("Draw a mask…", "#settings");
		await tab.locator("#corners.draws").waitFor({ timeout: 8000 });
		const { x, y, width, height } = await tab.locator("#preview").boundingBox();
		const to = (right, down, how) => tab.mouse.move(x + width * right, y + height * down, how);
		for (const [right, down, pullX, pullY] of [[0.3, 0.3], [0.6, 0.3], [0.6, 0.7, 0.5, 0.75]]) {
			await to(right, down);
			await tab.mouse.down();
			if (pullX) await to(pullX, pullY, { steps: 4 });
			await tab.mouse.up();
		}
		await tab.keyboard.press("Enter");
		await tab.locator("#corners:not(.draws)").waitFor({ timeout: 8000 });
		sameColor(await seen("masked", 0.5, 0.45), [255, 0, 0], "inside", 24);
		sameColor(await seen("masked-curve", 0.625, 0.54), [255, 0, 0], "inside the curve, right of the line between its corners", 24);
		sameColor(await seen("masked-out", 0.72, 0.54), [0, 0, 0], "outside", 24);
		await page.look("masked-window");
		await page.key("Control+z");
		sameColor(await seen("unmasked", 0.72, 0.54), [255, 0, 0], "after undo", 24);
		equal(await tab.locator("#corners").count(), 0, "corners after undo");
	});

	await check("a text follows a thing in the video", async () => {
		const other = JSON.parse(JSON.stringify(TALK));
		await steps.make(`${id}-3`, JSON.stringify(other));
		steps.fill(`${id}-3`, [{ id: "v1", name: "thing.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.THING) }]);
		equal(await tab.evaluate((id) => editor.openShared(id), `${id}-3`), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.seek(5000);
		const words = await page.clip("Words");
		await page.click(words.x + 20, words.y + words.height / 2);
		await page.press("Transform", "#title");
		await page.press("Stick to something in the video", "#settings");
		await page.press("Click it in the picture", "#settings");
		const box = await tab.locator("#preview").boundingBox();
		// The thing is 40 pixels wide, and goes 20 pixels a second.
		await page.click(box.x + (box.width * 160) / 320, box.y + (box.height * 140) / 180);
		const text = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements[0]);
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements[0].attachedTo, "the text to follow it", 60000).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.evaluate(() => document.querySelector("#note")?.textContent)}"`);
		});
		await page.look("followed");
		const { keys } = (await text()).animations["transform.positionX"];
		const { width } = await page.report();
		const went = ((keys.at(-1).value - keys[0].value) / width) * 320;
		const long = (keys.at(-1).time - keys[0].time) / S;
		const says = `${went.toFixed(1)} pixels of the video in ${long.toFixed(2)} s, with ${keys.length} keyframes`;
		if (long < 1.8 || Math.abs(went / long - 20) > 0.8) throw Error(`it went ${says}`);
		return says;
	});

	await check("a face stays in the middle after one click on its nose, and one undo takes it back", async () => {
		const [name, talk] = Object.entries(faces).find(([what]) => what.includes(FACE));
		const other = JSON.parse(JSON.stringify(TALK));
		other.settings.canvasSize = { width: 1080, height: 1920 };
		other.scenes[0].tracks.overlay = [];
		await steps.make(`${id}-8`, JSON.stringify(other));
		steps.fill(`${id}-8`, [{ id: "v1", name: "face.mp4", kind: "video", duration: talk.count / FPS, width: W, height: H, audio: 0, bytes: fs.readFileSync(process.env.FACE) }]);
		equal(await tab.evaluate((id) => editor.openShared(id), `${id}-8`), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.seek(1000);
		const clip = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0]);
		const news = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
		/** Clicks a place of the picture, which is as wide as the frame, in points from its middle. */
		const click = async ({ x, y }) => {
			const box = await tab.locator("#preview").boundingBox();
			await page.click(box.x + box.width * (0.5 + x / W), box.y + box.height * 0.5 + (box.width * y) / W);
		};
		const wait = async () => {
			await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[0].animations?.["transform.positionX"], "the face to be followed", 90000).catch(async (error) => {
				throw Error(`${error.message}. The page says "${await news()}"`);
			});
			await page.wait(300);
		};
		const colors = await page.clip("Colors");
		await page.chooseInMenu(colors.x + colors.width / 2, "Follow the face…", colors.y + colors.height / 2);
		equal(await tab.locator("#over").isVisible(), true, "the picture waits for a click");
		await page.look("face-pick");
		await page.key("Escape");
		equal(await tab.locator("#over").isVisible(), false, "after Escape");
		await page.chooseInMenu(colors.x + colors.width / 2, "Follow the face…", colors.y + colors.height / 2);
		const { playhead } = await page.report();
		const nose = talk.way(Math.round((playhead / S) * FPS));
		await click(nose);
		await wait();
		equal((await page.report()).playhead, playhead, "the playhead, which stays");
		const told = await news();
		if (!told.includes("The face isn't seen in")) throw Error(`it doesn't say where the face is gone: "${told}"`);
		const made = await clip();
		const [off, picture] = noseOff(talk, made, 1080, (i) => i < 46 || i >= 150);
		if (off > 14) throw Error(`the nose is ${off.toFixed(1)} pixels off the middle at picture ${picture}`);
		await page.look("face-followed");
		await page.key("Control+z");
		equal((await clip()).animations?.["transform.positionX"], undefined, "the keyframes after one undo");
		equal((await clip()).params["transform.scaleX"] ?? 1, 1, "the size after one undo");
		// The same from the quick tools, in the other language.
		await page.setStyle("plain", "id");
		await page.click(colors.x + 20, colors.y + colors.height / 2);
		await tab.locator('#settings [data-key="moments"]').click();
		await tab.locator('#settings [data-key="moments tool:face"]').click();
		await page.look("face-pick-id");
		await click(nose);
		await wait();
		if (!(await news()).includes("Mukanya tidak terlihat di")) throw Error(`in Indonesian it says "${await news()}"`);
		await page.key("Control+z");
		await page.setStyle("plain", "en");
		return `${name}: at most ${off.toFixed(1)} of 1080 pixels off the middle, with ${made.animations["transform.positionX"].keys.length} keyframes. "${told}"`;
	});

	await check("a box around a thing in the video fills the half below with it, and the rest is above", async () => {
		const other = JSON.parse(JSON.stringify(TALK));
		other.settings.canvasSize = { width: 1080, height: 1920 };
		other.scenes[0].tracks.overlay = [];
		await steps.make(`${id}-5`, JSON.stringify(other));
		steps.fill(`${id}-5`, [{ id: "v1", name: "thing.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.THING) }]);
		equal(await tab.evaluate((id) => editor.openShared(id), `${id}-5`), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.seek(3000);
		const colors = await page.clip("Colors");
		await page.click(colors.x + 20, colors.y + colors.height / 2);
		await page.press("Transform", "#title");
		await page.press("Game and face", "#settings");
		await tab.locator("#halves").waitFor();
		await page.wait(1500);
		await page.look("face-card");
		// At 3 s the thing is from 100 to 140 across, and from 120 to 160 down.
		const { x, y, width, height } = await tab.locator("#halves canvas").boundingBox();
		await page.drag([x + (width * 100) / 320, y + (height * 120) / 180], [x + (width * 140) / 320, y + (height * 160) / 180]);
		await page.press("Done", "#halves");
		await page.wait(1500);
		await page.look("face-done");
		const at = await page.still("face-below", { width: 180, height: 320 });
		sameColor(await at(90, 60), [0, 255, 0], "the middle of the half above", 40);
		const below = new Set();
		for (let x = 10; x < 180; x += 20) for (let y = 175; y < 320; y += 20) below.add((await at(x, y)).map((part) => part >> 6).join());
		if (below.size < 4) throw Error(`${below.size} colors in the half below: ${[...below].join(" ")}`);
		return `${below.size} colors in the half below`;
	});

	await check("a double press opens a file: In, Out and its words say which part goes on the timeline", async () => {
		const other = JSON.parse(JSON.stringify(TALK));
		await steps.make(`${id}-4`, JSON.stringify(other));
		const said = "one two three and here is the green part of it all now blue and the end".split(" ").map((text, i) => ({ text, start: 0.3 + 0.3 * i + (i > 7 ? 0.5 : 0), end: 0.55 + 0.3 * i + (i > 7 ? 0.5 : 0) }));
		steps.fill(`${id}-4`, [
			{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM), words: said },
			{ id: "a1", name: "tone.wav", kind: "audio", duration: 6, bytes: tone() },
		]);
		equal(await tab.evaluate((id) => editor.openShared(id), `${id}-4`), true, "opened");
		await page.settle();
		const tile = (name) => tab.locator(`#bin .tile[aria-label^="${name}"]`);
		const main = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.map(({ trimStart, duration, trimEnd }) => [trimStart, duration, trimEnd].map((ticks) => ticks / 120000)));
		await page.pictures("trim", "#trimmer", async (say) => {
			await page.press("Media", "#tabs");
			await tile("colors.mp4").dblclick();
			await tab.locator("#trimmer-words p").first().waitFor();
			const strip = await tab.locator("#trimmer .strip").boundingBox();
			await page.click(strip.x + strip.width * 0.4, strip.y + 20);
			await page.key("i");
			await page.click(strip.x + strip.width * 0.6, strip.y + 20);
			await page.key("o");
			await page.wait(400);
			if (!(await tab.locator("#trimmer footer").textContent()).includes(say("Add", "Tambah"))) throw Error("no button to add it");
		});
		equal(await tab.locator("#trimmer").isVisible(), false, "the window after Escape");
		// It is where it was left. Two marks at a third and two thirds, by the keys and the numbers.
		await tile("colors.mp4").dblclick();
		await tab.locator("#trimmer").waitFor();
		const seek = async (seconds) => {
			await tab.evaluate((seconds) => (document.querySelector("#trimmer video").currentTime = seconds), seconds);
			await page.wait(200);
		};
		await seek(2.5);
		await page.key("i");
		await seek(3.5);
		await page.key("o");
		await page.press("Add part", "#trimmer");
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length === 2, "the clip", 10000);
		equal(JSON.stringify((await main())[1]), "[2.5,1,2.5]", "before, length and after");
		// From a word to another one.
		const word = (text) => tab.locator("#trimmer-words [data-at]", { hasText: new RegExp(`^${text}$`) }).first();
		const [from, to] = [await word("here").boundingBox(), await word("part").boundingBox()];
		await tab.mouse.move(from.x + 4, from.y + from.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
		await tab.mouse.up();
		await page.look("trim-words");
		await page.key("Enter");
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length === 3, "the clip of the words", 10000);
		const [start, long] = (await main())[2];
		if (Math.abs(start - said[4].start) > 0.02 || Math.abs(start + long - said[8].end) > 0.05) throw Error(`the words are ${said[4].start} to ${said[8].end}, the clip ${start} to ${start + long}`);
		// A sound has no picture.
		await tile("tone.wav").dblclick();
		await page.until(() => document.querySelector("#trimmer h2").textContent === "tone.wav", "the sound", 5000);
		await page.look("trim-sound");
		await page.key("Escape");
		equal(await tab.locator("#trimmer").isVisible(), false, "the window after the last Escape");
		await page.key("Control+z");
		equal((await main()).length, 2, "clips after undo");
	});

	await check("cutting out stands among the effects of a video, people too where the person has a program for that", async () => {
		const { x, y, height } = await page.clip("Colors");
		await page.click(x + 20, y + height / 2);
		await page.press("Effects", "#title");
		await tab.locator("#settings button", { hasText: "Background" }).first().click();
		await tab.locator("#settings button", { hasText: "Cut out people" }).waitFor({ timeout: 10000 });
		await tab.locator("#settings button", { hasText: "Cut out people" }).scrollIntoViewIfNeeded();
		await page.look("cut-out");
		await page.key("Escape");
	});

	await check("another project takes the place of this one", async () => {
		const other = JSON.parse(JSON.stringify(TALK));
		other.scenes[0].tracks.overlay = [];
		other.scenes[0].tracks.main.elements[0].trimStart = 4 * S;
		other.scenes[0].tracks.main.elements[0].duration = 2 * S;
		await steps.make(`${id}-2`, JSON.stringify(other));
		steps.fill(`${id}-2`, [{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) }]);
		equal(await tab.evaluate((id) => editor.openShared(id), `${id}-2`), true, "opened");
		await page.settle();
		await page.click(FILM, RULER);
		await page.key("Home");
		sameColor(await seen("other"), [0, 0, 255], "at the start of the other", 24);
	});

	await check("a 3D model goes on the timeline, is seen, and has settings of its own", async () => {
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles({ name: "crane.glb", mimeType: "model/gltf-binary", buffer: crane() });
		const tile = tab.locator('#bin .tile[aria-label^="crane.glb"]');
		await tile.waitFor({ timeout: 15000 });
		await tile.dblclick();
		await page.until(() => document.querySelector("#model-view:not([hidden]) .picture:not([data-why])"), "the model by itself", 20000);
		await page.press("Add", "#model-view");
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length === 2, "the clip", 20000).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.textContent("#note")}"`);
		});
		await page.seek(4000);
		const colors = new Set();
		await seen("model");
		const at = await page.still("model");
		for (let x = 0; x < WIDE; x += 8) for (let y = 0; y < HIGH; y += 8) colors.add((await at(x, y)).map((part) => part >> 5).join());
		if (colors.size < 4) throw Error(`${colors.size} colors in the picture: ${[...colors].join(" ")}; ${JSON.stringify((await film()).notes)}`);
		await page.press("3D", "#title");
		await page.look("model-settings");
		const names = await tab.locator('#settings [data-key="pick:modelAnimationName"] option').allTextContents();
		if (!names.includes("swing")) throw Error(`its animations: ${names.join()}`);
		// The handle under it turns it to the side, and one undo turns it back.
		const turned = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements[1].params);
		const at3d = await tab.locator('#handles [data-handle="spin"]').boundingBox();
		const [grabX, grabY] = [at3d.x + at3d.width / 2, at3d.y + at3d.height / 2];
		await tab.mouse.move(grabX, grabY);
		await tab.mouse.down();
		await tab.mouse.move(grabX + 80, grabY + 6, { steps: 5 });
		await page.look("model-turns");
		await tab.mouse.up();
		await page.wait(100);
		equal([(await turned()).rotationY, (await turned()).rotationX ?? 0].join(), "40,0", "its turns");
		await page.key("Control+z");
		equal((await turned()).rotationY ?? 0, 0, "after undo");
		await page.key("Control+z");
		return `${colors.size} colors, animations ${names.join()}`;
	});

	await check("a character is posed by its parts, and the picture follows", async () => {
		await page.press("3D", "#tabs");
		await page.seek(2000);
		await tab.locator('#bin .tile[data-key="character:streamer"]').click();
		const count = () => page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.some(({ name }) => name === "Anime streamer"), "the character on the main track, which is free there", 20000);
		await count();
		await page.settle();
		await page.press("3D", "#title");
		await page.press("Parts", "#settings");
		await tab.locator('#pose .limb[data-part="ArmL"]').waitFor({ timeout: 20000 });
		/** How many places of the picture have another color than before. */
		const pixels = async (name) => {
			await seen(name);
			const at = await page.still(name, { width: 640, height: 360 });
			const all = [];
			for (let x = 0; x < 640; x += 5) for (let y = 0; y < 360; y += 5) all.push(await at(x, y));
			return all;
		};
		const before = await pixels("parts-before");
		for (const [part, name, turn] of [["Left arm", "part.ArmL.rotationZ", "120"], ["Head", "part.Head.rotationZ", "18"]]) {
			await tab.locator('#settings select[aria-label="Part"]').selectOption({ label: part });
			const field = tab.locator(`#settings [data-key="${name}"] input[type="text"]`);
			await field.scrollIntoViewIfNeeded();
			await field.click();
			await tab.keyboard.press("Control+a");
			await tab.keyboard.type(turn);
			await tab.keyboard.press("Enter");
			await page.settle();
		}
		const after = await pixels("parts-after");
		const others = before.filter((color, i) => color.some((part, k) => Math.abs(part - after[i][k]) > 24)).length;
		if (others < 60) throw Error(`only ${others} places look different`);
		await page.look("parts-lines");
		const differ = (one, other) => one.filter((color, i) => color.some((part, k) => Math.abs(part - other[i][k]) > 24)).length;
		// An arm is a bone: what is drawn on it has to go too, and to come back.
		await tab.locator('#settings select[aria-label="Part"]').selectOption({ label: "Left arm" });
		const shown = tab.locator('#settings [data-key="part.ArmL.visible"] button.switch');
		await shown.scrollIntoViewIfNeeded();
		await shown.click();
		await page.settle();
		const gone = differ(await pixels("parts-hidden"), after);
		if (gone < 15) throw Error(`without the left arm only ${gone} places look different`);
		await page.key("Control+z");
		await page.settle();
		const back = differ(await pixels("parts-back"), after);
		if (back > 3) throw Error(`with the left arm again ${back} places look different`);
		// The right hand on the head, and gone from it.
		await tab.locator('#settings select[aria-label="Part"]').selectOption({ label: "Right hand" });
		const list = tab.locator('#settings [data-key="hold:HandR"] select');
		await list.scrollIntoViewIfNeeded();
		await list.selectOption({ label: "Head" });
		await page.until(() => editor.projectText().includes("hold.HandR.object"), "the hold", 20000);
		await page.settle();
		const held = differ(await pixels("parts-hold"), after);
		if (held < 15) throw Error(`with the hand on the head only ${held} places look different`);
		await page.key("Control+z");
		// A ready-made motion, in the middle of it, and without it again.
		await tab.locator('#settings [data-key="move:cheer"]').click();
		await page.settle();
		await page.seek(3000);
		const moving = await pixels("motion");
		await tab.locator('#settings [data-key="still"]').click();
		await page.settle();
		const moved = differ(moving, await pixels("motion-off"));
		if (moved < 60) throw Error(`with the motion only ${moved} places look different`);
		for (let i = 0; i < 5; i++) await page.key("Control+z");
		return `of ${before.length} places ${others} look different when posed, ${gone} without an arm, ${held} with a hand that holds, ${moved} in a motion`;
	});

	await check("a folder is opened, a file of it goes on the timeline, gets a name and goes", async () => {
		steps.footage("Footage", { "talk.wav": tone(), "Day 1/walk.mp4": fs.readFileSync(process.env.FILM) });
		await page.press("Media", "#tabs");
		const tile = (name) => tab.locator("#bin .tile", { has: tab.locator(".label", { hasText: name }) }).first();
		const names = () => tab.evaluate(() => [...document.querySelectorAll("#bin .tile .label, #bin .more .label")].map((one) => one.textContent).join());
		const before = await names();
		await page.press("Open folder", "#bin");
		await tile("talk.wav").waitFor();
		await page.look("folders");
		await tile("Day 1").click();
		await tile("walk.mp4").waitFor();
		const count = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length);
		equal(await count(), 1, "clips on the main track");
		await tile("walk.mp4").dblclick();
		await tab.locator("#trimmer").waitFor({ timeout: 20000 });
		await page.press("Add all", "#trimmer");
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length === 2, "the clip", 20000);
		// The file of the project stands over the folder.
		await tile("walk.mp4").click({ button: "right" });
		await page.look("tile-menu");
		await tab.locator("#tile-menu button", { hasText: "Remove" }).click();
		await page.until(() => /still uses/.test(document.querySelector("#note")?.textContent), "why it stays", 5000);
		// The browser writes down that the server refused.
		page.errors = page.errors.filter((text) => !text.includes("422"));
		await tile("walk.mp4").click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Rename" }).click();
		await tab.keyboard.type("evening");
		await tab.keyboard.press("Enter");
		await tile("evening.mp4").waitFor();
		await page.key("Control+z");
		equal(await count(), 1, "clips after undo");
		await tile("evening.mp4").click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Remove" }).click();
		await tile("evening.mp4").waitFor({ state: "detached" });
		await tab.locator("#bin .more", { hasText: "Footage" }).click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Close folder" }).click();
		await tab.locator("#bin .more", { hasText: "Footage" }).waitFor({ state: "detached" });
		equal(await names(), before, "the bin as before");
	});

	await check("the export says what is worth a look, and goes there", async () => {
		await page.press("Export", "#head");
		const rows = () => tab.evaluate(() => [...document.querySelectorAll("#export .looks button")].map((one) => one.textContent).join("; "));
		// By itself the film ends with its last picture, and there is nothing to say of the end.
		await tab.locator("#export .switch", { hasText: "End with the picture" }).waitFor({ timeout: 10000 });
		if ((await rows()).includes("at the end")) throw Error(await rows());
		await page.press("End with the picture", "#export");
		await page.until(() => document.querySelector("#export .looks")?.textContent.includes("at the end"), "what is said of the end", 10000);
		await page.until(() => document.querySelector("#export .looks button"), "what is worth a look", 10000);
		const said = await rows();
		if (!said.includes("0:02.0Nothing shows at the end")) throw Error(said);
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 10000);
		await page.look("look-first");
		await tab.locator("#export .looks button", { hasText: "at the end" }).click();
		await page.wait(200);
		equal((await page.report()).playhead, 2 * S, "the playhead");
		equal(await tab.locator("#export").isVisible(), false, "the window");
		return said;
	});

	await check("the menu of the logo opens the export for another editor, and the next one is a film again", async () => {
		const format = () => tab.locator("#export select").first().inputValue();
		try {
			await page.setStyle("capcut", "en");
			await page.press("Project", "#head");
			await page.press("Continue in Premiere or DaVinci", "#menu");
			await tab.locator("#export[open]").waitFor({ timeout: 5000 });
			equal(await format(), "premiere", "the format");
			await page.key("Escape");
			await page.press("Export", "#head");
			await tab.locator("#export[open]").waitFor({ timeout: 5000 });
			equal(await format(), "mp4", "the format of the next export");
			await page.key("Escape");
		} finally {
			await page.setStyle("plain", "en");
		}
	});

	await check("the captions are saved as .srt and as .vtt, in both languages", async () => {
		const line = (id, start, content) => ({ id, name: content, type: "text", startTime: start * S, duration: S, ...whole, params: { content }, caption: { words: [{ text: content, start: 0, end: 1 }] } });
		await steps.make("lines", JSON.stringify(project("Lines", [scene("s", "Main scene", [track("t1", "Captions", "text", [line("k1", 0, "Good morning"), line("k2", 2, "Off we go")])], track("t2", "Video", "video", []), [], { isMain: true })])));
		equal(await tab.evaluate(() => editor.openShared("lines")), true, "opened");
		await page.settle();
		const button = (name) => tab.locator("#export button", { hasText: name });
		await page.press("Export", "#head");
		const files = [];
		for (const [name, end] of [["Subtitles (SRT)", "srt"], ["Subtitles (VTT)", "vtt"]]) {
			await button(name).waitFor({ timeout: 20000 });
			const coming = tab.waitForEvent("download", { timeout: 15000 });
			await button(name).click();
			const file = await coming.catch(async () => {
				throw Error(`no .${end}. It says "${await tab.textContent("#export footer .line")}"`);
			});
			equal(file.suggestedFilename().split(".").at(-1), end, "what the file is");
			files.push(fs.readFileSync(await file.path(), "utf8"));
		}
		await page.key("Escape");
		const [srt, vtt] = files;
		if (!srt.startsWith("1\n00:00:00,000 --> ") || !srt.includes("Off we go")) throw Error(`the .srt is "${srt}"`);
		if (!vtt.startsWith("WEBVTT\n") || !vtt.includes("00:00:02.000 --> ") || !vtt.includes("Good morning")) throw Error(`the .vtt is "${vtt}"`);
		await page.pictures("subtitles", "#export", async (say) => {
			await page.press(say("Export", "Ekspor"), "#head");
			await button(say("Subtitles (VTT)", "Subtitle (VTT)")).waitFor({ timeout: 20000 });
			await button(say("Subtitles (VTT)", "Subtitle (VTT)")).scrollIntoViewIfNeeded();
		});
	});

	await check("a video that is ready is played, looked through from end to end, and followed by another clip", async () => {
		// Between 1.5 and 3 seconds nothing shows, and from 1.5 on nothing sounds: so it was meant, and the file has it.
		const clip = (id, start, duration, more = {}) => ({ id, name: id, type: "video", mediaId: "v1", startTime: start * S, duration: duration * S, sourceDuration: 6 * S, ...whole, trimEnd: (6 - duration) * S, ...more });
		const sounds = [track("t3", "Tone", "audio", [{ ...clip("k3", 0, 1.5), type: "audio", sourceType: "upload", mediaId: "a1", params: { volume: -20 } }])];
		await steps.make("ready", JSON.stringify(project("Ready", [scene("s", "Main scene", [track("t1", "Over", "video", [clip("k2", 3, 1)])], track("t2", "Video", "video", [clip("k1", 0, 1.5)]), sounds, { isMain: true })])));
		steps.fill("ready", [
			{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
			{ id: "a1", name: "tone.wav", kind: "audio", duration: 6, bytes: tone() },
		]);
		equal(await tab.evaluate(() => editor.openShared("ready")), true, "opened");
		await page.settle();
		await tab.evaluate(() => (window.showSaveFilePicker = undefined));
		await page.press("Export", "#head");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 20000);
		await tab.locator('#export select[aria-label="Size"]').selectOption("540");
		await tab.locator('#export select[aria-label="FPS"]').selectOption("24");
		const usable = tab.locator("#export .switch", { hasText: "Keep my computer usable" });
		await usable.click();
		equal(await usable.getAttribute("aria-checked"), "true", "the switch for breaks");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent) && !document.querySelector("#export .go").disabled, "the plan", 20000);
		const told = tab.waitForEvent("console", { predicate: (message) => /^Export: /.test(message.text()), timeout: 90000 });
		const download = tab.waitForEvent("download", { timeout: 90000 });
		await tab.locator("#export .go").click();
		await download.catch(async () => {
			throw Error(`no file. The dialog says "${await tab.textContent("#export footer .line")}"`);
		});
		const rests = Number(/breaks (\d+)/.exec((await told).text())?.[1]);
		if (!(rests > 50)) throw Error(`${rests} ms of breaks: ${(await told).text()}`);
		equal((await tab.locator("#export .ready button").allTextContents()).join(", "), "Play, Check the video, Export again, Make another clip", "what can be done now");
		equal(await tab.evaluate(() => document.activeElement.textContent), "Play", "where the focus is");
		await page.key("Enter");
		await page.until(() => document.querySelector("#export video")?.currentTime > 0.3, "the video to play", 15000);
		const long = await tab.evaluate(() => {
			const video = document.querySelector("#export video");
			video.pause();
			return [video.videoWidth, video.videoHeight, Math.round(video.duration * 10) / 10].join();
		});
		equal(long, "960,540,4", "the video that plays: its size and its seconds");
		await page.press("Check the video", "#export");
		await page.until(() => document.querySelector("#export footer .line").textContent === "Press one to go there", "the end of the look", 60000);
		const rows = () => tab.locator("#export .looks button").allTextContents().then((all) => all.sort().join("; "));
		const found = await rows();
		if (!/^0:01\.[456]Black, as on the timeline; 0:01\.[456]No sound, as on the timeline$/.test(found)) throw Error(found);
		await page.look("ready");
		const out = await tab.evaluate(() => {
			const box = document.querySelector("#export").getBoundingClientRect();
			return [...document.querySelectorAll("#export button")].filter((one) => one.offsetParent && (one.getBoundingClientRect().right > box.right || one.scrollWidth > one.clientWidth + 1)).map((one) => one.textContent);
		});
		equal(out.join(), "", "buttons that go out");
		await tab.locator("#export .looks button", { hasText: "Black" }).click();
		await page.wait(200);
		equal(await tab.locator("#export").isVisible(), false, "the window after going there");
		const { playhead } = await page.report();
		if (Math.abs(playhead / S - 1.5) > 0.11) throw Error(`the playhead is at ${playhead / S} s`);
		// What else was found is still there, once.
		await page.press("Export", "#head");
		equal(await rows(), found, "what was found, when the window is opened again");
		await page.press("Make another clip", "#export");
		await page.until(() => editor.report().clips === 0, "an empty timeline", 5000).catch(async (error) => {
			throw Error(`${error.message}. The window says "${await tab.textContent("#export footer .line")}", the page "${await tab.textContent("#note")}"`);
		});
		equal(await tab.locator("#export").isVisible(), false, "the window after that");
		await page.look("another-clip");
		equal(await tab.locator("#bin .tile", { hasText: "colors.mp4" }).count(), 1, "the files in the bin");
		await page.key("Control+z");
		equal((await page.report()).clips, 3, "clips after undo");
		return `${rests} ms of breaks; ${found}`;
	});

	await check("the pictures that meet at a cut are beside its row while it rolls", async () => {
		const meets = "meets";
		const piece = (id, name, startTime, trimStart) => ({ id, name, type: "video", mediaId: "v1", startTime, duration: 1.5 * S, sourceDuration: 6 * S, trimStart, trimEnd: 4.5 * S - trimStart, params: {} });
		await steps.make(meets, JSON.stringify(project("Meets", [scene("s", "Main scene", [], track("t2", "Video", "video", [piece("c1", "Red", 0, 0), piece("c2", "Blue", 1.5 * S, 4.4 * S)]), [], { isMain: true })])));
		steps.fill(meets, [{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) }]);
		equal(await tab.evaluate((id) => editor.openShared(id), meets), true, "opened");
		await page.settle();
		await page.readZoom();
		const box = await page.clip("Red");
		const [x, y] = [box.x + box.width - 3, box.y + box.height / 2];
		await tab.keyboard.down("Alt");
		await tab.mouse.move(x, y);
		await tab.mouse.down();
		await tab.mouse.move(x + 6, y, { steps: 3 });
		const colors = () =>
			tab.evaluate(() =>
				[...document.querySelectorAll("#cut-view canvas")]
					.map((canvas) => canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data)
					.map(([r, g, b]) => (r > 180 && g + b < 120 ? "red" : b > 180 && r + g < 120 ? "blue" : g > 180 && r + b < 120 ? "green" : `${r} ${g} ${b}`))
					.join(),
			);
		let now = "";
		for (let i = 0; i < 40 && now !== "red,blue"; i++) {
			await page.wait(200);
			now = await colors();
		}
		equal(now, "red,blue", "the pictures");
		equal((await tab.locator("#cut-view figure span").allInnerTexts()).join("|"), "Clip before|Clip after", "what they are");
		const at = await tab.locator("#cut-view").boundingBox();
		if (at.y + at.height > box.y + 1 && at.y < box.y + box.height) throw Error(`it lies over the row: ${JSON.stringify(at)}`);
		await page.look("cut-view");
		// The blue one has only so much to give: then it stops, and the red one goes on into green on the way.
		await tab.mouse.move(x + box.width * 3, y, { steps: 6 });
		for (let i = 0; i < 40 && now !== "green,blue"; i++) {
			await page.wait(200);
			now = await colors();
		}
		equal(now, "green,blue", "the pictures as far as it goes");
		equal(await tab.locator("#cut-view p").innerText(), "One frame is left of the clip after", "what stops it");
		await page.look("cut-view-end");
		await tab.mouse.up();
		await tab.keyboard.up("Alt");
		equal(await tab.locator("#cut-view").isVisible(), false, "it is gone with the drag");
	});

	await check("the card of a key covers its own news, and no others", async () => {
		const said = await tab.evaluate(async () => {
			const { cutView } = await import("./cut-view.js");
			const show = cutView(document.body);
			const box = document.body.lastElementChild;
			const view = { name: "Roll the cut", place: "", moved: "1 frame later", stops: "", shots: [], x: 200, top: 300, bottom: 340, turn: 1, said: "It stops there" };
			const out = [show(view, "It stops there"), show(view, "Another thing"), show(view, "Another thing"), box.hidden];
			await new Promise((done) => setTimeout(done, 1700));
			out.push(box.hidden, show(view, "Another thing"), show(view, ""), show(view, "It stops there"));
			box.remove();
			return out.join("|");
		});
		equal(said, "|Another thing|Another thing|false|true|Another thing||It stops there", "what is left to say");
	});

	await check("a video that is too short for a longer take stands still on its last picture", async () => {
		const held = "held";
		const takes = JSON.stringify([6, 8].map((length, i) => ({ media: `say-${i + 1}`, length, name: `Voice ${i + 1} · A01` })));
		const line = { id: "l1", name: "Voice 1 · A01", type: "audio", sourceType: "upload", mediaId: "say-1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole, params: { "voice.takes": takes } };
		const shot = { id: "shot", name: "Colors", type: "video", mediaId: "v1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole };
		await steps.make(held, JSON.stringify(project("Held", [scene("s", "Main scene", [], track("t2", "Video", "video", [shot]), [track("t3", "Voice", "audio", [line])], { isMain: true })])));
		steps.fill(held, [{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) }]);
		const call = await steps.tools("A reader");
		const { text } = await call("do", { project: held, ops: [{ do: "sound.choose_take", clip: "l1", take: 2 }] });
		if (!/"still":\[\{"line":"A01","at":6,"long":2\}\]/.test(text)) throw Error(`nobody says which line has it: ${text.slice(0, 400)}`);
		equal(await tab.evaluate((id) => editor.openShared(id), held), true, "opened");
		await page.settle();
		for (const second of [5.9, 6.1, 7, 7.9]) {
			await page.go(second);
			sameColor(await seen(`held-${second}`), [0, 0, 255], `at ${second} s`, 24);
		}
	});

	await page.noErrors();
	await page.close();
}
