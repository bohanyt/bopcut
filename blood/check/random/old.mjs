// Projects a round can begin with that were not made up for it: every state of those the first editor saved
// (check/against/samples), and those of `project/samples`, most of them damaged in some way.
import { readdirSync, readFileSync } from "node:fs";
import { unpack } from "../against/pack.mjs";
import { clipsOf } from "./whole.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replaceAll("\r", "");

/**
 * `[{ name, text, isWhole }]`, the last state of each script first, then the damaged ones, then all states before. A
 * file that `isWhole` is saved as it was.
 */
export function oldProjects() {
	const folder = "check/against/samples";
	const scripts = readdirSync(new URL(`../../${folder}`, import.meta.url)).filter((name) => name.endsWith(".json")).map((name) => ({ name: name.slice(0, -5), states: unpack(JSON.parse(read(`${folder}/${name}`))).states.map((state) => JSON.stringify(state)) }));
	const damaged = [...read("project/samples/repair_tests.blood").matchAll(/name: r(#+)"([\s\S]*?)"\1,\s*file: r(#+)"([\s\S]*?)"\3,/g)].map(([, , name, , text]) => ({ name, text }));
	const [, , everything] = /EVERYTHING: str = r(#+)"([\s\S]*?)"\1/.exec(read("project/samples/everything_tests.blood")) ?? [];
	if (scripts.length < 40 || damaged.length < 40 || !everything) throw Error(`of the old projects only ${scripts.length} scripts and ${damaged.length} damaged ones are found`);
	const last = scripts.map(({ name, states }) => ({ name: `${name}:${states.length - 1}`, text: states.at(-1), isWhole: true }));
	const seen = new Set(last.map((one) => one.text));
	const before = scripts.flatMap(({ name, states }) => states.map((text, i) => ({ name: `${name}:${i}`, text, isWhole: true }))).filter(({ text }) => !seen.has(text) && seen.add(text));
	return [...last, { name: "everything", text: everything, isWhole: true }, ...damaged, ...before];
}

/** The files a project's clips play, as the server would tell about them. */
export function filesOf(project) {
	const out = new Map();
	for (const clip of project.scenes.flatMap(clipsOf)) {
		if (typeof clip.mediaId !== "string" || out.has(clip.mediaId)) continue;
		const kind = clip.type === "image" || clip.type === "audio" ? clip.type : "video";
		out.set(clip.mediaId, { id: clip.mediaId, kind, ...(kind === "audio" ? {} : { width: 1280, height: 720 }), ...(kind === "image" ? {} : { length: (clip.sourceDuration ?? 3600000) / 120000 }) });
	}
	return [...out.values()];
}
