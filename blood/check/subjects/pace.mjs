// What an action on one clip costs in a film of two hours: the same as in a short one. Work is counted, not time: how many
// elements the page makes, how many small pictures it draws, how much text of the module and of the server it reads and how
// much it sends. The film of `lib/long-film.mjs` is there twice, once with two hundred clips and once with eight hundred.
import { longFiles, longFilm } from "../lib/long-film.mjs";

export const seconds = 200;
const [SHORT, LONG] = [200, 800];
/** So much more may a long film cost: numbers with more digits, and the longer names of its clips. */
const MORE = 1.05;
const SOME = { made: 6, drawn: 3, read: 600, sent: 60 };
/** Whether two things fall into one frame is chance, and then a list is read once more. Everything is done so often, and the least counts: what grows with the film is there each time. */
const TIMES = 3;

/** Counts in the page, from before its first line. */
function counting() {
	const work = (window.work = { made: 0, drawn: 0, read: 0, sent: 0 });
	const size = (data) => data?.byteLength ?? data?.length ?? data?.size ?? 0;
	const watch = (on, name, count) => {
		const real = on[name];
		on[name] = function (...given) {
			count(...given);
			return real.apply(this, given);
		};
	};
	watch(Document.prototype, "createElement", () => work.made++);
	watch(Document.prototype, "createElementNS", () => work.made++);
	watch(CanvasRenderingContext2D.prototype, "drawImage", () => work.drawn++);
	watch(JSON, "parse", (text) => (work.read += size(text)));
	// Where the person is goes half a second after it changed (pointed.js), so what it is counted with is chance. It names at most fifty clips.
	watch(window, "fetch", (to, how) => (work.sent += String(to?.url ?? to).endsWith("/agent/at") ? 0 : size(how?.body)));
	watch(WebSocket.prototype, "send", (data) => (work.sent += size(data)));
}

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const counted = {};
	let errors = null;

	/** Does everything once in a film of so many clips, and keeps the least that each thing cost so far. */
	async function work(clips) {
		const page = await first.another({ project: null, prepare: counting });
		const { tab } = page;
		// High enough for all tracks.
		await tab.setViewportSize({ width: 1100, height: 1500 });
		const id = `pace-${clips}-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(longFilm(clips)));
		await tab.evaluate(
			async ([id, files]) => {
				await editor.openShared(id);
				editor.addFiles(madeUpFiles(files));
			},
			[id, longFiles(clips)],
		);
		await page.settle();
		await page.go(0);
		for (let i = 0; i < 14; i++) await page.press("Zoom out").catch(() => {});
		// How far out it goes depends on the length of the film. Both are looked at just as near: a shot of 18 seconds is at least 340 points wide.
		const near = () => page.clip("Shot 1").then(({ width }) => width >= 340, () => false);
		for (let i = 0; i < 20 && !(await near()); i++) {
			await page.press("Zoom in");
			await page.settle();
		}
		if (!(await near())) throw Error(`the film of ${clips} clips can't be looked at from near`);
		// The playhead is out of view there, so the next step puts it in the middle, in both.
		await page.go(60);
		for (const step of ["Zoom in", "Zoom out"]) {
			await page.press(step);
			await page.settle();
		}

		const counts = (counted[clips] ??= {});
		const count = async (what, run) => {
			await tab.evaluate(() => Object.keys(work).forEach((name) => (work[name] = 0)));
			await run();
			await page.settled();
			await page.settle();
			const now = await tab.evaluate(() => ({ ...work }));
			for (const name of Object.keys(now)) now[name] = Math.min(now[name], counts[what]?.[name] ?? Infinity);
			counts[what] = now;
		};
		const middle = async (name) => {
			const { x, y, width } = await page.clip(name);
			return [x + Math.min(width, 200) / 2, y + 14];
		};
		const press = async (name) => tab.mouse.click(...(await middle(name)));
		const back = () => tab.keyboard.press("Control+z");

		await count("press a caption", () => press("what she said 30"));
		await count("press a shot", () => press("Shot 5"));
		await count("press another shot", () => press("Shot 4"));
		await count("drag a caption", async () => {
			const [x, y] = await middle("what she said 30");
			await page.drag([x, y], [x + 7, y]);
		});
		await count("take it back", back);
		await count("trim a shot", async () => {
			const { x, width, y } = await page.clip("Shot 4");
			await page.drag([x + width - 3, y + 20], [x + width - 30, y + 20]);
		});
		await count("take the trim back", back);
		await count("cut near the start", () => tab.keyboard.press("s"));
		await count("take the cut back", back);
		await press("Shot 5");
		await count("delete a shot", () => tab.keyboard.press("Delete"));
		await count("take that back", back);
		await press("what she said 30");
		await page.wait(300);
		await tab.evaluate(() => [...document.querySelectorAll("textarea")].find((one) => one.offsetParent).focus());
		await count("type in a caption", () => tab.keyboard.type("so"));
		await count("leave it", () => tab.keyboard.press("Escape"));
		for (const name of ["Text", "Effects", "Media"]) await count(`open ${name}`, () => page.press(name, "#tabs"));
		await count("scroll", async () => {
			await tab.mouse.move(600, 900);
			await tab.mouse.wheel(80, 0);
		});
		errors ??= page.errors[0];
		await page.close();
	}

	await check("everything is done once in a short film and in a long one", async () => {
		for (let i = 0; i < TIMES; i++) await Promise.all([work(SHORT), work(LONG)]);
	});
	for (const [what, short] of Object.entries(counted[SHORT] ?? {}))
		await check(`${what}: no more work in the long film`, () => {
			const long = counted[LONG][what];
			for (const [name, some] of Object.entries(SOME)) if (long[name] > short[name] * MORE + some) throw Error(`${name}: ${short[name]} with ${SHORT} clips, ${long[name]} with ${LONG}`);
			return Object.entries(long).map(([name, n]) => `${name} ${n}`).join(", ");
		});
	await check("no errors in either", () => {
		if (errors) throw Error(errors);
	});
}
