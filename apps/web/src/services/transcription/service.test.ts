import { afterEach, beforeEach, expect, test } from "bun:test";
import type { TranscriptionProgress } from "@/transcription/types";
import { TRANSCRIPTION_CANCELLED, transcriptionService } from "./service";
import type { WorkerResponse } from "./worker";

class FakeWorker {
	static made: FakeWorker[] = [];
	listeners = new Set<(event: MessageEvent<WorkerResponse>) => void>();
	posted: { type: string }[] = [];
	terminated = false;
	constructor() {
		FakeWorker.made.push(this);
	}
	addEventListener(_type: string, listener: (event: MessageEvent<WorkerResponse>) => void) {
		this.listeners.add(listener);
	}
	removeEventListener(_type: string, listener: (event: MessageEvent<WorkerResponse>) => void) {
		this.listeners.delete(listener);
	}
	postMessage(message: { type: string }) {
		this.posted.push(message);
	}
	terminate() {
		this.terminated = true;
	}
	reply(data: WorkerResponse) {
		for (const listener of [...this.listeners]) listener({ data } as MessageEvent<WorkerResponse>);
	}
}

const original = Object.getOwnPropertyDescriptor(globalThis, "Worker");
beforeEach(() => {
	FakeWorker.made = [];
	Object.defineProperty(globalThis, "Worker", { configurable: true, writable: true, value: FakeWorker });
});
afterEach(() => {
	transcriptionService.terminate();
	if (original) Object.defineProperty(globalThis, "Worker", original);
	else Reflect.deleteProperty(globalThis, "Worker");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const audioData = new Float32Array(16);

test("the share heard reaches the caller as the worker reports it, from 0 once the model is loaded (#1647)", async () => {
	const progress: TranscriptionProgress[] = [];
	const running = transcriptionService.transcribe({ audioData, own: "id", onProgress: (step) => progress.push(step) });
	await settle();
	const worker = FakeWorker.made[0];
	worker.reply({ type: "init-progress", progress: 50 });
	worker.reply({ type: "init-complete" });
	await settle();
	expect(worker.posted.map(({ type }) => type)).toEqual(["init", "transcribe"]);
	expect(worker.posted[1]).toMatchObject({ language: "auto", own: "id" });
	for (const share of [33, 66, 100]) worker.reply({ type: "transcribe-progress", progress: share });
	worker.reply({ type: "transcribe-complete", text: "halo", segments: [], language: "id" });
	// Not the "auto" that was asked for: the language the worker heard.
	expect(await running).toMatchObject({ text: "halo", language: "id" });
	expect(progress.map(({ status, progress }) => [status, progress])).toEqual([
		["loading-model", 50], ["transcribing", 0], ["transcribing", 33], ["transcribing", 66], ["transcribing", 100],
	]);
});

test("Cancel ends the worker while it hears, and the next run loads the model again (#1647)", async () => {
	const cancel = new AbortController();
	const running = transcriptionService.transcribe({ audioData, signal: cancel.signal });
	await settle();
	const worker = FakeWorker.made[0];
	worker.reply({ type: "init-complete" });
	await settle();
	cancel.abort();
	await expect(running).rejects.toThrow(TRANSCRIPTION_CANCELLED);
	// Ended, not asked to drop a result it keeps computing.
	expect(worker.terminated).toBe(true);
	expect(worker.posted.map(({ type }) => type)).toEqual(["init", "transcribe"]);
	const next = transcriptionService.transcribe({ audioData });
	await settle();
	expect(FakeWorker.made).toHaveLength(2);
	expect(FakeWorker.made[1].posted.map(({ type }) => type)).toEqual(["init"]);
	transcriptionService.cancel();
	await expect(next).rejects.toThrow(TRANSCRIPTION_CANCELLED);
	expect(FakeWorker.made[1].terminated).toBe(true);
});

test("Cancel while the model loads ends it too; a model that fails to load keeps its own reason (#1647)", async () => {
	const cancel = new AbortController();
	const loading = transcriptionService.transcribe({ audioData, signal: cancel.signal });
	await settle();
	cancel.abort();
	await expect(loading).rejects.toThrow(TRANSCRIPTION_CANCELLED);
	expect(FakeWorker.made[0].terminated).toBe(true);
	// Already cancelled: no worker is made.
	await expect(transcriptionService.transcribe({ audioData, signal: cancel.signal })).rejects.toThrow(TRANSCRIPTION_CANCELLED);
	expect(FakeWorker.made).toHaveLength(1);
	const failing = transcriptionService.transcribe({ audioData });
	await settle();
	FakeWorker.made[1].reply({ type: "init-error", error: "Failed to load model" });
	await expect(failing).rejects.toThrow("Failed to load model");
	expect(FakeWorker.made[1].terminated).toBe(true);
});
