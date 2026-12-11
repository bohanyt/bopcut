import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { fetchWebMedia } from "./web-drop";

/**
 * The files of media dropped or pasted from a web page: one group of candidate links per image (see
 * mediaGroupsFrom), fetched in order while a toast says so, since a fetch can take seconds. What could
 * not be had is said after, with the last reason. Empty when the import was cancelled.
 */
export async function fetchDroppedMedia({ groups, signal, kind }: {
	groups: string[][];
	signal: AbortSignal;
	kind: "drop" | "paste";
}): Promise<File[]> {
	if (groups.length === 0) return [];
	const t = getBrowserTranslator();
	const loading = toast.loading(t("media.fetchingWeb"));
	const files: File[] = [];
	let error: string | undefined;
	try {
		for (const group of groups) {
			const result = await fetchWebMedia(group, signal);
			if (signal.aborted) return [];
			if (result.file) files.push(result.file);
			else error = result.error;
		}
	} finally {
		toast.dismiss(loading);
	}
	const failed = groups.length - files.length;
	if (failed > 0) {
		const title = groups.length > 1
			? t("media.dropManyFailed", { count: failed, total: groups.length })
			: t(kind === "paste" ? "media.pasteFailed" : "media.dropFailed");
		toast.error(title, { description: error ? localizeErrorDetail(error, t) : undefined });
	}
	return files;
}
