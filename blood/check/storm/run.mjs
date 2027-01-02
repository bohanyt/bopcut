// A storm over the whole editor: random hands in the page, a second tab and an AI on random projects, and everything that
// can fall down falls down at random: the page, the browser, the server at any byte of a write, the disk, the clock.
//   node check/storm/run.mjs [MINUTES] [SEED]       five minutes, and a seed by chance that is printed
//   node check/storm/run.mjs again FILE [TIMES]     what an earlier run wrote down when it failed
//   node check/storm/run.mjs fewer FILE [MINUTES]   makes that shorter, and writes it there
//   CORE_WASM, REEL_WASM   the modules of the server; the page's is web/editor.wasm
//   PACKAGES               the folder with mediabunny and three, as npm made it
//   PLAYWRIGHT             where Playwright is, when it is not installed as `playwright-core`
//   FALLS=power,twin       only these fall (falls.mjs has their names)
//   PROBE=1                with `again`: what can be undone after each step, and what the page says
//   STEPS=FILE             writes the whole log of a round that fails there
//   PHONE=1                every round on a phone, with a finger; 0 none. Else one of four is
//   CALM=1                 nothing falls and nobody else edits; NO_AI=1, NO_TAB=1 leave out one of them
// After each fall and every few steps: the project opens, has all up to the last second before, page, second tab, server and
// disk have the same to the letter, every undo and redo led exactly to the text that was there (judge.mjs), and no file is
// missing or left over. In the end all is undone and done again by keys. A failure is made again with fewer and fewer steps, and
// what is left is printed and written to check/storm/out/. What happens at the same time falls a little differently each
// time, so a seed gives the same hands, not the same moments.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { seeded } from "../random/seeded.mjs";
import { anyFall, fall } from "./falls.mjs";
import { anyHand, hand } from "./hands.mjs";
import { anyProject, makeFiles } from "./projects.mjs";
import { apart, Fault, later, plain, World } from "./world.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = join(here, "out");
const { CORE_WASM, REEL_WASM, PACKAGES, CALM } = process.env;
const editor = join(here, "../../web/editor.wasm");
for (const [name, path] of Object.entries({ CORE_WASM, REEL_WASM, PACKAGES, "web/editor.wasm": editor }))
	if (!path || !existsSync(path)) {
		console.log(`${name} is not there: see the beginning of check/storm/run.mjs`);
		process.exit(1);
	}
const { anyMessage } = process.env.NO_AI || CALM ? {} : await import("../random/writer.mjs");

/** What the AI does not do here: what asks the internet, makes a film, or begins another project. */
const NOT = /^(media\.(add|link|fetch|search|chat|look|renew|remove)|export\.|sound\.(find|get|speak)|voice|takeover|scenes\.look|model\.(make|find)|habits|review\.restore)/;

// The plan --------------------------------------------------------------------------------------------

/** What is done in one round, from a seed: everything in it is a plain value, so that it can be kept and made shorter. */
function planOf(random, length) {
	const plan = [];
	// Nobody else is there in some: then more can be said of what has to be there.
	const isAlone = random.below(3) === 0;
	const seed = () => random.below(2 ** 31);
	while (plan.length < length) {
		const part = random.below(100);
		if (!CALM && part < 5) plan.push({ fall: anyFall(random), seed: seed() });
		else if (anyMessage && !isAlone && part < 11) for (let n = 1 + random.below(3); n > 0; n -= 1) plan.push({ ai: seed() });
		else if (part < 14) plan.push({ check: true });
		else plan.push({ do: anyHand(random), seed: seed(), ...(random.below(6) === 0 && { tab: 1 }) });
	}
	return process.env.NO_TAB || isAlone ? plan.filter(({ fall, tab }) => fall !== "second" && !tab) : plan;
}

// One round -------------------------------------------------------------------------------------------

const totals = { steps: 0, falls: {}, judged: 0, rounds: 0, ai: 0, back: 0, log: 0 };

/** An AI does something, while the person goes on. */
async function ai(world, seed) {
	const random = seeded(seed);
	const project = JSON.parse(world.judge.now);
	let message;
	do message = anyMessage(random, project, "agent");
	while (NOT.test(message.name));
	world.hadOthers = true;
	const ops = [{ do: message.name, ...message.fields }];
	await fetch(`${world.at}/agent/do?agent=storm`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: world.id, ops }), signal: AbortSignal.timeout(20000) }).then((answer) => answer.text(), () => {});
	totals.ai += 1;
}

/** All the way back by keys, and forth again. */
async function backAndForth(world) {
	const [tab] = world.tabs;
	const many = async (key, what) => {
		let pressed = 0;
		for (; pressed < 60; pressed += 1) {
			const stand = await world.stand(tab);
			if (!stand[what]) break;
			await tab.keyboard.press(key);
			const moved = await tab.waitForFunction(([next, label, what]) => { const now = editor.host().state(); return now.next !== next || (now[what] ?? "") !== label; }, [stand.next, stand[what], what], { timeout: 4000, polling: 15 }).then(() => true, () => false);
			if (moved) continue;
			// Somebody else changed the same, and nothing else is left: that is said.
			if (world.hadOthers && (await world.stand(tab)).note) break;
			throw new Fault(`${what} by the key does nothing`, `"${stand[what]}" stays the next one, the page says "${(await world.stand(tab)).note}"`);
		}
		return pressed;
	};
	await tab.bringToFront();
	await hand(world, { do: "undo", seed: 1, count: 0 });
	// What is undone already is done again first: then the way back is the whole of it.
	await many("Control+y", "redo");
	await world.agree();
	const before = (await world.stand(tab)).text;
	const back = await many("Control+z", "undo");
	await world.agree();
	const forth = await many("Control+y", "redo");
	totals.back += back + forth;
	const after = await world.agree();
	if (world.isAlone && back === forth && plain(after) !== plain(before)) throw new Fault("back and forth is another project", apart(plain(before), plain(after)));
	if (world.isAlone && back !== forth) throw new Fault("what was undone can't all be done again", `${back} undone, ${forth} done again`);
}

let count = 0;
/** Does a plan on a project. Answers null, or what went wrong: `{ fault, at }`. */
async function round(world, text, plan, { tell } = {}) {
	const id = `storm-${++count}`;
	let at = -1;
	let running = [];
	world.hadOthers = false;
	world.marks = [];
	Object.defineProperty(world, "isAlone", { configurable: true, get: () => !world.hadOthers });
	const mark = async () => {
		const [tab] = world.tabs;
		const now = Date.now();
		const look = () => tab.evaluate(() => ({ next: editor.host().next, writer: editor.host().writer }));
		// The last press may just be leading to another page, and while no server is there it stays there.
		const found = await look().catch(() => later(500).then(() => world.comeBack(tab)).then(look).catch((error) => (world.isAway ? null : Promise.reject(error))));
		if (found) world.marks.push({ at: now, ...found });
	};
	const step = async (one) => {
		const said = await hand(world, one);
		await mark();
		totals.steps += 1;
		return said;
	};
	const settled = async () => {
		await Promise.all(running);
		running = [];
		await world.agree();
		world.isRough = false;
		world.errors = [];
	};
	try {
		await world.begin(id, text);
		for (const one of plan) {
			at += 1;
			let said = "";
			if (one.do) said = await step(one);
			else if (one.ai !== undefined) running.push(ai(world, one.ai));
			else if (one.check) await settled();
			else {
				const random = seeded(one.seed + 1);
				totals.falls[one.fall] = (totals.falls[one.fall] ?? 0) + 1;
				await fall(world, one, () => step({ do: anyHand(random), seed: random.below(2 ** 31) }));
				world.marks = [];
				await settled();
			}
			await tell?.(at, one, said);
		}
		at += 1;
		await settled();
		await backAndForth(world);
		totals.judged += world.judge.judged;
		totals.log += world.judge.steps.length;
		totals.rounds += 1;
		return null;
	} catch (error) {
		await Promise.allSettled(running);
		const fault = error instanceof Fault ? error : new Fault("the storm itself stopped", error.stack ?? String(error));
		const [tab] = world.tabs;
		if (process.env.STEPS) writeFileSync(process.env.STEPS, JSON.stringify(world.judge?.steps, null, 1));
		await tab?.screenshot({ path: join(out, `failed-${id}.png`), timeout: 4000 }).catch(() => {});
		return { fault, at, last: world.judge?.steps.slice(-8).map(({ number, id, label, undo, redo }) => `${number} ${id} "${label}"${undo ? ` takes back ${undo}` : ""}${redo ? ` does ${redo} again` : ""}`) };
	}
}

// A world that stands again after whatever happened ------------------------------------------------------

async function stand(world) {
	world.clock = 0;
	world.freeze(false);
	if (world.isMounted) {
		await world.readOnly(false);
		world.fill(false);
	}
	if (!world.server || world.server.isGone) await world.startServer();
	else world.tellServer({ clock: 0, failFor: 0, deaf: 0, killAfter: Number.MAX_SAFE_INTEGER });
	const isAlive = world.chrome && (await Promise.race([world.chrome.pages()[0]?.evaluate(() => 1).catch(() => 0) ?? 1, later(3000)]));
	if (!isAlive) {
		if (world.chrome) await world.killBrowser();
		await world.startBrowser();
	}
	for (const tab of world.tabs.splice(0)) await Promise.race([tab?.close().catch(() => {}), later(3000)]);
}

// Fewer steps --------------------------------------------------------------------------------------------

/** The fewest steps of a plan that still end in the same kind of fault, as far as there is time. */
async function shrunk(world, text, plan, kind, minutes) {
	const until = Date.now() + minutes * 60000;
	const fails = async (less, tries = 1) => {
		for (let n = 0; n < tries; n += 1) {
			await stand(world);
			const got = await round(world, text, less);
			if (got?.fault.kind === kind) return got;
		}
		return null;
	};
	let now = plan;
	let found = await fails(now, 3);
	if (!found) return { plan, fault: null };
	for (let size = Math.ceil(now.length / 2); size >= 1 && Date.now() < until; size = size > 1 ? Math.ceil(size / 2) : 0) {
		for (let at = now.length - size; at > -size && Date.now() < until; at -= size) {
			const less = now.filter((_, i) => i < at || i >= at + size);
			if (less.length === now.length) continue;
			const got = await fails(less, now.length < 12 ? 2 : 1);
			if (got) [now, found] = [less, got];
		}
		if (size === 1) break;
	}
	return { plan: now, ...found };
}

// The run ------------------------------------------------------------------------------------------------

mkdirSync(out, { recursive: true });
const modules = mkdtempSync(join(tmpdir(), "storm-modules-"));
for (const [from, name] of [[CORE_WASM, "core.wasm"], [REEL_WASM, "reel.wasm"], [editor, "editor.wasm"]]) copyFileSync(from, join(modules, name));
const files = join(tmpdir(), "storm-files");
makeFiles(files);
const world = new World({ modules, packages: PACKAGES, files, pictures: out, port: Number(process.env.PORT ?? 4970) });
if (!world.mount()) console.log("No disk of its own can be mounted here: a full disk is only played, and none is read-only.");
const describe = (one) => JSON.stringify(one);
const tellFewer = (less) => {
	console.log(less.fault ? `      made again with ${less.plan.length} steps: ${less.fault.message}` : "      it did not come again with the same steps: it needs a moment that is rare");
	if (less.fault) for (const one of less.plan) console.log(`        ${describe(one)}`);
};
let failed = 0;
// Its disk is not left mounted when somebody stops it.
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void world.end().finally(() => process.exit(1)));
process.on("unhandledRejection", (error) => console.log(`  left behind: ${String(error?.message ?? error).split("\n")[0]}`));
try {
	if (process.argv[2] === "again") {
		const { text, plan, style, isPhone = false } = JSON.parse(readFileSync(process.argv[3], "utf8"));
		Object.assign(world, { style, isPhone });
		for (let n = 0; n < Number(process.argv[4] ?? 1); n += 1) {
			await stand(world);
			const got = await round(world, text, plan, {
				tell: async (at, one, said) => {
					const { next, undo, redo, note } = (process.env.PROBE && (await world.stand().catch(() => null))) || {};
					console.log(`  ${at} ${describe(one)} ${said}${next ? `\n      step ${next} next, undo "${undo}", redo "${redo}"${note && `, the page says "${note}"`}` : ""}`);
				},
			});
			if (got) failed += 1;
			console.log(got ? `FAIL  ${got.fault.kind}: ${got.fault.message}\n${got.last?.map((line) => `      ${line}`).join("\n")}` : "ok");
		}
	} else if (process.argv[2] === "fewer") {
		const { text, plan, style, isPhone = false, kind } = JSON.parse(readFileSync(process.argv[3], "utf8"));
		Object.assign(world, { style, isPhone });
		const less = await shrunk(world, text, plan, kind, Number(process.argv[4] ?? 5));
		if (less.fault) writeFileSync(process.argv[3], JSON.stringify({ kind, why: less.fault.message, style, isPhone, plan: less.plan, text }));
		failed = less.fault ? 1 : 0;
		tellFewer(less);
	} else {
		const minutes = Number(process.argv[2] ?? 5);
		const seed = Number(process.argv[3] ?? Math.floor(Math.random() * 1e9));
		console.log(`seed ${seed}, ${minutes} minutes`);
		const until = Date.now() + minutes * 60000;
		const random = seeded(seed);
		const seen = new Set();
		for (let n = 1; Date.now() < until; n += 1) {
			const own = seeded(random.below(2 ** 31));
			const { kind, text } = anyProject(own);
			const style = own.pick(["plain", "capcut"]);
			// With more time some are long: the text is stored many times then, and a page lets go of what it did first.
			const plan = planOf(own, minutes >= 10 && own.below(4) === 0 ? 500 + own.below(400) : 40 + own.below(160));
			const isPhone = process.env.PHONE ? process.env.PHONE === "1" : own.below(4) === 0;
			if ((world.style !== style || world.isPhone !== isPhone) && world.chrome) await world.killBrowser().then(() => rmSync(world.profile, { recursive: true, force: true })).then(() => (world.chrome = null));
			Object.assign(world, { style, isPhone });
			await stand(world);
			const began = Date.now();
			const got = await round(world, text, plan, { tell: process.env.LOUD && ((at, one, said) => console.log(`  ${at} ${describe(one)} ${said}`)) });
			console.log(`${got ? "FAIL" : "ok  "}  round ${n}: ${kind} in the style ${style}${isPhone ? " on a phone" : ""}, ${plan.length} steps, ${((Date.now() - began) / 1000).toFixed(0)} s`);
			if (!got) continue;
			failed += 1;
			console.log(`      after step ${got.at}: ${got.fault.kind}: ${got.fault.message}`);
			for (const line of got.last ?? []) console.log(`      ${line}`);
			const name = join(out, `${seed}-${n}.json`);
			const keep = (plan) => writeFileSync(name, JSON.stringify({ kind: got.fault.kind, why: got.fault.message, style, isPhone, plan, text }));
			keep(plan.slice(0, got.at + 1));
			if (!seen.has(got.fault.kind) && !process.env.NO_SHRINK) {
				seen.add(got.fault.kind);
				const less = await shrunk(world, text, plan.slice(0, got.at + 1), got.fault.kind, Number(process.env.SHRINK ?? 5));
				if (less.fault) keep(less.plan);
				tellFewer(less);
			}
			console.log(`      node check/storm/run.mjs again ${name}`);
		}
		console.log(`\n${totals.rounds} rounds whole, ${failed} failed; ${totals.steps} things by mouse and keys, ${totals.ai} by an AI, ${totals.log} steps in the logs, ${totals.judged} undos and redos led to the very text that was there, ${totals.back} of the last way back and forth; falls: ${Object.entries(totals.falls).map(([name, n]) => `${n} ${name}`).join(", ") || "none"}`);
	}
} finally {
	await world.end();
	rmSync(modules, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
