import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { CONVERSION_CANCELLED, isFfmpegSetupProblem, setupAction } from "@/media/processing";
import { toast } from "sonner";

/** A file a batch could not import, and why (an English detail; see processMediaFile). */
export type ImportFailure = { name: string; reason: string };

export interface MediaUploadToastResult {
	uploadedCount: number;
	assetNames?: string[];
	/** Files that were already in Media: the existing assets were used instead of a second copy. */
	reusedNames?: string[];
	/** LUT files among them: they are no clips and not in Media, so the toast says where they are chosen. */
	luts?: string[];
	/** The person cancelled the import: the files added before it stopped stay. */
	cancelled?: boolean;
	/**
	 * Files that could not be imported. With two files or more they showed no toast of their own, so the
	 * finished toast sums them up; a single file already showed its own error.
	 */
	failed?: ImportFailure[];
}

/**
 * One line for a batch's failures: the most common reason with the files it hit (at most three named),
 * then how many failed for other reasons. The Setup button comes along when that reason is missing FFmpeg.
 */
export function failureSummary(failed: ImportFailure[]): { description: string; action?: ReturnType<typeof setupAction> } {
	const t = getBrowserTranslator();
	const groups = new Map<string, string[]>();
	for (const { name, reason } of failed) groups.set(reason, [...(groups.get(reason) ?? []), name]);
	const [[reason, names], ...others] = [...groups].sort((a, b) => b[1].length - a[1].length);
	const named = names.length > 3 ? t("media.importMoreNames", { names: names.slice(0, 2).join(", "), count: names.length - 2 }) : names.join(", ");
	const line = t("media.importFailedNames", { names: named, reason: localizeErrorDetail(reason, t) });
	const rest = others.reduce((count, [, more]) => count + more.length, 0);
	return {
		description: rest ? `${line} ${t("media.importOtherReasons", { count: rest })}` : line,
		...(isFfmpegSetupProblem(reason) && { action: setupAction() }),
	};
}

function reusedMessage(names: string[]): string {
	return names.length === 1
		? getBrowserTranslator()("media.alreadyInBinNamed", { name: names[0] })
		: getBrowserTranslator()("media.alreadyInBinMany", { count: names.length });
}

const lutsMessage = (names: string[]): string => names.length === 1
	? getBrowserTranslator()("media.lutAddedNamed", { name: names[0] })
	: getBrowserTranslator()("media.lutAddedMany", { count: names.length });

function waitForNextPaint(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => {
			requestAnimationFrame(() => resolve());
		});
	});
}

/** What the finished toast says; null when nothing was added or reused (each failure already showed its own error). */
function doneMessage({ uploadedCount, assetNames, reusedNames, luts }: MediaUploadToastResult): string | null {
	const t = getBrowserTranslator();
	if (uploadedCount === 1) return assetNames?.[0] ? t("media.uploadedNamed", { name: assetNames[0] }) : t("media.uploadedOne");
	if (uploadedCount > 1) return t("media.uploadedMany", { count: uploadedCount });
	if (luts?.length) return lutsMessage(luts);
	return reusedNames?.length ? reusedMessage(reusedNames) : null;
}

export async function showMediaUploadToast<T extends MediaUploadToastResult>({
	filesCount,
	promise,
}: {
	filesCount: number;
	promise: Promise<T> | (() => Promise<T>);
}) {
	const run = typeof promise === "function" ? promise : () => promise;
	const t = getBrowserTranslator();
	const id = toast.loading(filesCount === 1 ? t("media.uploadOne") : t("media.uploadMany"));
	let result: T;
	try {
		await waitForNextPaint();
		result = await run();
	} catch (error) {
		toast.error(filesCount === 1 ? t("media.uploadOneFailed") : t("media.uploadManyFailed"), { id });
		throw error;
	}
	// One file showed its own error; a batch's failures are summed up here.
	// A conversion the person cancelled from its toast is no failure to report back.
	const refused = result.failed?.filter(({ reason }) => reason !== CONVERSION_CANCELLED) ?? [];
	const failed = filesCount > 1 && refused.length ? refused : null;
	if (result.cancelled) {
		toast.info(result.uploadedCount > 0
			? t("media.importCancelledAdded", { count: result.uploadedCount, total: filesCount })
			: t("media.importCancelled"), { id, ...(failed && failureSummary(failed)) });
		if (result.reusedNames?.length) toast.info(reusedMessage(result.reusedNames));
		return result;
	}
	const message = doneMessage(result);
	if (failed) {
		const summary = failureSummary(failed);
		if (result.uploadedCount > 0 || result.reusedNames?.length || result.luts?.length) {
			toast.warning(t("media.importSomeFailed", { added: result.uploadedCount, total: filesCount, failed: failed.length }), { id, ...summary });
		} else toast.error(t("media.importAllFailed", { total: filesCount }), { id, ...summary });
	} else if (message) toast.success(message, { id });
	else toast.dismiss(id);
	if ((result.uploadedCount > 0 || failed) && result.luts?.length) toast.info(lutsMessage(result.luts));
	// The summary above replaced the toast that would have said so.
	if ((result.uploadedCount > 0 || failed) && result.reusedNames?.length) toast.info(reusedMessage(result.reusedNames));
	return result;
}
