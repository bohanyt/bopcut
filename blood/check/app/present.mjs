// Makes a few projects in the editor before this one, as an agent and a person do, for the check of the takeover:
//   EDITOR=http://127.0.0.1:3111 DATA=<its data folder> node check/app/present.mjs OUT
// OUT gets one of them as a project file. Prints what lies in the data folder.
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tool } from "../against/old.mjs";
import { caption, clip, film, on, sound, text, WORDS } from "../against/kit.mjs";

const { EDITOR = "http://127.0.0.1:3111", DATA } = process.env;
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const FILES = { film: { path: "film.mp4", type: "video", name: "My film: part 1.mp4" }, voice: { path: "voice.wav", type: "audio", name: "voice", words: WORDS }, photo: { path: "photo.png", type: "image", name: "photo.png" } };
const withFiles = (ops) => JSON.parse(JSON.stringify(ops), (key, value) => (key === "asset" && typeof value === "string" ? FILES[value] : value));

async function make(name, ops) {
	const { projectId } = await tool("create_project", { name, shape: "wide", fps: 30, mode: "creating" });
	// Not all or nothing: one thing that this editor takes otherwise must not leave the project empty.
	let said = await tool("submit_draft", { projectId, label: name, ops: withFiles(ops), atomic: false, detail: "full" });
	for (const until = Date.now() + 120_000; said.answered === false && Date.now() < until; ) said = await tool("get_draft_result", { projectId, rev: said.rev, waitSeconds: 20, detail: "full" });
	const results = said.result?.results ?? [];
	console.log(`${name}: ${projectId}, ${results.filter((one) => one.ok !== false && !one.error).length} of ${ops.length} done`);
	for (const one of results) if (one.error) console.log(`  REFUSED ${one.op} ${one.agentId ?? ""}: ${one.error}`);
	if (!results.length) console.log(JSON.stringify(said).slice(0, 1500));
	return projectId;
}

const first = await make("Holiday: the \"first\" day", [
	film("a", 0, 4),
	film("b", 4, 3),
	sound("voice", "voice", 1, 4),
	{ op: "add", track: on("Pictures", "video"), element: clip("photo", "photo", 2, 2) },
	text("title", "Hello there", 0, 3),
	caption("said", 1, 3, WORDS.slice(0, 5).map(({ text: word, start, end }) => [word, start, end])),
	{ op: "set", match: { agentId: "a" }, params: { opacity: 0.5 }, effects: [{ type: "blur", params: { intensity: 10 } }] },
	{ op: "transition", match: { agentId: "b" }, type: "crossfade", duration: 0.5 },
]);
await make("The same film again", [film("only", 0, 5)]);
await make("Nothing in it", [text("title", "Only words", 0, 3)]);

const file = Buffer.from(await (await fetch(`${EDITOR}/api/storage/projects/${first}/file`)).arrayBuffer());
writeFileSync(join(out, "holiday.bopcut"), file);

/** Every file of the data folder, with its length and links; small ones that say something are shown. */
function look(folder, deep = "") {
	for (const one of readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const path = join(folder, one.name);
		if (one.isDirectory()) {
			console.log(`${deep}${one.name}/`);
			look(path, `${deep}  `);
			continue;
		}
		const about = statSync(path, { throwIfNoEntry: false });
		if (!about) continue;
		const { size, nlink } = about;
		console.log(`${deep}${one.name} ${size} bytes, ${nlink} name(s)`);
		if (size < 1 << 20 && /\.jsonl?$/.test(one.name) && one.name !== "project.json") console.log(`${deep}  | ${readFileSync(path, "utf8").slice(0, 1200)}`);
	}
}
console.log(readdirSync(DATA).join("  "));
look(join(DATA, "projects"));
