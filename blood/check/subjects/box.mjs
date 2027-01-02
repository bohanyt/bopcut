// The box that is pulled over the empty part of the timeline, and what is done with what it selected.
import { equal } from "../lib/checks.mjs";
import { FILM, FLOOR, SIDE, SOUND, TITLES } from "../lib/page.mjs";
import { big, clip, manyTracks, NESTED, SAMPLE, simple, track, video } from "../lib/project.mjs";
import { scroll, TURNS } from "./many.mjs";

export const seconds = 150;

/** Runs in the page: from now on counts how long the callbacks of each picture of the screen take, and the time between two. */
function watchFrames() {
	const own = window.requestAnimationFrame;
	const frames = new Map();
	window.requestAnimationFrame = (call) =>
		own((now) => {
			const began = performance.now();
			call(now);
			frames.set(now, (frames.get(now) ?? 0) + performance.now() - began);
		});
	window.framesSeen = () => {
		window.requestAnimationFrame = own;
		const times = [...frames.keys()].sort((a, b) => a - b);
		const sum = (list) => {
			list.sort((a, b) => a - b);
			return [0.5, 0.95, 1].map((part) => list[Math.floor((list.length - 1) * part)]);
		};
		return { count: times.length, work: sum([...frames.values()]), between: sum(times.slice(1).map((time, i) => time - times[i])) };
	};
}
const told = (list) => list.map((ms) => ms.toFixed(1)).join(" / ");

/** Runs in the page: how long the next one of these events keeps it, in `window.kept`. */
function timeNext(kind) {
	let began = 0;
	window.kept = NaN;
	window.addEventListener(kind, () => (began = performance.now()), { capture: true, once: true });
	window.addEventListener(kind, () => (window.kept = performance.now() - began), { once: true });
}

export default async function (page, check) {
	const { tab } = page;
	const report = () => page.report();
	const selected = async () => (await report()).selected;
	const span = async (name) => (await page.clip(name)).says.slice(name.length + 2);
	/** Empty ground between the clips of `SAMPLE`, in the track of the texts and in that of the videos. */
	const [FREE, GAP] = [page.x(3900), page.x(7600)];

	await check("a box selects the clips it touches", async () => {
		const before = await report();
		await page.drag([FREE, TITLES], [GAP, FILM], { drop: false });
		const now = await report();
		equal(`${now.selected} ${now.box}`, "2 1", "selected clips, and the box");
		const pixel = await page.look("pulled");
		// Its line, and its ground over the empty track: bluer than the track.
		const [line, ground] = [await pixel(FREE, TITLES + 24), await pixel(FREE + 30, TITLES + 12)];
		if (!(line[2] > 140 && line[2] > line[0] + 50 && ground[2] > FLOOR[2] + 8 && ground[2] < 110)) throw Error(`the line is ${line} and the ground ${ground}`);
		await tab.mouse.up();
		await page.wait(300);
		const { selected: stay, box, playhead, revision } = await report();
		equal([stay, box, playhead, revision].join(), [2, 0, before.playhead, before.revision].join(), "selected, the box, the time and the steps");
		await page.look("selected");
	});
	await check("what it selected is deleted, moved, copied and joined, each in one step", async () => {
		await page.key("Delete");
		equal((await report()).clips, 8, "clips after Delete");
		await page.key("Control+z");
		equal((await report()).clips, 10, "clips after undo");
		await page.drag([FREE, TITLES], [GAP, FILM]);
		const [x, y] = [page.x(5500), FILM];
		await page.drag([x, y], [x + 400, y], { drop: false });
		const moved = `${await span("Meme")}; ${await span("Stream start")}`;
		await tab.mouse.up();
		await page.wait();
		if (moved.startsWith("0:05.0") || moved.includes("; 0:03.0")) throw Error(`one of them stayed: ${moved}`);
		await page.key("Control+z");
		equal(`${await span("Meme")}; ${await span("Stream start")}`, "0:05.0 to 0:07.2; 0:03.0 to 0:07.2", "after one undo");
		await page.drag([FREE, TITLES], [GAP, FILM]);
		await page.key("Control+c");
		await page.go(20);
		await page.key("Control+v");
		await page.wait(300);
		equal((await report()).clips, 12, "clips after Paste");
		await page.key("Control+z");
		equal((await report()).clips, 10, "clips after undo");
		await page.go(0);
		await page.drag([FREE, TITLES], [GAP, FILM]);
		await page.key("Control+g");
		await page.click(page.x(13000), FILM);
		equal(await selected(), 1, "another clip");
		// A box that touches one of a group has all of it.
		await page.drag([FREE, TITLES], [page.x(5400), TITLES]);
		equal(await selected(), 2, "the group");
		await page.key("Control+z");
	});
	await check("Shift and Ctrl add to what is selected, and Escape gives back what was", async () => {
		await page.click(page.x(1000), FILM);
		for (const key of ["Shift", "Control"]) {
			await tab.keyboard.down(key);
			await page.drag([FREE, TITLES], [page.x(5400), TITLES], { drop: false });
			await tab.keyboard.up(key);
			equal(await selected(), 2, `selected with ${key}`);
			await page.key("Escape");
			equal(await selected(), 1, `selected after Escape, with ${key}`);
			await tab.mouse.move(700, SOUND, { steps: 3 });
			await tab.mouse.up();
			await page.wait();
			equal(await selected(), 1, `selected after letting go, with ${key}`);
		}
		await page.drag([FREE, TITLES], [GAP, SOUND], { drop: false });
		equal(await selected(), 4, "selected without a key");
		await page.key("Escape");
		await tab.mouse.up();
		await page.wait();
		equal(await selected(), 1, "selected after Escape");
		if (!(await page.clip("Opening"))) throw Error("no clip");
	});
	await check("a press on empty ground deselects and takes the playhead there, and a clip still moves", async () => {
		await page.click(page.x(1000), FILM);
		await page.click(GAP, FILM);
		const { selected: none, playhead } = await report();
		equal(none, 0, "selected clips");
		if (Math.abs(playhead / 120 - 7600) > 40) throw Error(`the playhead is at ${playhead / 120} ms`);
		await page.drag([page.x(13000), FILM], [page.x(14000), FILM]);
		equal(await span("Reaction"), "0:12.0 to 0:17.0", "a clip that was dragged");
		await page.key("Control+z");
		await page.openMenu(GAP);
		equal(await tab.evaluate(() => document.getElementById("menu").hidden), false, "the menu of the right button");
		await page.key("Escape");
		await page.go(0);
	});
	await check("a pen pulls a box as the mouse does", async () => {
		const wire = await tab.context().newCDPSession(tab);
		const pen = (type, x, y, buttons) => wire.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "pen" });
		await pen("mouseMoved", FREE, TITLES, 0);
		await pen("mousePressed", FREE, TITLES, 1);
		for (let i = 1; i <= 5; i++) await pen("mouseMoved", FREE + ((GAP - FREE) * i) / 5, TITLES + ((FILM - TITLES) * i) / 5, 1);
		await page.wait();
		await pen("mouseReleased", GAP, FILM, 0);
		await page.wait();
		const now = await report();
		equal(`${now.selected} ${now.box}`, "2 0", "selected clips, and the box");
	});
	await check("the settings show what the selected clips have in common, and the preview a box around each", async () => {
		await page.openProject(SAMPLE);
		await page.go(5.5);
		await page.drag([FREE, TITLES], [GAP, FILM]);
		await page.wait(500);
		await page.look("common");
		const tabs = await tab.evaluate(() => [...document.querySelectorAll("#title button")].map((one) => one.ariaLabel || one.textContent));
		equal(tabs[0], "Transform", "the tab that opens for a text and a video");
		// Sixty shapes at one moment, each on a track of its own.
		const shape = { type: "graphic", definitionId: "rectangle" };
		const params = (i) => ({ params: { fill: "#40a0ff", "transform.scaleX": 0.1, "transform.scaleY": 0.1, "transform.positionX": ((i % 10) - 5) * 150, "transform.positionY": (Math.floor(i / 10) - 3) * 150 } });
		await page.openProject(simple([clip("v", "Film", video("m1"), 0, 3000)], Array.from({ length: 60 }, (_, i) => track(`g${i}`, `Shapes ${i + 1}`, "graphic", [clip(`s${i}`, `Shape ${i + 1}`, shape, 0, 3000, params(i))]))));
		await page.go(1);
		const { x, y, width } = await page.clip("Shape 1");
		await page.drag([x + width + 60, y + 10], [x + width - 20, 700], { drop: false });
		await page.until(() => editor.report().box === 1, "the last track", 15000);
		await tab.mouse.up();
		await page.wait(500);
		await page.look("boxes");
		equal(await selected(), 61, "selected clips");
		const boxes = await tab.locator("#handles polygon.box").count();
		if (boxes < 60) throw Error(`${boxes} boxes in the preview`);
		const going = await tab.evaluate(() => {
			const { scene } = editor.where();
			const began = performance.now();
			for (let i = 1; i <= 5; i++) editor.send({ kind: "go", scene, at: 120000 + i * 4000 });
			return (performance.now() - began) / 5;
		});
		return `${tabs.join(", ")}; ${boxes} boxes, and a move of the playhead with them ${going.toFixed(0)} ms`;
	});
	await check("a setting of all of them skips the locked ones, and goes on from the first where they differ", async () => {
		const square = (id, name, scale) => clip(id, name, { type: "graphic", definitionId: "rectangle" }, 0, 3000, { params: { "transform.scaleX": scale, "transform.scaleY": scale } });
		await page.openProject(simple([], [track("a", "A", "graphic", [square("a1", "First", 0.5)]), track("b", "B", "graphic", [square("b1", "Second", 0.25)]), track("c", "C", "graphic", [square("c1", "Shut", 0.1)], { locked: true })]));
		const { x, y, width } = await page.clip("First");
		await page.drag([x + width + 60, y + 10], [x + width - 20, y + 80]);
		equal(await selected(), 3, "selected clips");
		await page.press("Transform", "#title");
		const field = tab.locator('#settings [data-key="scale"] input[role="spinbutton"]');
		equal(await field.inputValue(), "", "the scale they have in common");
		await field.focus();
		await page.key("ArrowUp");
		await page.wait(300);
		const scales = await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.map(({ elements }) => Math.round(elements[0].params["transform.scaleX"] * 1000) / 1000));
		equal(scales.join(), "0.51,0.51,0.1", "the scales after one step up");
		await page.look("differ");
		await page.key("Control+z");
	});
	await check("it works in an open compound clip", async () => {
		await page.openProject(NESTED);
		const { x, y, width, height } = await page.clip("Intro card");
		await tab.mouse.dblclick(x + width / 2, y + height / 2);
		await page.wait(400);
		equal((await report()).path, 2, "scenes on the way");
		const last = await tab.evaluate(() => {
			const boxes = [...document.querySelectorAll("#access button")].filter((one) => / to \d+:/.test(one.ariaLabel)).map((one) => one.getBoundingClientRect());
			const { right, top, height } = boxes.sort((a, b) => b.right - a.right)[0];
			return [right, top + height / 2];
		});
		await page.drag([last[0] + 30, last[1]], [last[0] - 15, last[1]]);
		equal(await selected(), 1, "selected clips");
	});
	await check("the tracks go along at the edges, sideways and down, while the pointer rests there", async () => {
		await page.openProject(big(3000));
		await page.look("all");
		page.zoom = 1;
		for (; page.zoom < 7; page.zoom++) await page.press("Zoom in");
		await page.settle();
		await page.drag([SIDE + 100, 620], [1080, TITLES], { drop: false });
		await page.wait(700);
		const first = await report();
		await page.wait(700);
		const then = await report();
		if (!(first.scroll > 0 && then.scroll > first.scroll && then.selected > first.selected)) throw Error(`scrolled to ${first.scroll} and ${then.scroll}, ${first.selected} and ${then.selected} clips`);
		await page.look("edge");
		await tab.mouse.up();
		await page.wait();
		const after = await report();
		await page.wait(300);
		equal((await report()).scroll, after.scroll, "scroll after it was let go");
		await page.openProject(manyTracks(20));
		const { x, width, y } = await page.clip("Text clip 2");
		await page.drag([x + width + 300, y + 10], [x + width - 10, 700], { drop: false });
		await page.until(() => editor.report().box === 1, "the last track", 15000);
		const low = await report();
		await page.look("down");
		if (!(low.down > 300 && low.selected > 10)) throw Error(`${low.down} points down, ${low.selected} clips`);
		await page.key("Escape");
		await tab.mouse.up();
		await page.wait();
		equal(await selected(), 0, "selected after Escape");
		return `${((then.scroll - first.scroll) / 120000).toFixed(1)} s in 0.7 s`;
	});
	/** Pulls a box from `from` to `to` in 120 pictures of the screen, and leaves it there. */
	const pull = async (from, to) => {
		await tab.mouse.move(...from);
		await tab.mouse.down();
		await tab.evaluate(watchFrames);
		const [worked] = await page.worked(() => tab.evaluate(async ([from, to]) => {
			const surface = document.getElementById("surface");
			for (let i = 1; i <= 120; i++) {
				await new Promise(requestAnimationFrame);
				// There, back a little, and on, as a hand does.
				const way = (i + 8 * Math.sin(i / 6)) / 120;
				const [clientX, clientY] = from.map((v, k) => v + (to[k] - v) * way);
				surface.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, pointerId: 1, buttons: 1, clientX, clientY }));
			}
			await new Promise(requestAnimationFrame);
		}, [from, to]));
		const seen = await tab.evaluate(() => framesSeen());
		await tab.mouse.move(...to);
		await page.wait();
		return { ...seen, worked: worked / seen.count };
	};
	/** What one picture of it is made of: the message, the frame of the interface, drawing it, and what the page does then. */
	const parts = (to) =>
		tab.evaluate(async ([x, y]) => {
			const { stepAlone, tell } = await import("./bridge.js");
			const { redraw } = await import("./draw/renderer.js");
			const spent = [0, 0, 0, 0];
			const time = async (k, call) => {
				const began = performance.now();
				const got = await call();
				spent[k] += performance.now() - began;
				return got;
			};
			for (let i = 0; i < 20; i++) {
				await new Promise(requestAnimationFrame);
				await time(0, () => void tell({ kind: "lasso", x: x + 20 * (i % 2), y, ms: 0 }));
				const began = performance.now();
				const frame = stepAlone();
				spent[1] += performance.now() - began;
				const then = performance.now();
				redraw(frame, false);
				spent[2] += performance.now() - then;
				await time(3, () => Promise.resolve());
			}
			return ["message", "frame", "drawing", "page"].map((name, k) => `${name} ${(spent[k] / 20).toFixed(1)}`).join(", ");
		}, to);
	const line = (many, { count, work, between, worked }) => `${many} clips, ${count} pictures: the processor ${worked.toFixed(1)} ms for each, work ${told(work)} ms, between them ${told(between)} ms (middle / 95% / worst)`;

	await check("pulled over 500 of 600 clips it stays as fast as the screen", async () => {
		await page.openProject(big(600));
		const to = [SIDE + 60, TITLES];
		const pulled = await pull([SIDE + 700, 620], to);
		const many = await selected();
		await page.look("fast");
		const made = await parts(to);
		await tab.mouse.up();
		if (many < 500) throw Error(`only ${many} clips`);
		const text = `${line(many, pulled)}; ${made}`;
		console.log(`  ${text}`);
		// What the processor did for it: the clock also counts the other programs of a busy computer.
		if (pulled.worked > 16.7) throw Error(text);
		return text;
	});
	await check("with 3,000 clips in view it works too, and what comes after is quick", async () => {
		await page.openProject(big(3000));
		// 1,600 seconds at half a point each: every clip is in view.
		const to = [SIDE + 660, TITLES];
		const pulled = await pull([SIDE + 860, 620], to);
		const many = await selected();
		if (many < 500) throw Error(`only ${many} clips`);
		await page.look("many");
		const made = await parts(to);
		await tab.evaluate(timeNext, "pointerup");
		await tab.mouse.up();
		await page.wait(400);
		equal(await selected(), many, "selected after it was let go");
		const release = await tab.evaluate(() => window.kept);
		const going = await tab.evaluate(() => {
			const { scene } = editor.where();
			const began = performance.now();
			for (let i = 1; i <= 5; i++) editor.send({ kind: "go", scene, at: i * 120000 });
			return (performance.now() - began) / 5;
		});
		await page.wait(300);
		const deleted = await tab.evaluate(async () => {
			const began = performance.now();
			editor.send({ kind: "press", part: "bar", key: "delete" });
			while (editor.report().clips === 3000 && performance.now() - began < 5000) await new Promise(requestAnimationFrame);
			return performance.now() - began;
		});
		await page.wait(300);
		equal((await report()).clips, 3000 - many, "clips after Delete");
		await page.key("Control+z");
		equal((await report()).clips, 3000, "clips after undo");
		// All of them held and moved, as one.
		await page.drag([SIDE + 860, 620], to);
		const [x, y] = [SIDE + 760, FILM];
		await tab.mouse.move(x, y);
		await tab.mouse.down();
		await tab.mouse.move(x + 30, y);
		await tab.evaluate(timeNext, "pointermove");
		await tab.mouse.move(x + 40, y);
		const held = await tab.evaluate(() => window.kept);
		equal(await selected(), many, "held clips");
		await page.key("Escape");
		await tab.mouse.up();
		await page.wait(300);
		const text = `${line(many, pulled)}; ${made}; let go ${release.toFixed(0)} ms, a move of the playhead ${going.toFixed(0)}, Delete ${deleted.toFixed(0)}, a move of all of them ${held.toFixed(0)}`;
		// The same view while it scrolls, with the same clips to draw.
		const [worked, scrolls] = await page.worked(() => tab.evaluate(scroll, [600, FILM]));
		const usual = worked / TURNS;
		console.log(`  ${text}; scrolling there: the processor ${usual.toFixed(1)} ms for each, ${scrolls}`);
		if (pulled.worked > 2 * usual + 10) throw Error(`${text}; scrolling there: ${scrolls}`);
		return text;
	});
	await check("no errors in the tab", () => page.noErrors());
}
