// Word timings for a take after it is saved, fetched in the background through the editor's server
// (which holds the speech-to-text key). With words, resizing a take snaps to word edges, a cut inside
// a word warns, and the agent's transcript tools can read the take.
import { toast } from "sonner";
import { create } from "zustand";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { storageService } from "@/services/storage/service";

/** What the editor needs: the media it has, and a way to give a media its words. */
export type TakeWordsEditor = {
	media: {
		getAssets(): ReadonlyArray<{ id: string; words?: SourceWord[] }>;
		setMediaWords(args: { id: string; words: SourceWord[] | undefined }): void;
	};
	project: { getActiveOrNull(): { metadata: { id: string } } | null };
};

type Deps = {
	fetchImpl?: typeof fetch;
	store?: (args: { projectId: string; id: string; words: SourceWord[] }) => Promise<void>;
	warn?: (detail: string) => void;
};

/** A take whose words are being fetched, or could not be. A take with words has them on its media. */
export type TakeWordsStatus = "transcribing" | "failed";
/** The word status of takes by media id, for the mark on a take's clip. */
export const useTakeWordsStatus = create<Record<string, TakeWordsStatus>>(() => ({}));

function setStatus(mediaId: string, status: TakeWordsStatus | null) {
	useTakeWordsStatus.setState((current) => {
		const { [mediaId]: _, ...rest } = current;
		return status ? { ...rest, [mediaId]: status } : rest;
	}, true);
}

let available: Promise<boolean> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let warned = false;

/** Asked once per page: whether the server has a speech-to-text service set up. */
export function wordsServiceAvailable(fetchImpl: typeof fetch = fetch): Promise<boolean> {
	return isAvailable(fetchImpl);
}

function isAvailable(fetchImpl: typeof fetch): Promise<boolean> {
	available ??= fetchImpl("/api/agent/words", { cache: "no-store" })
		.then((response) => response.json())
		.then((body) => (body as { available?: unknown })?.available === true, () => false);
	return available;
}

function warnOnce(detail: string) {
	if (warned) return;
	warned = true;
	const t = getBrowserTranslator();
	toast.warning(t("recording.wordsFailed"), { description: localizeErrorDetail(detail, t) });
}

/**
 * Fetches the words of a saved take, one take at a time. Nothing happens without a service, or when
 * the take already has words. The words are stored for the take's project; the editor shows them
 * when that project is still open.
 */
export function requestTakeWords(editor: TakeWordsEditor, take: { projectId: string; mediaId: string; name: string }, deps: Deps = {}): Promise<void> {
	const run = queue.catch(() => {}).then(() => fetchTakeWords(editor, take, deps));
	queue = run;
	return run.catch((error) => {
		setStatus(take.mediaId, "failed");
		console.error("Take words failed:", error);
	});
}

async function fetchTakeWords(editor: TakeWordsEditor, { projectId, mediaId, name }: { projectId: string; mediaId: string; name: string }, deps: Deps) {
	const fetchImpl = deps.fetchImpl ?? fetch;
	if (!(await isAvailable(fetchImpl))) return;
	const open = () => editor.project.getActiveOrNull()?.metadata.id === projectId;
	if (open() && editor.media.getAssets().find((asset) => asset.id === mediaId)?.words?.length) return;
	setStatus(mediaId, "transcribing");
	const response = await fetchImpl("/api/agent/words", {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, mediaId, name }),
	});
	const body = await response.json().catch(() => null) as { words?: unknown; error?: unknown } | null;
	const words = response.ok ? parseSourceWords(body?.words) : null;
	if (!words) {
		setStatus(mediaId, "failed");
		(deps.warn ?? warnOnce)(typeof body?.error === "string" ? body.error : `HTTP ${response.status}`);
		return;
	}
	await (deps.store ?? ((args) => storageService.setMediaWords(args)))({ projectId, id: mediaId, words });
	if (open() && editor.media.getAssets().some((asset) => asset.id === mediaId)) editor.media.setMediaWords({ id: mediaId, words });
	setStatus(mediaId, null);
}

/** For tests: forget the answer about the service and any queued take. */
export function resetTakeWords() {
	available = null;
	queue = Promise.resolve();
	warned = false;
	useTakeWordsStatus.setState({}, true);
}
