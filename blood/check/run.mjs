// Checks the built page in a real browser:
//   node blood/check/run.mjs            every subject
//   node blood/check/run.mjs menu text  only these
//
// A subject is one file in subjects/. Each gets a fresh page, so they can run alone and in any order.
// Everything they use is made here; no files are needed. Pictures go to check/pictures/.
//
//   NO_GPU=1     hides WebGPU from the page, for a computer without a graphics card
//   CORE_WASM    the module of `core`, for the server of the steps. Without it the subjects that
//                need a server fail and say so.
//   PORT=3118    the port of the page while the check runs
//   PLAYWRIGHT   where Playwright is, when it is not installed as `playwright-core`
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openBrowser } from "./lib/browser.mjs";
import { serve } from "./lib/server.mjs";
import { startSteps } from "./lib/steps.mjs";
import { Checks } from "./lib/checks.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "../web");
const all = fs
	.readdirSync(path.join(here, "subjects"))
	.map((file) => path.basename(file, ".mjs"));
const names = process.argv.length > 2 ? process.argv.slice(2) : all;
const unknown = names.filter((name) => !all.includes(name));
if (unknown.length)
	stop(`no subject ${unknown.join(", ")}; there is ${all.join(", ")}`);
if (!fs.existsSync(path.join(web, "editor.wasm")))
	stop("web/editor.wasm is not built yet, see web/.gitignore");

const started = Date.now();
const checks = new Checks();
// The page is at /web/: it finds the server's own files beside it, as on a real server.
const steps = process.env.CORE_WASM
	? await startSteps(process.env.CORE_WASM)
	: null;
const server = await serve(
	path.join(here, ".."),
	Number(process.env.PORT ?? 3118),
	steps?.handle,
);
steps?.at(server.address);
const browser = await openBrowser(
	`${server.address}web/`,
	path.join(here, "pictures"),
);
try {
	for (const name of names) {
		// A subject that needs longer says so as `seconds`.
		const { default: subject, seconds = 60 } = await import(
			`./subjects/${name}.mjs`
		);
		checks.begin(name);
		await checks.limit(seconds, async () => {
			const page = await browser.newPage(name);
			await subject(page, (what, run) => checks.run(what, run), { steps });
			await checks.run("no errors in the page", () => page.noErrors());
			await page.close();
		});
	}
} finally {
	await browser.close();
	await steps?.close();
	server.close();
}
const seconds = ((Date.now() - started) / 1000).toFixed(0);
const result = checks.failed ? `${checks.failed} failed` : "all passed";
console.log(`\n${checks.count} checks, ${result}, ${seconds} s`);
process.exit(checks.failed ? 1 : 0);

function stop(why) {
	console.log(why);
	process.exit(1);
}
