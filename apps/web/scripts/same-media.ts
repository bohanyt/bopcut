// Media that several projects of a data folder (BOPENCUT_DATA) store each for themselves: count it, make it one file
// on the disk, or give every project a file of its own again.
//
// bun apps/web/scripts/same-media.ts --data DATA [--merge | --separate [--projects ID1,ID2]]
//
// Without --merge or --separate nothing is written: it compares whole files and says what merging would free.
// Stop the bopcut server of that folder before --merge or --separate, or merge with its own button (Setup > Storage),
// which leaves out open projects. Prints one JSON object.
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { isProxyWriterAlive, proxyDirectory } from "../src/services/proxies/cache-files";
import { mergeSameMedia, separateMedia } from "../src/services/storage/server/same-media";

if (import.meta.main) {
	try {
		const { values } = parseArgs({
			args: process.argv.slice(2), allowPositionals: false,
			options: { data: { type: "string" }, merge: { type: "boolean" }, separate: { type: "boolean" }, projects: { type: "string" } },
		});
		if (!values.data || !existsSync(path.join(values.data, "projects"))) throw new Error("Give --data: a data folder (BOPENCUT_DATA) with projects in it.");
		if (values.merge && values.separate) throw new Error("Give --merge or --separate, not both.");
		if (values.projects !== undefined && !values.separate) throw new Error("--projects goes with --separate.");
		process.env.BOPENCUT_DATA = path.resolve(values.data);
		const scrubs = await proxyDirectory();
		if ((values.merge || values.separate) && scrubs && (await isProxyWriterAlive(scrubs))) throw new Error("A bopcut server runs on this data folder. Stop it first, or use Merge in Setup > Storage there.");
		const only = values.projects?.split(",").map((id) => id.trim()).filter(Boolean);
		const report = values.separate ? await separateMedia({ only }) : await mergeSameMedia({ merge: values.merge === true });
		console.log(JSON.stringify({ did: values.separate ? "separated" : values.merge ? "merged" : "counted", ...report }, null, 2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}
