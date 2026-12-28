// Whose memory it is that the process of a page gains when a film with a long sound is opened, played and closed
// again and again: the browser alone makes the very requests the film made, as often, in a process of its own.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node process-run.mjs

import { memoryOf, open, serve, tally } from "./lib.mjs";
import { files, project } from "./projects.mjs";

const ROUNDS = 240;
const t = tally();
let requests = null;
const { server } = await serve({
	before: (request) => {
		if (request.url.startsWith("/scratch/media/")) requests?.push([request.url, request.headers.range ?? null]);
		return false;
	},
});

const grown = {};
async function measure(name, what, x) {
	const { chrome, tab } = await open("keeps.html", { gpu: true });
	const run = (times, more = x()) => tab.evaluate(([w, y]) => window.check[w](y), [what, { ...more, times }]);
	// The first rounds load what every page needs once; one more shows what a round asks for.
	await run(5);
	requests ??= [];
	const count = requests.length;
	await run(1);
	const asked = requests.slice(count);
	const looks = [await memoryOf(tab, { purged: true })];
	for (let i = 0; i < 6; i++) {
		await run(ROUNDS / 6);
		looks.push(await memoryOf(tab, { purged: true }));
	}
	await chrome.close();
	const of = (kind) => looks.map((one) => one[kind]).join(", ");
	grown[name] = looks.at(-1).page - looks[0].page;
	console.log(`       ${name}, each ${ROUNDS / 6} rounds: ${of("page")} MB; its own ${of("own")}; shared with others ${of("shared")}`);
	return asked;
}
const asked = await measure("the film", "rounds", () => ({ text: project(), files }));
console.log(`       a round asks for ${JSON.stringify(asked)}`);
await measure("the browser alone, the same requests", "bare", () => ({ requests: asked }));
const [film, bare] = Object.values(grown);
if (process.platform === "linux") t.check(film < bare * 1.3 + 15, "the process of a page gains no more by films than the browser alone does by the same requests", `${film} and ${bare} MB in ${ROUNDS} rounds`);
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
