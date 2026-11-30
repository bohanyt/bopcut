import { expect, test } from "bun:test";
import path from "node:path";

// The hidden render page loads these first. A circular import that breaks in only one load order (a
// class extending another that is not defined yet) stops that page before it asks for its job, and the
// export waits for a tab until it times out. Each module is loaded first in a fresh process.
const FIRST = ["@/agent/bridge", "@/agent/frames", "@/commands/timeline/tracks-snapshot", "@/core"];

test("the render page's modules load whichever comes first", async () => {
	const web = path.join(import.meta.dir, "..", "..");
	const runs = await Promise.all(FIRST.map(async (module) => {
		const child = Bun.spawn([process.execPath, "--preload", "./test-wasm-setup.js", "-e", `await import(${JSON.stringify(module)}); console.log("loaded")`], {
			cwd: web, stdout: "pipe", stderr: "pipe", windowsHide: true,
		});
		const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		return { module, loaded: code === 0 && out.includes("loaded"), error: err.split("\n").find((line) => /Error/.test(line)) ?? null };
	}));
	expect(runs.filter((run) => !run.loaded)).toEqual([]);
}, 60_000);
