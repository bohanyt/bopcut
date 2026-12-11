import { localizeErrorDetail } from "@/i18n/error-details";
import type { ExportResult } from "@/export";
import { getCanvasIssueMessage } from "./canvas-messages";
import type { createTranslator } from "./translate";

/** Failures that repeat on every try until the settings or the project change: Retry is not offered. */
const REPEATING_ISSUES = new Set(["canvasInvalid", "canvasOverLimit", "evenDimensions", "sizeOverLimit", "encoderUnsupported", "empty", "sceneNotFound", "noProject"]);

/** Whether trying the same export again can work (missing media can be found again, a device can recover). */
export function exportRetryHelps(result: ExportResult): boolean {
	return !!result.missingMedia?.length || !result.issue || !REPEATING_ISSUES.has(result.issue.kind);
}

export function getExportErrorMessage(result: ExportResult, t: ReturnType<typeof createTranslator>) {
	if (result.missingMedia?.length) return t("export.missingMedia");
	const { issue } = result;
	if (!issue) return result.error ? localizeErrorDetail(result.error, t) : t("export.unknownError");
	switch (issue.kind) {
		case "canvasInvalid":
		case "canvasOverLimit":
			return getCanvasIssueMessage(issue, t);
		case "evenDimensions":
			return t("export.evenDimensions", { width: issue.width, height: issue.height });
		case "sizeOverLimit":
			return t("export.sizeOverLimit", { width: issue.width, height: issue.height, max: issue.max });
		case "encoderUnsupported":
			return t("export.encoderUnsupported", { format: issue.format.toUpperCase(), width: issue.width, height: issue.height });
		default:
			return t(`export.${issue.kind}`);
	}
}
