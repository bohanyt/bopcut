import { getBrowserTranslator } from "@/i18n/browser";
import { toast } from "sonner";

export interface MediaUploadToastResult {
	uploadedCount: number;
	assetNames?: string[];
	/** Files that were already in Media: the existing assets were used instead of a second copy. */
	reusedNames?: string[];
	/** The person cancelled the import: the files added before it stopped stay. */
	cancelled?: boolean;
}

function reusedMessage(names: string[]): string {
	return names.length === 1
		? getBrowserTranslator()("media.alreadyInBinNamed", { name: names[0] })
		: getBrowserTranslator()("media.alreadyInBinMany", { count: names.length });
}

function waitForNextPaint(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => {
			requestAnimationFrame(() => resolve());
		});
	});
}

/** What the finished toast says; null when nothing was added or reused (each failure already showed its own error). */
function doneMessage({ uploadedCount, assetNames, reusedNames }: MediaUploadToastResult): string | null {
	const t = getBrowserTranslator();
	if (uploadedCount === 1) return assetNames?.[0] ? t("media.uploadedNamed", { name: assetNames[0] }) : t("media.uploadedOne");
	if (uploadedCount > 1) return t("media.uploadedMany", { count: uploadedCount });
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
	if (result.cancelled) {
		toast.info(result.uploadedCount > 0
			? t("media.importCancelledAdded", { count: result.uploadedCount, total: filesCount })
			: t("media.importCancelled"), { id });
		if (result.reusedNames?.length) toast.info(reusedMessage(result.reusedNames));
		return result;
	}
	const message = doneMessage(result);
	if (message) toast.success(message, { id });
	else toast.dismiss(id);
	if (result.uploadedCount > 0 && result.reusedNames?.length) toast.info(reusedMessage(result.reusedNames));
	return result;
}
