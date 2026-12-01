// Copy or move projects from one data folder (BOPENCUT_DATA) to another, with their media, words,
// op log and archived state, and (given both workspaces) their script, brief and clean-takes plan.
//
// bun apps/web/scripts/project-move.ts --from DATA_A --to DATA_B --projects ID1,ID2 [--move]
//   [--workspace-from WS_A --workspace-to WS_B]
//
// Without --move the source stays as it is (a copy). With --move the source goes to its data folder's
// trash once the copy is checked, as deleting a project does. Close the project's editor tabs first.
// Prints one JSON object: `moved`/`copied` reports, and `failed` with the reason per project.
import { parseArgs } from "node:util";
import { copyProjectBetween } from "../src/services/storage/server/project-move";

export function parseMoveArgs(argv: string[]) {
	const { values } = parseArgs({
		args: argv, allowPositionals: false,
		options: {
			from: { type: "string" }, to: { type: "string" }, projects: { type: "string" }, move: { type: "boolean" },
			"workspace-from": { type: "string" }, "workspace-to": { type: "string" },
		},
	});
	if (!values.from || !values.to) throw new Error("Give --from and --to: the two data folders (BOPENCUT_DATA).");
	const projects = (values.projects ?? "").split(",").map((id) => id.trim()).filter(Boolean);
	if (!projects.length) throw new Error("Give --projects ID1,ID2,...");
	if ((values["workspace-from"] === undefined) !== (values["workspace-to"] === undefined)) throw new Error("Give both --workspace-from and --workspace-to, or neither.");
	return { from: values.from, to: values.to, projects, move: values.move === true, workspaceFrom: values["workspace-from"], workspaceTo: values["workspace-to"] };
}

if (import.meta.main) {
	try {
		const args = parseMoveArgs(process.argv.slice(2));
		const done = [];
		const failed: { id: string; error: string }[] = [];
		for (const id of args.projects) {
			try {
				done.push(await copyProjectBetween({ ...args, id }));
			} catch (error) {
				failed.push({ id, error: error instanceof Error ? error.message : String(error) });
			}
		}
		console.log(JSON.stringify({ [args.move ? "moved" : "copied"]: done, failed }, null, 2));
		process.exit(failed.length ? 1 : 0);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}
