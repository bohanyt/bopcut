import { afterEach, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { getPriority } from "node:os";
import { runHeavyTool } from "@/retrieval/process";
import { ffmpegShare, inBackground } from "./background";
import { jobGateState, resetJobGate, withJobSlot } from "./job-gate";

const children: ChildProcess[] = [];
afterEach(() => {
	for (const child of children.splice(0)) child.kill();
	resetJobGate();
});
const waits = () => {
	const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "ignore", windowsHide: true });
	children.push(child);
	return child;
};

test("a background tool gives way to the editor", async () => {
	const child = inBackground(waits());
	expect(getPriority(child.pid!)).toBeGreaterThan(getPriority());
	expect(getPriority(child.pid!)).toBe(10);
});

test("a tool that could not start, or has ended, is left alone", async () => {
	const missing = inBackground(spawn("bopcut-no-such-tool", [], { stdio: "ignore" }).on("error", () => {}));
	expect(missing.pid).toBeUndefined();
	const child = waits();
	await new Promise((resolve) => { child.once("close", resolve); child.kill(); });
	expect(inBackground(child)).toBe(child);
});

test("ffmpeg gets its share of the cores, never less than two threads", () => {
	expect(ffmpegShare(16, 8)).toEqual(["-threads", "2", "-filter_threads", "2"]);
	expect(ffmpegShare(16, 2)).toEqual(["-threads", "8", "-filter_threads", "8"]);
	expect(ffmpegShare(2, 1)).toEqual(["-threads", "2", "-filter_threads", "2"]);
});

test("a heavy tool waits for a job slot", async () => {
	resetJobGate({ slots: () => 1, memoryLow: () => false });
	let free!: () => void;
	const other = withJobSlot(undefined, () => new Promise<void>((resolve) => { free = resolve; }));
	const stop = new AbortController();
	const tool = runHeavyTool(process.execPath, ["-e", "0"], stop.signal);
	expect(jobGateState()).toEqual({ running: 1, foreground: 0, waiting: 1 });
	stop.abort(new Error("no longer needed"));
	await expect(tool).rejects.toThrow("no longer needed");
	expect(jobGateState().waiting).toBe(0);
	free();
	await other;
});
