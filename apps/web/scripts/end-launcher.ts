import type { ChildProcess } from "node:child_process";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** On Linux: the state of a process (R, S, Z for one that ended and was not reaped) and what it runs, or null when it is gone. */
function processState(pid: number): { state: string; children: string[] } | null {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		const state = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0];
		let children: string[] = [];
		try {
			children = execFileSync("ps", ["--ppid", String(pid), "-o", "pid=,stat=,args="], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
		} catch { /* ps finds none. */ }
		return { state, children };
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : { state: "?", children: [] };
	}
}

/**
 * Ends the launcher tests' editor, which stops at /stop, and waits for its launcher. A launcher that stays is stopped,
 * and what it said and what it still runs is thrown. One that ended without the test runner hearing of it (gone, or
 * not reaped) counts as ended: that is the runner's to report, not the launcher's.
 */
export async function endLauncher({ url, launcher, ended, log }: { url: string; launcher: ChildProcess; ended: Promise<unknown>; log: () => string }): Promise<void> {
	await fetch(`${url}/stop`, { headers: { connection: "close" }, signal: AbortSignal.timeout(2000) }).catch(() => launcher.kill());
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stuck = new Promise<"stuck">((resolve) => { timer = setTimeout(() => resolve("stuck"), 15_000); });
	const result = await Promise.race([ended, stuck]);
	clearTimeout(timer);
	if (result !== "stuck") return;
	const seen = process.platform === "linux" && launcher.pid ? processState(launcher.pid) : undefined;
	if (seen === null || seen?.state === "Z") return;
	const serves = await fetch(url, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
	launcher.kill("SIGKILL");
	const still = seen ? ` It is in state ${seen.state}${seen.children.length ? ` and still runs:\n${seen.children.join("\n")}` : " and runs nothing more"}.` : "";
	throw new Error(`The launcher (exit ${launcher.exitCode}) did not end with its editor, which ${serves ? "still answers" : "is gone"}.${still}\n${log()}`);
}
