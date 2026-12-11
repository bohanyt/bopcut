import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { fetchWebMedia } from "./web-drop";

/** The groups a drop takes: every image of a selection where many files are welcome, else the first. */
export function dropGroups({ groups, multiple }: { groups: string[][]; multiple: boolean }): string[][] {
	return multiple ? groups : groups.slice(0, 1);
}

/**
 * The files of media dropped or pasted from a web page: one group of candidate links per image (see
 * mediaGroupsFrom), fetched together while a toast says so, since a fetch can take seconds, and kept in
 * the selection's order. What could not be had is said after, with the last known reason. Empty when
 * the import was cancelled.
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
		const results = await Promise.all(groups.map((group) => fetchWebMedia(group, signal)));
		if (signal.aborted) return [];
		for (const result of results) {
			if (result.file) files.push(result.file);
			else error = result.error ?? error;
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
