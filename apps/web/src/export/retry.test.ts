import { describe, expect, mock, test } from "bun:test";
import type { ExportIssue, ExportResult } from "@/export";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
const { exportRetryHelps, restartGraphicsFor } = await import("./retry");

const failed = (kind?: ExportIssue["kind"]): ExportResult => ({ success: false, error: "failed", ...(kind ? { issue: { kind } as ExportIssue } : {}) });

describe("trying an export again", () => {
	test("Retry is offered only where the same export can work on another try", () => {
		const repeats: Array<ExportIssue["kind"]> = ["canvasInvalid", "canvasOverLimit", "evenDimensions", "sizeOverLimit", "encoderUnsupported", "empty", "sceneNotFound", "noProject"];
		for (const kind of repeats) expect([kind, exportRetryHelps(failed(kind))]).toEqual([kind, false]);
		const helps: Array<ExportIssue["kind"]> = ["alreadyRunning", "reviewRunning", "noBuffer", "diskFull", "noRoom", "pausedInBackground", "graphicsUnavailable", "graphicsLost", "graphicsNotReady", "graphicsSurface", "graphicsModel"];
		for (const kind of helps) expect([kind, exportRetryHelps(failed(kind))]).toEqual([kind, true]);
		// An error with no kind, and missing media (which comes with none), keep Retry.
		expect(exportRetryHelps(failed())).toBe(true);
		expect(exportRetryHelps({ ...failed(), missingMedia: [{ id: "m", name: "clip.mp4", error: "gone" }] } as ExportResult)).toBe(true);
	});

	test("after a graphics failure the graphics start again before the export does", async () => {
		const calls: string[] = [];
		let { promise, resolve } = Promise.withResolvers<void>();
		const device = { retry: () => { calls.push("device"); return promise; } };
		const models = () => { calls.push("models"); };
		for (const kind of ["graphicsUnavailable", "graphicsLost", "graphicsNotReady"] as const) {
			calls.length = 0;
			({ promise, resolve } = Promise.withResolvers<void>());
			let settled = false;
			const restarting = restartGraphicsFor(failed(kind), { device, models }).then(() => { settled = true; });
			await Promise.resolve();
			// The export waits until the device is ready or unavailable again.
			expect([kind, calls, settled]).toEqual([kind, ["device"], false]);
			resolve();
			await restarting;
			expect(settled).toBe(true);
		}
		calls.length = 0;
		await restartGraphicsFor(failed("graphicsModel"), { device, models });
		expect(calls).toEqual(["models"]);
		calls.length = 0;
		for (const kind of ["graphicsSurface", "diskFull", "noBuffer"] as const) await restartGraphicsFor(failed(kind), { device, models });
		await restartGraphicsFor(failed(), { device, models });
		expect(calls).toEqual([]);
	});
});
