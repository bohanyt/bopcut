// Whose memory it is that the process of a page gains when a film with a long sound is opened, played and closed
// again and again. The same sound, the same number of rounds, each way in a browser of its own: the browser alone,
// and the readers of `web/sources`, as they are and asking for "all that follows" as the file reader does by itself.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node process-run.mjs

import fs from "node:fs";
import path from "node:path";
import { memoryOf, open, root, serve, tally } from "./lib.mjs";
import { files, project } from "./projects.mjs";

const ROUNDS = 60;
const HALF = 512 * 1024;
const t = tally();
let isOpenEnded = false;
const { server } = await serve({
	before: (request, response) => {
		if (!isOpenEnded || request.url !== "/web/sources/files.js") return false;
		const own = fs.readFileSync(path.join(root, "web/sources/files.js"), "utf8");
		const other = own.replace(/\t*headers\.set\("Range".*\n/, "");
		if (other === own) t.fail("the line that ends a request was not found");
		response.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }).end(other);
		return true;
	},
});

const film = { text: project(), files };
const mute = { text: project({ audio: [] }), files };
const ways = {
	"browser: all that follows, left after half a megabyte": ["bare", { name: "long.wav", enough: HALF }],
	"browser: all of it, read to the end": ["bare", { name: "long.wav" }],
	"browser: half a megabyte, read to the end": ["bare", { name: "long.wav", end: HALF - 1 }],
	"film, requests without an end": ["rounds", film, true],
	"film, requests that end": ["rounds", film],
	"film without its sound": ["rounds", mute],
};
const grown = {};
for (const [name, [what, x, open]] of Object.entries(ways)) {
	try {
		isOpenEnded = !!open;
		const { chrome, tab } = await start();
		// The first rounds load what every page needs once.
		await tab.evaluate(([w, y]) => window.check[w](y), [what, { ...x, times: 5 }]);
		const pages = [(await memoryOf(tab, { purged: true })).page];
		for (let i = 0; i < 3; i++) {
			await tab.evaluate(([w, y]) => window.check[w](y), [what, { ...x, times: ROUNDS / 3 }]);
			pages.push((await memoryOf(tab, { purged: true })).page);
		}
		await chrome.close();
		grown[name] = (pages[3] - pages[0]) / ROUNDS;
		console.log(`       ${name}: ${pages.join(", ")} MB, ${grown[name].toFixed(2)} MB a round`);
	} catch (e) {
		t.fail(`${name}: ${String(e?.stack ?? e).slice(0, 500)}`);
	}
}
function start() {
	return open("keeps.html", { gpu: true });
}
const [own, still] = [grown["film, requests that end"], grown["film without its sound"]];
if (process.platform === "linux") t.check(own - still < 0.5, "a film with a long sound adds next to nothing to the process that one without it does not", `${own?.toFixed(2)} and ${still?.toFixed(2)} MB a round`);
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
