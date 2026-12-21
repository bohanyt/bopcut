import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { withJobSlot } from "@/services/jobs/job-gate";
import { proxyEnv, startPublicProxy } from "./egress-proxy";
import { Cancelled, checkCancelled, withScratch } from "./jobs";
import { PRIVATE_LINK } from "./net";
import { protectDirectory, windowsSupervisor } from "./process-windows";
import { RetrievalError } from "./server-errors";
import { contains, privateToolFolders, realPathOf } from "./tool-scratch";
import { beforeLinks, cookiePlugin, cookiePluginFile, runWithPrivateCookies } from "./yt-dlp-cookies";

// The pipe is closed on cancellation and on owner exit, including a forced server stop.
// The supervisor stays outside the tool's process group so it can wait for termination.
const unixSupervisor = String.raw `
	const { execFile, spawn } = require("node:child_process");
	if (process.env.BOPENCUT_TOOL_BACKGROUND === "1") require("node:os").setPriority(0, 10);
	let tool;
	let input = "";
	let stopping = false;
	function stop() {
		if (stopping) return;
		stopping = true;
		if (!tool?.pid) return;
		try { process.kill(-tool.pid, "SIGKILL"); }
		catch (error) { if (error.code !== "ESRCH") throw error; }
	}
	function finish(code) {
		process.exitCode ??= code ?? 1;
		process.stdin.destroy();
	}
	function waitForGroup(code) {
		if (!tool.pid) return finish(code);
		try { process.kill(-tool.pid, 0); }
		catch (error) {
			if (error.code === "ESRCH") return finish(code);
			throw error;
		}
		// A container's init may leave orphaned zombies in the group after they have exited.
		execFile("/bin/ps", ["-A", "-o", "pgid=", "-o", "stat="], { timeout: 1000 }, (error, stdout) => {
			if (error) {
				stop();
				console.error("could not inspect the tool process group");
				return finish(1);
			}
			const running = stdout.trim().split("\n").some((line) => {
				const [group, state] = line.trim().split(/\s+/);
				return Number(group) === tool.pid && !state.startsWith("Z");
			});
			if (running) setTimeout(() => waitForGroup(code), 50);
			else finish(code);
		});
	}
	process.stdin.setEncoding("utf8");
	process.stdin.on("data", (chunk) => {
		if (tool || stopping) return;
		input += chunk;
		if (!input.endsWith("\n")) return;
	const [command, args] = JSON.parse(input);
	const low = process.env.BOPENCUT_TOOL_LOW_PRIORITY === "1";
	tool = spawn(low ? "nice" : command, low ? ["-n", "5", command, ...args] : args,
		{ detached: true, stdio: ["ignore", "inherit", "inherit"] });
		tool.once("error", (error) => { console.error(error.message); finish(error.code === "ENOENT" ? 127 : 1); });
		tool.once("exit", waitForGroup);
	});
	process.stdin.on("end", stop);
	process.stdin.on("error", stop);
`;

/** Callbacks that get a tool's output as it prints it (such as FFmpeg's progress), besides the whole output at the end. */
export type ToolOutput = { onStdout?: (text: string) => void; onStderr?: (text: string) => void };

/** A low-priority run is background work: it waits for a job slot (services/jobs/job-gate). */
export function runProcess(command: string, args: string[], signal?: AbortSignal, filesRoot?: string, options?: { lowPriority?: boolean } & ToolOutput) {
	const run = () => withToolScratch(signal, filesRoot, (temp, activeSignal) => supervise(command, args, activeSignal, temp,
		options?.lowPriority ? { BOPENCUT_TOOL_LOW_PRIORITY: "1" } : undefined, options));
	return options?.lowPriority ? withJobSlot(signal, run) : run();
}

/** Runs a tool that keeps the computer busy for long (a model, or the encodes around it): it waits for a job slot and gives way to the editor. */
export const runHeavyTool = (command: string, args: string[], signal?: AbortSignal, filesRoot?: string, output?: ToolOutput) =>
	runProcess(command, args, signal, filesRoot, { ...output, lowPriority: true });

export function runBackgroundProcess(command: string, args: string[], signal: AbortSignal, filesRoot: string) {
	return withJobSlot(signal, () => withToolScratch(signal, filesRoot, (temp, activeSignal) =>
		supervise(command, args, activeSignal, temp, { BOPENCUT_TOOL_BACKGROUND: "1" })));
}

function positiveNumber({ value, fallback }: { value: string | undefined; fallback: number }): number {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Limits for each yt-dlp run, the ffmpeg it starts included: BOPENCUT_RETRIEVE_MAX_MB (default 4096) of
 * data from the sites, and BOPENCUT_RETRIEVE_MAX_MINUTES (default 60) of running time.
 */
export function ytDlpLimits(env: Record<string, string | undefined> = process.env): { maxMb: number; maxMinutes: number } {
	return {
		maxMb: positiveNumber({ value: env.BOPENCUT_RETRIEVE_MAX_MB, fallback: 4096 }),
		maxMinutes: positiveNumber({ value: env.BOPENCUT_RETRIEVE_MAX_MINUTES, fallback: 60 }),
	};
}

/**
 * yt-dlp needs a JavaScript runtime to read all of YouTube, and only looks for Deno by itself. This names the one the
 * editor's own server runs on, which is always there. A Deno on the computer still comes first.
 */
const ownRuntime = ["--js-runtimes", `${process.versions.bun ? "bun" : "node"}:${process.execPath}`];
/** The commands whose yt-dlp is older than that option: they run without it. */
const withoutRuntimes = new Set<string>();

/** Calls `run` with the options that name our runtime, and once more without them for a yt-dlp that does not know them. */
async function withOwnRuntime<T>({ command, args, run }: { command: string; args: string[]; run: (args: string[]) => Promise<T> }): Promise<T> {
	if (withoutRuntimes.has(command)) return run(args);
	try {
		return await run(beforeLinks({ args, options: ownRuntime }));
	} catch (error) {
		// It stops there before it does anything.
		if (!/no such option: --js-runtimes/.test((error as { stderr?: string }).stderr ?? "")) throw error;
		withoutRuntimes.add(command);
		return run(args);
	}
}

/**
 * yt-dlp checks nothing itself: it follows redirects and opens manifest, media and caption links on its
 * own. All of that (and the ffmpeg it starts) goes through a local proxy that connects only to public
 * addresses, unless private links are allowed. The proxy also counts what the sites send, so a run stops
 * past its data limit; every run stops at its time limit.
 */
export function runYtDlpProcess(command: string, args: string[], signal?: AbortSignal, filesRoot?: string, workspace?: string, output?: ToolOutput) {
	return withToolScratch(signal, filesRoot, async (temp, activeSignal) => {
		const { maxMb, maxMinutes } = ytDlpLimits();
		const deadline = AbortSignal.timeout(Math.round(maxMinutes * 60_000));
		const budget = new AbortController();
		const limited = AbortSignal.any([activeSignal, deadline, budget.signal]);
		const env: Record<string, string> = {
			YTDLP_NO_PLUGINS: "",
			BOPENCUT_TOOL_ORIGINAL_TEMP: JSON.stringify({
				TMPDIR: process.env.TMPDIR ?? null, TMP: process.env.TMP ?? null, TEMP: process.env.TEMP ?? null,
			}),
		};
		if (process.platform === "win32") await protectDirectory(temp);
		const file = path.join(temp, cookiePluginFile);
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, cookiePlugin, { flag: "wx" });
		const proxy = process.env.BOPENCUT_ALLOW_PRIVATE_URLS === "1" ? null
			: await startPublicProxy({ maxBytes: maxMb * 1024 * 1024, onOverBudget: () => budget.abort() });
		try {
			const toolArgs = proxy ? beforeLinks({ args, options: ["--proxy", proxy.url] }) : args;
			const toolEnv = proxy ? { ...env, ...proxyEnv({ url: proxy.url }) } : env;
			return await runWithPrivateCookies(toolArgs, temp, limited,
				(privateArgs) => withOwnRuntime({ command, args: privateArgs, run: (given) => supervise(command, given, limited, temp, toolEnv, output) }));
		} catch (error) {
			// A limit, not the caller, stopped the run: say which one.
			if (!activeSignal.aborted && budget.signal.aborted) {
				throw new RetrievalError(`yt-dlp was stopped after the sites sent more than ${maxMb} MB (BOPENCUT_RETRIEVE_MAX_MB)`);
			}
			if (!activeSignal.aborted && deadline.aborted) {
				throw new RetrievalError(`yt-dlp was stopped after running ${maxMinutes} minutes (BOPENCUT_RETRIEVE_MAX_MINUTES)`);
			}
			// The refusal is why the tool failed; its own message only says that a request failed.
			const host = proxy?.refused[0];
			if (host !== undefined && !(error instanceof Cancelled)) throw new RetrievalError(`yt-dlp was led to ${host}: ${PRIVATE_LINK}`);
			throw error;
		} finally {
			proxy?.close();
		}
	}, workspace);
}

// Tool scratch holds private copies (such as cookies), so it must lie outside the files root, which is served.
export async function withToolScratch<T>(
	signal: AbortSignal | undefined, filesRoot: string | undefined,
	work: (temp: string, signal: AbortSignal) => Promise<T>,
	workspace?: string,
): Promise<T> {
	const assets = path.resolve(filesRoot ?? process.env.AGENT_FILES_ROOT ??
		process.env.AGENT_WORKSPACE ?? path.join(process.cwd(), "..", "..", "workspace"));
	// Roots that do not exist yet are compared through their nearest existing folder, links resolved.
	const served = () => Promise.all([assets, ...(workspace ? [path.resolve(workspace)] : [])].map(realPathOf));
	const uid = process.getuid?.();
	for (const privateRoot of await privateToolFolders()) {
		if ((await served()).some((root) => contains(root, privateRoot))) continue;
		const stat = await fs.mkdir(privateRoot, { recursive: true, mode: 0o700 })
			.then(() => fs.lstat(privateRoot)).catch(() => undefined);
		if (!stat?.isDirectory() || (uid !== undefined && (stat.uid !== uid || (stat.mode & 0o077) !== 0))) continue;
		return withScratch(privateRoot, signal, async (scratch, activeSignal) => {
			// A root made or linked since the first check could now hold this folder: check again before
			// the tool writes anything private into it.
			const [real, roots] = await Promise.all([fs.realpath(scratch), served()]);
			if (roots.some((root) => contains(root, real))) {
				throw new RetrievalError("the private tool temp folder is now inside the files root");
			}
			return work(scratch, activeSignal);
		});
	}
	throw new RetrievalError("no private tool temp folder is available outside the files root");
}

async function supervise(command: string, args: string[], signal: AbortSignal, scratch: string, extraEnv?: Record<string, string>, output?: ToolOutput) {
	checkCancelled(signal, "tool startup");
	// A variable set here replaces the server's under any spelling (Windows names ignore case).
	const replaced = new Set(Object.keys(extraEnv ?? {}).map((name) => name.toLowerCase()));
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const name of Object.keys(env)) if (replaced.has(name.toLowerCase())) delete env[name];
	Object.assign(env, extraEnv, { TMPDIR: scratch, TMP: scratch, TEMP: scratch });
	const child = spawn(process.execPath, ["-e", process.platform === "win32" ? windowsSupervisor : unixSupervisor],
		{ windowsHide: true, stdio: "pipe", env, detached: true });
	const stop = () => child.stdin.end();
	signal.addEventListener("abort", stop, { once: true });
	try {
		const stdout: Buffer[] = [];
		const stderr: Buffer[] = [];
		let size = 0;
		const append = (chunks: Buffer[]) => (chunk: Buffer) => {
			size += chunk.length;
			if (size > 256 * 1024 * 1024) stop();
			else chunks.push(chunk);
		};
		child.stdout.on("data", append(stdout));
		// Progress output is ASCII: a piece split mid-character cannot happen in it.
		const { onStdout, onStderr } = output ?? {};
		if (onStdout) child.stdout.on("data", (chunk: Buffer) => onStdout(chunk.toString("utf8")));
		child.stderr.on("data", append(stderr));
		if (onStderr) child.stderr.on("data", (chunk: Buffer) => onStderr(chunk.toString("utf8")));
		child.stdin.on("error", () => {}); // The supervisor may exit while the command is being sent.
		const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
		const exited = new Promise<number | null>((resolve, reject) => {
			child.once("error", reject);
			child.once("exit", resolve);
		});
		child.stdin.write(JSON.stringify([command, args]) + "\n");
		const code = await exited;
		// An inherited writer outside the supervised tree must not hold this job open.
		let drainTimer: ReturnType<typeof setTimeout> | undefined;
		const drained = await Promise.race([
			closed.then(() => true),
			new Promise<false>((resolve) => { drainTimer = setTimeout(() => resolve(false), 1000); }),
		]);
		clearTimeout(drainTimer);
		if (!drained) {
			child.stdout.destroy();
			child.stderr.destroy();
		}
		checkCancelled(signal, "tool execution");
		if (!drained) throw new Error("tool output pipes did not close");
		const errors = Buffer.concat(stderr).toString();
		if (size > 256 * 1024 * 1024) throw new Error("tool output exceeded its limit");
		// Some callers read what the tool printed before it failed (the cookie check of the Setup tab).
		if (code !== 0) throw Object.assign(new Error("tool exited with code " + code), { stderr: errors, stdout: Buffer.concat(stdout).toString(), code: code === 127 ? "ENOENT" : undefined, exitCode: code });
		return { stdout: Buffer.concat(stdout).toString(), stderr: errors };
	} finally {
		signal.removeEventListener("abort", stop);
	}
}
