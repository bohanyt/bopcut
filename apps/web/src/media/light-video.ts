// The light version of an online video whose link was dropped or pasted: a small copy that arrives in seconds
// and is edited at once, while its full quality downloads (media/full-versions.ts) (#2053).
import { toast } from "sonner";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { retrieve, retrievedFileUrl } from "@/retrieval/client";
import type { LinkInfo } from "@/retrieval/server";
import type { WholeVideo } from "@/retrieval/whole-video";
import type { FetchProgress } from "./convert-progress";
import { fetchStatus, needsSetup } from "./fetch-status";
import { markLight } from "./light-version";
import { setupAction } from "./processing";

/** How the server starts its answer about a link that is not a picture, video or sound file. */
export const NOT_A_MEDIA_FILE = "the link is not a supported image, video or sound";

const LIVE = "this link is a live stream that is still running; use it once the replay is available";

/** A file name for the title: what a file name cannot hold is left out. */
const fileNameOf = (title: string) => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150) || "video"}.mp4`;

/**
 * Fetches the light version of the video at `url`, while a toast says how far it is and offers to stop. Null
 * when it was stopped, or could not be had: that is said then, and a video too long to fetch whole is offered
 * in **Add from a link** to pick a part. With `unsure` (a page that may hold no video) nothing is said until
 * a video is found on it, and what fails before that throws.
 */
export async function fetchLightVideo({ url, signal, unsure = false }: { url: string; signal: AbortSignal; unsure?: boolean }): Promise<File | null> {
	const t = getBrowserTranslator();
	const stop = new AbortController();
	const either = AbortSignal.any([signal, stop.signal]);
	const id = `light-video-${url}`;
	let title: string | undefined, progress: FetchProgress | null = null, shown = !unsure;
	const show = () => {
		if (either.aborted || !shown) return;
		toast.loading(title ? t("videoLink.gettingNamed", { name: title }) : t("videoLink.getting"), {
			id, description: progress ? fetchStatus(t, progress) : t("videoLink.gettingHint"),
			action: { label: t("common.cancel"), onClick: () => stop.abort() },
		});
	};
	/** Ends the fetch with what is said about it. */
	const refuse = (say: () => void) => {
		stop.abort();
		toast.dismiss(id);
		say();
		return null;
	};
	try {
		show();
		const readInfo = retrieve<LinkInfo>({ kind: "info", url }, { signal: either });
		if (unsure) {
			const found = await readInfo;
			if (!found.live && !found.duration) throw new Error(NOT_A_MEDIA_FILE);
			shown = true;
		}
		// Read side by side: the title shows, and a live stream or a long video is refused, while the video comes.
		const video = retrieve<WholeVideo>({ kind: "video", quality: "light", url }, {
			signal: either, onProgress: (next) => { progress = next; show(); },
		});
		// Both may fail; the one waited for second is not left without a handler.
		video.catch(() => {});
		const info = await readInfo.catch(() => null);
		if (signal.aborted) return null;
		if (info?.live) return refuse(() => toast.error(t("videoLink.failed"), { description: localizeErrorDetail(LIVE, t) }));
		if (info?.long) {
			return refuse(() => toast.info(t("videoLink.long"), {
				description: t("videoLink.longHint"), duration: 15_000,
				action: { label: t("videoLink.pickPart"), onClick: () => useAssetsPanelStore.getState().openPartOfLink(url) },
			}));
		}
		title = info?.title;
		show();
		const { path, name, larger } = await video;
		const response = await fetch(retrievedFileUrl(path), { signal: either });
		if (!response.ok) throw new Error("the fetched file could not be read");
		const file = new File([await response.blob()], fileNameOf(name), { type: "video/mp4" });
		if (larger) markLight(file, { url, larger });
		toast.dismiss(id);
		return file;
	} catch (error) {
		toast.dismiss(id);
		if (either.aborted) return null;
		if (!shown) throw error;
		const reason = error instanceof Error ? error.message : String(error);
		toast.error(t("videoLink.failed"), { description: localizeErrorDetail(reason, t), duration: 10_000, ...(needsSetup(reason) && { action: setupAction() }) });
		return null;
	}
}
