// Cuts made-up films out in Chrome with the models the editor uses, and says how well each mask fits. A mask that is off
// by a pixel, belongs to another picture or misses one fails.
//
//   SCRATCH=<a folder outside the repository> PACKAGES=<node_modules> PLAYWRIGHT=<…> node real.mjs SCENE…
//
// The models are fetched as the server does it (server/models.js), into SCRATCH.
import { modelsHandler } from "../../server/models-http.js";
import { open, scratch, serve, tally } from "../sources/lib.mjs";

const BOX = { what: "box", at: 0.4 };
const SCENES = {
	even: { scene: "one", needs: { media: "even.mp4", kind: "video", what: "characters", from: 0.2, to: 0.8, look: 0.5 } },
	uneven: { scene: "one", begin: 5, needs: { media: "uneven.webm", kind: "video", what: "characters", from: 0, to: 6, look: 5.22 } },
	turned: { scene: "one", needs: { media: "turned.mp4", kind: "video", what: "characters", from: 0, to: 0.5, look: 0.2 } },
	still: { scene: "one", needs: { media: "still.png", kind: "image", what: "characters", look: 0 } },
	two: { scene: "two", needs: { media: "two.mp4", kind: "video", ...BOX, box: [0.16, 0.1, 0.32, 0.88], from: 0.2, to: 0.9, look: 0.4 } },
	cup: { scene: "cup", least: 0.93, needs: { media: "cup.mp4", kind: "video", ...BOX, box: [0.31, 0.3, 0.25, 0.46], from: 0.2, to: 0.9, look: 0.4 } },
	card: { scene: "one", device: "webgpu", only: "card", needs: { media: "turned.mp4", kind: "video", what: "characters", from: 0, to: 0.1, look: 0 } },
};

const models = modelsHandler({ root: scratch });
const { server } = await serve({
	before(request, response) {
		response.setHeader("cross-origin-opener-policy", "same-origin");
		response.setHeader("cross-origin-embedder-policy", "require-corp");
		return models(request, response);
	},
});
const wanted = process.argv.slice(2);
const { chrome, tab, said } = await open("../cutout/real.html", { gpu: wanted.includes("card") });
tab.setDefaultTimeout(0);
const t = tally();
const n = (value, digits = 2) => (value >= 0 ? " " : "") + value.toFixed(digits);
for (const name of wanted.length ? wanted : Object.keys(SCENES)) {
	const { scene, needs, least = 0.95, ...more } = SCENES[name];
	try {
		const got = await tab.evaluate(([scene, needs, more]) => window.check.measured(scene, needs, more), [scene, needs, more]);
		const { look } = got;
		console.log(`${name}: first look after ${look.took} s (${look.alone} s for the picture), the rest in ${got.cut ?? 0} s, ${JSON.stringify(got.stages)}`);
		t.check(look.fit.same > least && Math.abs(look.fit.x) < 1 && Math.abs(look.fit.y) < 1, `${name}, the first look`, `${(100 * look.fit.same).toFixed(1)} % the same, off by ${n(look.fit.x)} ${n(look.fit.y)} px`);
		if (needs.what === "box") t.check(look.drawn === (name === "two"), `${name}, whether it is a drawn character`, String(look.drawn));
		if (more.only) continue;
		for (const one of got.pictures) {
			const fits = one.same > least && Math.abs(one.x) < 1 && Math.abs(one.y) < 1 && Math.abs(one.off ?? 0) < 0.001;
			t.check(fits, `${name}${one.time === undefined ? "" : ` at ${one.time.toFixed(3)}`}`, `${(100 * one.same).toFixed(1)} % the same, off by ${n(one.x)} ${n(one.y)} px, ${one.far} far off${one.off === undefined ? "" : `, ${n(1000 * one.off)} ms, ${one.least} to ${one.most}`}, ${one.size.join(" × ")}`);
		}
		if (got.film !== undefined) t.check(got.film === got.pictures.length && got.film > 2, `${name}, a mask for each picture`, `${got.pictures.length} for ${got.film}, from ${got.from.toFixed(4)} to ${got.to.toFixed(4)}`);
	} catch (error) {
		t.fail(`${name}: ${error.message}`);
	}
}
if (t.failed) console.log(said.slice(-20).join("\n"));
await chrome.close();
server.close();
await models.close();
process.exit(t.failed ? 1 : 0);
