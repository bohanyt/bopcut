// Checks the built page in a real browser:
//   node blood/check/run.mjs            every subject
//   node blood/check/run.mjs menu text  only these
//
// A subject is one file in subjects/. Each gets a fresh page, so they can run alone and in any order.
// Everything they use is made here; no files are needed. Pictures go to check/pictures/.
//
//   PART=1/3     only the first of three parts of the subjects, for machines that share the work
//   NO_GPU=1     hides WebGPU from the page, for a computer without a graphics card. The subjects of
//                `DRAWN` below need WebGPU, and only run when they are named
//   FILM         for `film`, `cameras`, `parts`, `motions`, `daily-film`, `stills`, `waved`, `soundwork`, `dropped`, `stored`, `heard-words`, `upright`, `together-film`, `alone`, `kept`, `kept-list`, `visitor`, `firefox`, `shortest`, `weak` and `from-link`: a video of 6 seconds, red, green and blue for 2 seconds each
//   SITE         for `alone`, `kept`, `kept-list` and `visitor`: the folder of app/pack-web.mjs. Without it the
//                files as they lie here, and `visitor` fails. SITE_UNDER is one made with `--under try`
//   BIG          for `large`: a video of about 1 GB and at least 110 seconds
//   SCRATCH      for `seen`: a folder with the media of check/frames/make-media.sh
//   THING        for `film`: the same with a small thing going across it
//   FACE         for `film`: the made-up face that `measure/write-film.mjs` writes
//   CHROME_ARGS  more switches for Chrome, for example for WebGPU without a graphics card
//                (Chrome 159 then gives no picture of a video to WebGPU without `--use-vulkan=swiftshader
//                --enable-unsafe-swiftshader` beside those of blood.yml: the preview stays black)
//   CORE_WASM    the module of `core`, for the server of the steps. Without it the subjects that
//                need a server fail and say so.
//   PORT=3118    the port of the page while the check runs
//   PLAYWRIGHT   where Playwright is, when it is not installed as `playwright-core`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openBrowser } from "./lib/browser.mjs";
import { clear } from "./lib/lasting.mjs";
import { EditorPage } from "./lib/page.mjs";
import { serve } from "./lib/server.mjs";
import { startSteps } from "./lib/steps.mjs";
import { Checks } from "./lib/checks.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, "../web");
const all = fs
	.readdirSync(path.join(here, "subjects"))
	.map((file) => path.basename(file, ".mjs"));
/** Those that need WebGPU. */
const DRAWN = ["film", "cameras", "hearing", "models", "parts", "motions", "phone-film", "daily-film", "stills", "lottie", "waved", "soundwork", "dropped", "stored", "heard-words", "upright", "together-film", "alone", "kept", "kept-list", "visitor", "large", "firefox", "marks", "from-link", "titles", "fonts", "newcomer", "scrub", "away", "shortest", "weak", "seen"];
const asked = process.argv.length > 2 ? process.argv.slice(2) : all.filter((name) => !DRAWN.includes(name));
const [part, parts] = (process.env.PART ?? "1/1").split("/").map(Number);
if (!(part >= 1 && part <= parts)) stop(`PART=${process.env.PART} is not like 1/3`);
const names = asked.filter((_, i) => i % parts === part - 1);
const unknown = names.filter((name) => !all.includes(name));
if (unknown.length)
	stop(`no subject ${unknown.join(", ")}; there is ${all.join(", ")}`);
if (!fs.existsSync(path.join(web, "editor.wasm")))
	stop("web/editor.wasm is not built yet, see web/.gitignore");

const started = Date.now();
const checks = new Checks();
checks.seen = (number) => EditorPage.seen(number);
// The page is at /web/: it finds the server's own files beside it, as on a real server.
const steps = process.env.CORE_WASM
	? await startSteps(process.env.CORE_WASM)
	: null;
const server = await serve(
	path.join(here, ".."),
	Number(process.env.PORT ?? 3118),
	steps?.handle,
	steps?.upgrade,
);
steps?.at(server.address);
// A check that broke off may leave a wait behind, which fails when its browser ends. The other subjects go on.
process.on("unhandledRejection", (error) => {
	checks.failed++;
	console.log(`  FAIL  left behind: ${String(error?.message ?? error).split("\n")[0]}`);
});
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
		const began = Date.now();
		await checks.limit(seconds, async () => {
			const page = await browser.newPage(name);
			await subject(page, (what, run) => checks.run(what, run), { steps });
			await checks.run("no errors in the page", () => page.noErrors());
			await page.close();
		});
		await clear();
		console.log(`  ${name} took ${((Date.now() - began) / 1000).toFixed(1)} s`);
	}
} finally {
	await browser.close();
	await steps?.close();
	server.close();
}
const seconds = ((Date.now() - started) / 1000).toFixed(0);
const result = checks.failed ? `${checks.failed} failed` : "all passed";
console.log(`\n${checks.count} checks, ${result}, ${seconds} s on ${os.cpus().length} × ${os.cpus()[0]?.model.trim()}`);
process.exit(checks.failed ? 1 : 0);

function stop(why) {
	console.log(why);
	process.exit(1);
}
