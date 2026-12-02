import { GraphicsDeviceError } from "@/services/renderer/device-lifecycle";
import type { ExportResult } from "./index";
import { VideoEncoderUnsupported } from "./video-encoding";

/** Writing the video to browser storage ran out of space (the disk, or the browser's share of it). */
const isDiskFull = (error: unknown) => error instanceof Error && error.name === "QuotaExceededError";

export function getExportFailure(error: unknown): ExportResult {
	return {
		success: false,
		error: error instanceof Error ? error.message : "Unknown export error",
		...(error instanceof GraphicsDeviceError && { issue: { kind: error.kind } }),
		...(isDiskFull(error) && { issue: { kind: "diskFull" } }),
		...(error instanceof VideoEncoderUnsupported && {
			issue: { kind: "encoderUnsupported", format: error.format, width: error.width, height: error.height },
		}),
	};
}
