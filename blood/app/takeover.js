#!/usr/bin/env node
// Copies projects of the editor before this one into this one:
//
//   node app/takeover.js --from FOLDER                    looks, writes nothing, and says of each project what comes
//                                                         along and what would be lost or changed
//   node app/takeover.js --from FOLDER --do ID ID …       copies these; --do all copies each that is not here yet
//   node app/takeover.js --from FOLDER --again ID ID …    the same, and one that was copied before and changed there since
//                                                         comes as a second project, with the time in its name; the one
//                                                         here stays as it is. --again all does it for all of them
//   --data FOLDER    the data folder of this editor, as app.js takes it
//   --copy           copies the files of the projects; without it they get a second name, which takes no room
//   --use            leaves the files where they are and uses them there
//   --rules FOLDER   where else a PREFERENCES.md lies, what you wrote for agents, or a folder "fonts"; can be given
//                    several times
//   --core FILE      the module of the editor; without it the one of this folder
//   --help           this
//
// FOLDER is the data folder of the other editor, the one with "projects" in it. Nothing in it is written: it goes on
// working as before, and the two editors never write one file.
// Its PREFERENCES.md become rules of yours, a line each: those in FOLDER, and in the folders AGENT_PREFS and
// AGENT_WORKSPACE when they are set. The same text again adds nothing. Your own fonts are looked for in "fonts" of the
// same folders, and those a project uses come along with it, as does its script from "scripts" there. One that is not
// there is fetched from Google Fonts when the project is copied, which hears the name of the font and nothing else.

import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Files } from "../server/files.js";
import { OwnFonts } from "../server/fonts.js";
import { Outside } from "../server/outside.js";
import { Packs } from "../server/packs.js";
import { briefIn, examine, fontsIn, preferencesIn, projectsIn, said, scriptIn, takeOver, takePreferences } from "../server/takeover.js";
import { loadWants } from "../server/wants.js";
import { Host } from "../web/host/host.js";
import { compile } from "../web/host/module.js";
import { dataFolder } from "./place.js";
import { usePaths } from "./tools.js";

const blood = fileURLToPath(new URL("../", import.meta.url));
/** More projects than this are summed up. */
const MANY = 5;

export async function run({ from, data, rules = [], ids = [], all = false, again = false, how = "link", write = false, core = join(blood, "core.wasm"), makeHost = null, google = null, say = console.log }) {
	const root = join(data, "projects");
	google ??= new OwnFonts({ root });
	const packed = new Set(new Packs({ root }).fonts().map(({ family }) => family.toLowerCase()));
	const has = (family, faces) => packed.has(family.toLowerCase()) || google.has(family, faces);
	/** The fonts that the copied projects lack, each once. */
	const wanted = new Map();
	const compiled = makeHost ? null : await compile(readFileSync(core));
	makeHost ??= () => new Host(compiled);
	const outside = new Outside({ root });
	const files = new Files({ root, outside });
	const there = await projectsIn(from);
	const fonts = await fontsIn(from, rules);
	for (const id of ids) if (!there.includes(id)) throw Error(`There is no project "${id}" in ${from}.`);
	const count = { looked: 0, clean: 0, done: 0, failed: 0, here: 0 };
	const asked = ids.length ? ids : there;
	// Of many projects the sum comes first, those without a loss are one line, and only the others are told in full.
	const [clean, same, changed, others] = [[], [], [], []];
	const many = asked.length > MANY;
	for (const id of asked) {
		const one = await examine({ data: from, id, root, makeHost, fonts, has, script: await scriptIn(from, id, rules), brief: await briefIn(from, id, rules) });
		const lines = said(one);
		const isClean = !one.refused && !one.missing.length && !one.unknown.length && !one.unfound.length && !one.changes.length;
		count.looked += 1;
		if (isClean) count.clean += 1;
		const { failed, done } = count;
		await copy(id, one, lines);
		const stays = one.here && count.done === done;
		if (stays) count.here += 1;
		if (stays && one.here === "changed" && !one.refused) changed.push(`${one.name} (${id})`);
		if (!many) lines.forEach((line) => say(line));
		else if (stays && one.here === "same" && failed === count.failed) same.push(`${one.name} (${id})`);
		else if (stays && isClean && failed === count.failed) continue;
		else if (isClean && failed === count.failed) clean.push(`${one.name} (${id})`);
		else others.push(...lines);
	}
	const sum = `${count.looked} project(s) looked at, ${count.clean} without a loss or a change${write ? `, ${count.done} copied, ${count.failed} not` : ""}${count.here ? `, ${count.here} here already` : ""}${write ? "" : "; nothing was written"}`;
	say(sum);
	if (clean.length) say(`Nothing is lost or changed in ${clean.join(", ")}`);
	if (same.length) say(`Here already, and not changed there since: ${same.join(", ")}`);
	if (changed.length) say(`CHANGED THERE since it was copied, and here as it was before: ${changed.join(", ")}. --again ID, or --again all, brings it as a second project beside the one here`);
	others.forEach((line) => say(line));
	await takeFonts();
	await takeRules();
	return count;

	/** All at the end: a family that many projects use is asked for once. */
	async function takeFonts() {
		for (const { family, ok, why } of await google.getUnasked([...wanted.values()])) say(ok ? `FONT: "${family}" came from Google Fonts` : `FONT NOT HERE: "${family}". ${why} Its texts are drawn in another one until you get it there or add the file`);
	}

	/** What the person wrote for agents goes to the package that keeps their rules, where there is one. */
	async function takeRules() {
		if (!loadWants().of("habits.take_over").size) return;
		const texts = await preferencesIn(from, rules);
		if (!write) for (const { path } of texts) say(`${path}: what you wrote there becomes rules of yours`);
		else if (texts.length) for (const { path, said: what, why } of await takePreferences(texts, { makeHost, outside })) say(`${path}: ${why ? `NOT DONE: ${why}` : what || "taken over"}`);
	}

	async function copy(id, one, lines) {
		if (!write || (all && (one.refused || one.here === "same" || (one.here && !again)))) return;
		try {
			mkdirSync(root, { recursive: true });
			// Its script may be one that only this call named: the first page does not compare it.
			const { name } = await takeOver(one, { root, how, again, origin: { rest: undefined }, facts: async (path) => ({ ...(await files.facts(path)), unread: undefined }) });
			if (how === "use" && one.files.length) await files.open(`${from}/projects/${id}/media`);
			lines.push(name === one.name ? "  DONE: it is here now" : `  DONE: it is here as "${name}", beside the one from before`);
			count.done += 1;
			for (const { family, faces } of one.wanted) {
				const key = family.toLowerCase();
				const were = wanted.get(key);
				wanted.set(key, { family: were?.family ?? family, faces: [...(were?.faces ?? []), ...faces] });
			}
		} catch (error) {
			if (error?.name !== "Refusal") throw error;
			lines.push(`  NOT DONE: ${error.message}`);
			count.failed += 1;
		}
	}
}

/** What stands at the head of this file. */
function help() {
	const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split(/\r?\n/).slice(1);
	return lines.slice(0, lines.findIndex((line) => !line.startsWith("//"))).map((line) => line.slice(3)).join("\n");
}

/** What was written behind the name of this file, or the end with what is wrong in it. */
function written() {
	const text = { type: "string" };
	const flag = { type: "boolean" };
	try {
		return parseArgs({ allowPositionals: true, options: { from: text, data: text, rules: { ...text, multiple: true }, do: flag, again: flag, copy: flag, use: flag, core: text, help: { ...flag, short: "h" } } });
	} catch (error) {
		console.error(`${error.message}\n\n${help()}`);
		process.exit(2);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { values, positionals } = written();
	if (values.help) {
		console.log(help());
		process.exit(0);
	}
	if (!values.from || (values.copy && values.use)) {
		console.error(help());
		process.exit(2);
	}
	const data = dataFolder(values.data);
	usePaths(data);
	const all = positionals.length === 1 && positionals[0] === "all";
	const write = Boolean(values.do || values.again);
	if (write && !positionals.length) {
		console.error("Which ones? All of them with \"all\", or the ids that the look without --do names.");
		process.exit(2);
	}
	try {
		const rules = [...(values.rules ?? []), process.env.AGENT_PREFS, process.env.AGENT_WORKSPACE].filter(Boolean).map((one) => resolve(one));
		const { failed } = await run({ from: resolve(values.from), data, rules, ids: all ? [] : positionals, all, again: Boolean(values.again), write, how: values.copy ? "copy" : values.use ? "use" : "link", ...(values.core && { core: resolve(values.core) }) });
		process.exit(failed ? 1 : 0);
	} catch (error) {
		console.error(error.message);
		process.exit(1);
	}
}
