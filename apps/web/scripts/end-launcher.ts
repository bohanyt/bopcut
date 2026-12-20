import type { ChildProcess } from "node:child_process";

/** Ends the launcher tests' editor, which stops at /stop, and waits for its launcher. One that stays is stopped, and what it said is thrown. */
export async function endLauncher({ url, launcher, ended, log }: { url: string; launcher: ChildProcess; ended: Promise<unknown>; log: () => string }): Promise<void> {
	await fetch(`${url}/stop`, { headers: { connection: "close" }, signal: AbortSignal.timeout(2000) }).catch(() => launcher.kill());
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stuck = new Promise<"stuck">((resolve) => { timer = setTimeout(() => resolve("stuck"), 15_000); });
	const result = await Promise.race([ended, stuck]);
	clearTimeout(timer);
	if (result !== "stuck") return;
	const serves = await fetch(url, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
	launcher.kill("SIGKILL");
	throw new Error(`The launcher (exit ${launcher.exitCode}) did not end with its editor, which ${serves ? "still answers" : "is gone"}.\n${log()}`);
}
