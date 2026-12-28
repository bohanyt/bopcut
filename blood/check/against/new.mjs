// Does the recorded actions with the messages of the new editor, and compares what the projects mean:
//   CORE_WASM=core.wasm node new.mjs FOLDER [OUT]
// Each action starts from the first editor's own project before it, so a difference belongs to that action.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeHost } from "../../web/host/tests/setup.mjs";
import { allowed } from "./allowed.mjs";
import { loadWants } from "../../server/wants.js";
import { noteId } from "./old.mjs";
import { differences, meaning } from "./meaning.mjs";
import { unpack } from "./pack.mjs";
import { scripts } from "./scripts.mjs";

const [folder, out] = process.argv.slice(2);
const names = new Set(readdirSync(folder).filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)));
const count = { equal: 0, allowed: 0, open: 0, different: 0, refused: 0, waiting: 0, unrecorded: 0, opened: 0 };
const used = new Set();
const lines = [];
const tell = (line) => {
	console.log(line);
	lines.push(line);
};
const show = (value) => (value === undefined ? "nothing" : JSON.stringify(value)).slice(0, 160);

const tracksOf = (project) => {
	const { overlay, main, audio } = (project.scenes.find((s) => s.isMain) ?? project.scenes[0]).tracks;
	return [...overlay, main, ...audio].map((track) => ({ ...track, name: track === main ? "Main" : track.name }));
};

/** What the server gives with a message of a package that asks for it (wants.txt). */
const wants = loadWants();
const PIXELS = { film: [1280, 720], second: [1280, 720], tracks: [1280, 720], photo: [800, 600], tall: [600, 900] };
const given = (name, files) => {
	const asked = wants.of(name);
	return {
		...(asked.has("now") && { now: "2026-01-02T03:04:05.000Z" }),
		...(asked.has("files") && { files: Object.entries(files).filter(([one]) => PIXELS[one]).map(([one, id]) => ({ id, width: PIXELS[one][0], height: PIXELS[one][1] })) }),
	};
};

/** What an interface adds for a person: without it a message comes from an agent, which leaves alone what a person set. */
const asPerson = (name) => (/^(sound|scenes)\./.test(name) ? { by: "person" } : { person: true });

/** "@take", "@Main:2", "@#Main", "@file:film" and "@still:take~freeze" as the ids they stand for. */
function resolve(value, project, { files, after }) {
	if (Array.isArray(value)) return value.map((one) => resolve(one, project, { files, after }));
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, project, { files, after })]));
	if (typeof value !== "string" || !value.startsWith("@")) return value;
	const name = value.slice(1);
	const clips = (p) => tracksOf(p).flatMap((t) => t.elements);
	if (name.startsWith("file:")) return files[name.slice(5)];
	if (name.startsWith("note:")) return noteId(project, name.slice(5));
	if (name.startsWith("still:")) return clips(after).find((c) => c.agentId === name.slice(6))?.mediaId;
	if (name.startsWith("#")) return tracksOf(project).find((t) => t.name === name.slice(1))?.id;
	const [track, place] = name.split(":");
	if (place) return [...(tracksOf(project).find((t) => t.name === track)?.elements ?? [])].sort((a, b) => a.startTime - b.startTime)[place - 1]?.id;
	return clips(project).find((c) => c.agentId === name)?.id ?? `no ${name}`;
}

const fits = (wanted, name) => !wanted || (wanted instanceof RegExp ? wanted.test(name) : [wanted].flat().includes(name));
const entryFor = (script, action, one) => {
	const entry = allowed.find((a) => fits(a.script, script) && fits(a.action, action) && a.at.test(one.at) && (!a.when || a.when(one)));
	if (entry) used.add(entry);
	return entry;
};

const compare = (script, action, old, now) => sorted(script, action, differences(meaning(old), meaning(now)));

/** The answers to a question, by what counts in them. */
const answered = (script, action, old, now) =>
	sorted(script, action.name, action.told(old, now).filter(([, a, b]) => JSON.stringify(a) !== JSON.stringify(b)).map(([what, a, b]) => ({ at: `/${what}`, old: a, now: b })));

function sorted(script, action, all) {
	const left = [];
	const reasons = new Set();
	let open = false;
	for (const one of all) {
		const entry = entryFor(script, action, one);
		if (!entry) left.push(one);
		else reasons.add(entry.open ? `OPEN for ${entry.open}: ${entry.why}` : entry.why);
		open ||= !!entry?.open;
	}
	return { left, reasons, open };
}

function print(name, left) {
	for (const { at, old, now } of left.slice(0, 14)) tell(`     ${at}: ${show(old)} -> ${show(now)}`);
	if (left.length > 14) tell(`     and ${left.length - 14} more`);
}

for (const script of scripts) {
	if (!names.has(script.name)) continue;
	const { states, said, files, answers: told = {} } = unpack(JSON.parse(readFileSync(join(folder, `${script.name}.json`), "utf8")));
	const host = makeHost();
	const open = (text) => {
		const opened = host.open(text, { as: "writer", writer: "agent" });
		if (!opened.ok) throw Error(`${script.name}: the module does not open the project: ${opened.why}`);
	};
	const saved = () => {
		const { text } = host.save();
		return JSON.parse(typeof text === "string" ? text : new TextDecoder().decode(text));
	};
	script.actions.forEach((action, i) => {
		const name = `${script.name} / ${action.name}`;
		const [before, after] = [states[i], states[i + 1]];
		const no = said[i + 1];
		if (!after || (no && !action.no)) {
			count.unrecorded += 1;
			tell(`-    ${name}: the first editor refused it: ${no ?? "it stopped"}`);
			return;
		}
		open(JSON.stringify(before));
		const kept = compare(script.name, "(open)", before, saved());
		if (kept.left.length) {
			count.different += 1;
			tell(`OPEN ${name}: opening and saving the project before it changes it`);
			print(name, kept.left);
		} else count.opened += 1;
		if (action.setup) return;
		const answers = [];
		let refused = null;
		let messages = action.new;
		if (typeof messages === "function") {
			try {
				messages = [messages({ before, after, files, answer: told[i + 1] })].flat();
			} catch (error) {
				count.unrecorded += 1;
				tell(`-    ${name}: the first editor did something else than the script says: ${error.message}`);
				return;
			}
		}
		for (const message of messages) {
			const { do: message_name, ...fields } = resolve(message, saved(), { files, after });
			const answer = host.message(message_name, { ...given(message_name, files), ...(action.person && asPerson(message_name)), ...fields });
			answers.push(answer);
			if (!answer.ok) {
				refused = `${message_name} ${JSON.stringify(fields).slice(0, 200)}: ${answer.why}`;
				break;
			}
		}
		if (action.no && !/knows no/.test(refused ?? "")) {
			const entry = no && !refused && entryFor(script.name, action.name, { at: "/yes" });
			if (entry) {
				count[entry.open ? "open" : "allowed"] += 1;
				tell(`${entry.open ? "open " : "ok * "}${name}: ${entry.open ? `OPEN for ${entry.open}: ` : ""}${entry.why}`);
				return;
			}
			count[refused && no ? "equal" : "different"] += 1;
			tell(`${refused && no ? "ok   " : "DIFF "}${name}: ${no ? "no" : "yes"} -> ${refused ? "no" : "yes"} (${no ?? ""} | ${refused ?? ""})`.slice(0, 420));
			return;
		}
		if (refused) {
			const waits = action.host && /no message|knows no/.test(refused);
			const entry = entryFor(script.name, action.name, { at: "/refused", now: refused });
			count[waits ? "waiting" : entry?.open ? "open" : entry ? "allowed" : "refused"] += 1;
			tell(`${waits ? "wait" : entry?.open ? "open" : entry ? "ok * " : "NO  "} ${name}: ${entry?.open ? `OPEN for ${entry.open}: ` : ""}${entry ? `${entry.why} | ` : ""}${refused}`);
			return;
		}
		const now = saved();
		const { left, reasons, open: waits } = action.told ? answered(script.name, action, told[i + 1], answers) : compare(script.name, action.name, after, now);
		if (left.length) {
			count.different += 1;
			tell(`DIFF ${name}`);
			print(name, left);
			if (out) {
				mkdirSync(out, { recursive: true });
				writeFileSync(join(out, `${script.name}-${i + 1}.json`), JSON.stringify({ name, answers, differences: left, old: meaning(after), now: meaning(now) }, null, "\t"));
			}
		} else {
			count[waits ? "open" : reasons.size ? "allowed" : "equal"] += 1;
			tell(`${waits ? "open " : reasons.size ? "ok * " : "ok   "}${name}${reasons.size ? `: ${[...reasons].join("; ")}` : ""}`);
		}
	});
	host.dispose();
}

for (const entry of allowed) if (!used.has(entry)) tell(`     not needed: ${entry.at} (${entry.why})`);
tell(Object.entries(count).map(([name, n]) => `${n} ${name}`).join(", "));
if (out) {
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, "told.txt"), `${lines.join("\n")}\n`);
}
process.exit(count.different || count.refused || count.unrecorded ? 1 : 0);
