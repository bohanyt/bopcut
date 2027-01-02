// Throwaway: how long each part of moving the playhead takes, in the page of this tree and in the one before it.
//   PARTS=plain node check/beside/scrub.mjs      with web/ and web-before/
import fs from "node:fs";
import path from "node:path";
import { openBrowser } from "../lib/browser.mjs";
import { makeShort, PARTS, recorder, Scrubber } from "../lib/scrub.mjs";
import { serve } from "../lib/server.mjs";
import { startSteps } from "../lib/steps.mjs";

const steps = await startSteps(process.env.CORE_WASM);
const server = await serve(path.resolve("."), 3118, steps.handle, steps.upgrade);
steps.at(server.address);
await makeShort(steps, "short");
const browser = await openBrowser(`${server.address}web/`, "check/pictures");
const part = process.env.PARTS;
const start = PARTS[part];
const ms = (x) => `${Math.round(x)}`;
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const sums = {};

/** Time with all that a function calls, and its own, out of a profile. */
function told({ nodes, samples, timeDeltas }, per) {
	const byId = new Map(nodes.map((node) => [node.id, node]));
	for (const node of nodes) for (const child of node.children ?? []) byId.get(child).parent = node;
	const nameOf = ({ callFrame: { functionName, url, lineNumber } }) => `${functionName || "(nameless)"} ${url.replace(/^.*\/web(-before)?\//, "")}${functionName ? "" : `:${lineNumber + 1}`}`;
	const [all, own] = [new Map(), new Map()];
	samples.forEach((id, i) => {
		const took = timeDeltas[i] / 1000;
		const met = new Set();
		const node = byId.get(id);
		own.set(nameOf(node), (own.get(nameOf(node)) ?? 0) + took);
		for (let each = node; each; each = each.parent) {
			const name = nameOf(each);
			if (!met.has(name)) all.set(name, (all.get(name) ?? 0) + took);
			met.add(name);
		}
	});
	const list = (map, count) => [...map].filter(([name]) => !/^\((root|idle)\)/.test(name)).sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, took]) => `${(took / per).toFixed(1)} ${name}`).join(" | ");
	console.log(`      with what they call, ms for each step: ${list(all, 46)}`);
	console.log(`      their own: ${list(own, 18)}`);
}

for (const version of ["web-before", "web", "web, half the size"]) {
	const page = await browser.newPage(version, { film: true, project: null, prepare: recorder });
	const { tab } = page;
	await tab.setViewportSize({ width: 1600, height: 900 });
	if (version === "web-before") await page.open(`${server.address}${version}/`, null);
	else if (version !== "web") {
		await tab.evaluate(() => localStorage.setItem("editor.quality", "half"));
		await page.open(`${server.address}web/`, null);
	}
	await tab.evaluate(() => editor.openShared("short"));
	await page.setStyle("capcut", "en");
	await page.settle();
	const hand = new Scrubber(page);
	await hand.start();
	await hand.wire.send("Profiler.enable");
	await hand.wire.send("Profiler.setSamplingInterval", { interval: 400 });
	const size = await tab.evaluate(() => { const { clientWidth, clientHeight } = document.getElementById("preview"); return `${clientWidth}x${clientHeight}`; });
	console.log(`\n##### ${version}, ${part}, preview ${size}`);
	sums[version] = [];
	for (const at of [0.2, 1.7, 3.1]) sums[version].push(await hand.sumAt(start + at));
	const measured = async (what, run, per) => {
		await hand.go(start + 0.5);
		if (per) await hand.wire.send("Profiler.start");
		const seen = await run();
		const profile = per && (await hand.wire.send("Profiler.stop")).profile;
		const lags = seen.lags.filter(Number.isFinite);
		console.log(`   ${what}: ${seen.moved} pictures on, ${seen.during} drawn before the last key and ${seen.all} in all; the time follows its key after ${ms(middle(lags))} ms (most ${ms(Math.max(0, ...lags))}); keys took ${ms(seen.took)}; last place drawn after ${ms(seen.last)}, at rest after ${ms(seen.rest)}; a picture with the card ${ms(middle(seen.each))}`);
		if (profile) told(profile, per);
		return seen;
	};
	await measured("held key, 30", () => hand.hold(30), 30);
	await measured("20 taps", () => hand.taps(20), 20);
	await measured("pulled, 30 moves", () => hand.pull(start + 0.5, start + 3.2), 30);
	for (const at of [3.3, 0.4, 2.2]) await measured(`far, to ${at}`, () => hand.far(start + at), 1);
	for (let i = 0; i < 4; i++) await measured("one press", () => hand.taps(1), i ? 0 : 1);
	await page.look(`${version}-${part}`);
	await page.close();
}
console.log(`\nthe same pictures at rest: ${JSON.stringify(sums["web-before"]) === JSON.stringify(sums.web)} ${JSON.stringify(sums)}`);
await browser.close();
await steps.close();
server.close();
// Only the log of a red job is kept where it can be read: this one measures, and judges nothing.
console.log("RED ON PURPOSE: everything was measured, nothing is wrong");
process.exit(1);
