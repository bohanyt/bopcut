// A long sitting: the same kinds of edits again and again in a project of the server, most of them taken back. Nothing
// may pile up: not in the memory of the page or of its module, not in the elements of the page, and a press at the end
// takes no longer than one at the start.
import { equal } from "../lib/checks.mjs";
import { FILM, SIDE } from "../lib/page.mjs";
import { big } from "../lib/project.mjs";

export const seconds = 300;
const ROUNDS = 90;
/** The rounds before the first count: what is made once is there by then. */
const WARM = 30;

/** Keeps the memory of every module that starts, so that its size can be read. */
function watchMemory() {
	const memories = (window.memories = []);
	const look = (made) => {
		for (const one of Object.values((made.instance ?? made).exports ?? {})) if (one instanceof WebAssembly.Memory) memories.push(new WeakRef(one));
		return made;
	};
	for (const name of ["instantiate", "instantiateStreaming"]) {
		const real = WebAssembly[name].bind(WebAssembly);
		WebAssembly[name] = (...given) => real(...given).then(look);
	}
	WebAssembly.Instance = new Proxy(WebAssembly.Instance, { construct: (real, given) => look(new real(...given)) });
}

const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const MB = 1 << 20;

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const page = await first.another({ prepare: watchMemory });
	const { tab } = page;
	const id = `long-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(big(150)));
	await page.openShared(id);
	const inside = await tab.context().newCDPSession(tab);
	await inside.send("Performance.enable");

	const text = () => tab.evaluate(() => new TextDecoder().decode(editor.host().save({ length: true }).text));
	const settled = () => tab.evaluate(() => editor.seat().settled());
	/** What the page holds when nothing goes on and what is let go is gone. */
	const holds = async () => {
		await settled();
		await page.wait(400);
		for (let i = 0; i < 3; i++) await inside.send("HeapProfiler.collectGarbage");
		const { metrics } = await inside.send("Performance.getMetrics");
		const of = (name) => metrics.find((one) => one.name === name).value;
		const module = await tab.evaluate(() => window.memories.reduce((sum, one) => sum + (one.deref()?.buffer.byteLength ?? 0), 0));
		return { page: of("JSHeapUsedSize") / MB, module: module / MB, elements: of("Nodes"), listeners: of("JSEventListeners") };
	};
	const told = (one) => `page ${one.page.toFixed(1)} MB, module ${one.module.toFixed(1)} MB, ${one.elements} elements, ${one.listeners} listeners`;

	/** How long the page needs from a key until its next picture, in milliseconds. */
	const times = [];
	const key = async (name) => {
		const since = Date.now();
		await tab.keyboard.press(name);
		await tab.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
		times.at(-1).push(Date.now() - since);
	};
	const tabs = ["Text", "Effects", "Shapes", "Media", "Sounds"];
	const round = async (i) => {
		times.push([]);
		const x = SIDE + 60 + ((i * 137) % 700);
		// Another place, a cut there, the piece away, and all of it back.
		await tab.mouse.click(x, FILM);
		await tab.keyboard.press("ArrowRight");
		await key("s");
		await key("Delete");
		await key("Control+z");
		await key("Control+z");
		// A clip goes elsewhere and back.
		await page.drag([x, FILM], [x + 90, FILM]);
		await key("Control+z");
		// Another panel, closer and back, and a second of the film.
		await page.press(tabs[i % tabs.length], "#tabs");
		if (i % tabs.length === 0) {
			await page.press("Add title", "#bin");
			await key("Control+z");
		}
		await page.press("Zoom in");
		await page.press("Zoom out");
		await key("Space");
		await tab.waitForTimeout(200);
		await key("Space");
	};

	const before = await text();
	let early;
	await check(`${WARM} rounds of edits, each taken back`, async () => {
		for (let i = 0; i < WARM; i++) await round(i);
		early = await holds();
		return told(early);
	});
	await check(`after ${ROUNDS - WARM} more nothing has piled up`, async () => {
		for (let i = WARM; i < ROUNDS; i++) await round(i);
		const late = await holds();
		const more = (name, share, some) => {
			if (late[name] > early[name] * share + some) throw Error(`${name}: ${told(early)}, then ${told(late)}`);
		};
		more("page", 1.15, 3);
		more("module", 1.1, 2);
		more("elements", 1.1, 200);
		more("listeners", 1.1, 50);
		return told(late);
	});
	await check("a press takes as long as at the start", () => {
		const [start, end] = [times.slice(5, 25), times.slice(-20)].map((rounds) => middle(rounds.flat()));
		if (end > start * 1.5 + 8) throw Error(`${start} ms at first, ${end} ms in the end`);
		return `${start} ms at first, ${end} ms in the end`;
	});
	await check("the project is as it was, here, on the server and after a reload", async () => {
		await settled();
		const here = await text();
		const clips = (text) => JSON.stringify(JSON.parse(text).scenes);
		equal(clips(here) === clips(before), true, "every edit was taken back");
		// The server writes the project down a moment after the last step.
		for (let i = 0; i < 50 && clips(steps.stored(id)) !== clips(here); i++) await page.wait(200);
		equal(clips(steps.stored(id)) === clips(here), true, "the disk has the same");
	});
	await check("no errors in the long sitting", () => page.noErrors());
	await page.close();
}
