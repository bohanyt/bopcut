#!/usr/bin/env node
// Copies projects of the editor before this one into this one:
//
//   node app/takeover.js --from FOLDER                    looks, writes nothing, and says of each project what comes
//                                                         along and what would be lost or changed
//   node app/takeover.js --from FOLDER --do ID ID …       copies these; --do all copies each that is not here yet
//   --data FOLDER    the data folder of this editor, as app.js takes it
//   --copy           copies the files of the projects; without it they get a second name, which takes no room
//   --use            leaves the files where they are and uses them there
//   --core FILE      the module of the editor; without it the one of this folder
//
// FOLDER is the data folder of the other editor, the one with "projects" in it. Nothing in it is written: it goes on
// working as before, and the two editors never write one file.

import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Files } from "../server/files.js";
import { Outside } from "../server/outside.js";
import { examine, projectsIn, said, takeOver } from "../server/takeover.js";
import { Host } from "../web/host/host.js";
import { compile } from "../web/host/module.js";
import { dataFolder } from "./app.js";
import { usePaths } from "./tools.js";

const blood = fileURLToPath(new URL("../", import.meta.url));

export async function run({ from, data, ids = [], all = false, how = "link", write = false, core = join(blood, "core.wasm"), say = console.log }) {
	const root = join(data, "projects");
	const compiled = await compile(readFileSync(core));
	const makeHost = () => new Host(compiled);
	const files = new Files({ root, outside: new Outside({ root }) });
	const there = await projectsIn(from);
	for (const id of ids) if (!there.includes(id)) throw Error(`There is no project "${id}" in ${from}.`);
	const count = { looked: 0, clean: 0, done: 0, failed: 0 };
	for (const id of ids.length ? ids : there) {
		const one = await examine({ data: from, id, root, makeHost });
		for (const line of said(one)) say(line);
		count.looked += 1;
		if (!one.refused && !one.missing.length && !one.unknown.length && !one.changes.length) count.clean += 1;
		if (!write || (all && (one.here || one.refused))) continue;
		try {
			mkdirSync(root, { recursive: true });
			await takeOver(one, { root, how, facts: async (path) => ({ ...(await files.facts(path)), unread: undefined }) });
			if (how === "use" && one.files.length) await files.open(`${from}/projects/${id}/media`);
			say("  DONE: it is here now");
			count.done += 1;
		} catch (error) {
			if (error?.name !== "Refusal") throw error;
			say(`  NOT DONE: ${error.message}`);
			count.failed += 1;
		}
	}
	say(`${count.looked} project(s) looked at, ${count.clean} without a loss or a change${write ? `, ${count.done} copied, ${count.failed} not` : "; nothing was written"}`);
	return count;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { values, positionals } = parseArgs({ allowPositionals: true, options: { from: { type: "string" }, data: { type: "string" }, do: { type: "boolean" }, copy: { type: "boolean" }, use: { type: "boolean" }, core: { type: "string" } } });
	if (!values.from || (values.copy && values.use)) {
		console.error("node app/takeover.js --from FOLDER [--do all|ID …] [--copy|--use] [--data FOLDER]");
		process.exit(2);
	}
	const data = dataFolder(values.data);
	usePaths(data);
	const all = positionals.length === 1 && positionals[0] === "all";
	if (values.do && !positionals.length) {
		console.error("Which ones? --do all, or the ids that the look without --do names.");
		process.exit(2);
	}
	try {
		const { failed } = await run({ from: resolve(values.from), data, ids: all ? [] : positionals, all, write: Boolean(values.do), how: values.copy ? "copy" : values.use ? "use" : "link", ...(values.core && { core: resolve(values.core) }) });
		process.exit(failed ? 1 : 0);
	} catch (error) {
		console.error(error.message);
		process.exit(1);
	}
}
