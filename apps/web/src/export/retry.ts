import type { ExportIssue, ExportResult } from "@/export";
import { retryModelGraphics } from "@/model3d/graphics";
import { rendererDevice } from "@/services/renderer/renderer-device";

/** Failures that repeat on every try until the settings or the project change: Retry is not offered. */
const REPEATING_ISSUES = new Set<ExportIssue["kind"]>(["canvasInvalid", "canvasOverLimit", "evenDimensions", "sizeOverLimit", "encoderUnsupported", "empty", "emptyRange", "silent", "sceneNotFound", "noProject"]);

/**
 * Whether trying the same export again can work: missing media can be found again (it comes with no
 * issue), a full disk can be cleared, and graphics can start again (see `restartGraphicsFor`).
 */
export function exportRetryHelps(result: ExportResult): boolean {
	return !result.issue || !REPEATING_ISSUES.has(result.issue.kind);
}

/**
 * Before an export is tried again after a graphics failure, the graphics start again, as the editor's
 * Retry graphics buttons do: a device that could not start stays unavailable, and 3D models stay off,
 * until they are retried, so the same export would fail the same way.
 */
export async function restartGraphicsFor(
	result: ExportResult,
	{ device = rendererDevice, models = retryModelGraphics }: { device?: { retry(): Promise<void> }; models?: () => void } = {},
): Promise<void> {
	switch (result.issue?.kind) {
		case "graphicsUnavailable":
		case "graphicsLost":
		case "graphicsNotReady":
			// Settles when the device is ready or unavailable again; the export then says which.
			await device.retry();
			return;
		case "graphicsModel":
			models();
			return;
	}
}
