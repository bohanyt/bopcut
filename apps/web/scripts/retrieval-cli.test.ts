import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvLocal, retrievalOptions, serverFolders } from "./retrieval-cli";

const FOLDERS = ["BOPENCUT_DATA", "AGENT_WORKSPACE", "AGENT_FILES_ROOT"];

test("the commands read the server folders as the editor server does, other settings as before", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bopencut-cli-env-"));
	const saved = Object.fromEntries([...FOLDERS, "BOPENCUT_TEST_SETTING"].map((key) => [key, process.env[key]]));
	try {
		await fs.writeFile(path.join(dir, ".env"), "AGENT_WORKSPACE=from-env\nAGENT_FILES_ROOT=overridden-by-env-local\n");
		await fs.writeFile(path.join(dir, ".env.local"), [
			"BOPENCUT_DATA=first",
			'BOPENCUT_DATA="cost \\$5 data"   # the last assignment wins',
			"AGENT_FILES_ROOT=${FOOTAGE}/files # comment",
			"BOPENCUT_TEST_SETTING=a=b # kept as written",
		].join("\n"));
		const env = { FOOTAGE: path.join(dir, "footage") };
		expect(serverFolders(dir, env)).toEqual({
			BOPENCUT_DATA: path.join(dir, "cost $5 data"),
			AGENT_WORKSPACE: path.join(dir, "from-env"),
			AGENT_FILES_ROOT: path.join(dir, "footage", "files"),
		});
		// A folder the environment sets is not read from the files.
		expect(serverFolders(dir, { ...env, AGENT_WORKSPACE: "set" })).not.toHaveProperty("AGENT_WORKSPACE");

		for (const key of Object.keys(saved)) delete process.env[key];
		process.env.AGENT_WORKSPACE = "from-shell";
		loadEnvLocal(path.join(dir, ".env.local"));
		expect(process.env.BOPENCUT_DATA).toBe(path.join(dir, "cost $5 data"));
		expect(process.env.AGENT_WORKSPACE).toBe("from-shell");
		expect(process.env.BOPENCUT_TEST_SETTING).toBe("a=b # kept as written");
	} finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await fs.rm(dir, { recursive: true, force: true });
	}
});

function usage(message: string): never {
	throw new Error(message);
}

test("retrievalOptions accepts --timeout and --timeout= with the same validation", () => {
	const space = retrievalOptions(["search", "boom", "--timeout", "5", "extra"], usage);
	const equals = retrievalOptions(["search", "boom", "--timeout=5", "extra"], usage);
	expect(space).toEqual({ args: ["search", "boom", "extra"], timeout: 5000 });
	expect(equals).toEqual(space);
	expect(retrievalOptions(["search", "boom", "extra"], usage)).toEqual({
		args: ["search", "boom", "extra"],
		timeout: undefined,
	});
	for (const bad of ["--timeout=", "--timeout=abc", "--timeout=0"]) {
		expect(() => retrievalOptions(["search", bad], usage)).toThrow(
			"--timeout needs a positive number of seconds",
		);
	}
	expect(() => retrievalOptions(["search", "--timeout"], usage)).toThrow(
		"--timeout needs a positive number of seconds",
	);
	expect(() => retrievalOptions(["search", "--timeout", "0"], usage)).toThrow(
		"--timeout needs a positive number of seconds",
	);
});