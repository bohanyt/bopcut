"use client";

// Words for media the person brought in (recorded takes get theirs by themselves): a "Get words" item
// on audio and video in the bin, and a hint for long recordings without words. Nothing is transcribed
// unless the person asks.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { getBrowserTranslator } from "@/i18n/browser";
import { useI18n } from "@/i18n/provider";
import { openFindMoments, useFindMoments } from "@/media/find-moments/store";
import type { MediaAsset } from "@/media/types";
import {
	cancelTakeWords, requestTakeWords, type TakeWordsEditor, type TakeWordsRun, type TakeWordsStatus, useTakeWordsRuns, useTakeWordsStatus,
	wordsServiceAvailable,
} from "@/recording/take-words";

/** A recording this long without words gets the hint. */
export const LONG_RECORDING_SECONDS = 5 * 60;
const DISMISSED_KEY = "words-hint-dismissed";

type WordsCandidate = Pick<MediaAsset, "id" | "name" | "type" | "words" | "hasAudio" | "duration">;

/** Audio, or video with sound: something that can be listened to. */
export const canHaveWords = (asset: Pick<MediaAsset, "type" | "hasAudio">): boolean =>
	asset.type === "audio" || (asset.type === "video" && asset.hasAudio !== false);

/** Audio, or video with sound, that has no words and is not getting them now. */
export function canGetWords(asset: WordsCandidate, status: TakeWordsStatus | undefined): boolean {
	return canHaveWords(asset) && !asset.words?.length && status !== "transcribing";
}

/** The long recordings the hint is about. */
export function longWithoutWords<T extends WordsCandidate>(assets: readonly T[], status: Record<string, TakeWordsStatus>): T[] {
	return assets.filter((asset) => canGetWords(asset, status[asset.id]) && (asset.duration ?? 0) >= LONG_RECORDING_SECONDS);
}

/** Whether the speech-to-text service is set up on the editor's server; asked again when the person comes back from adding a key. */
export function useWordsAvailable(): boolean {
	const [available, setAvailable] = useState(false);
	useEffect(() => {
		if (available) return;
		let alive = true;
		const ask = () => void wordsServiceAvailable().then((value) => { if (alive) setAvailable(value); });
		ask();
		window.addEventListener("focus", ask);
		return () => {
			alive = false;
			window.removeEventListener("focus", ask);
		};
	}, [available]);
	return available;
}

/** Asks for the words of each asset, one after another; says when each is ready. */
export function getMediaWords(editor: TakeWordsEditor, assets: readonly Pick<MediaAsset, "id" | "name">[]) {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) return;
	for (const asset of assets) {
		void requestTakeWords(editor, { projectId, mediaId: asset.id, name: asset.name }).then(() => {
			if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
			const words = editor.media.getAssets().find((entry) => entry.id === asset.id)?.words;
			const t = getBrowserTranslator();
			// An empty list: the file was read, and nobody speaks in it.
			if (words?.length === 0) toast.info(t("moments.noSpeechIn", { name: asset.name }));
			if (!words?.length) return;
			toast.success(t("assets.wordsReady", { name: asset.name }), {
				// Already reading it: the words are there.
				...(useFindMoments.getState().open?.mediaId !== asset.id && { action: { label: t("moments.title"), onClick: () => openFindMoments({ projectId, mediaId: asset.id }) } }),
			});
		});
	}
}

function readDismissed(): string[] {
	try {
		const value = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
		return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
	} catch {
		return [];
	}
}

function dismiss(projectId: string) {
	try {
		localStorage.setItem(DISMISSED_KEY, JSON.stringify([...readDismissed().filter((id) => id !== projectId), projectId].slice(-200)));
	} catch {
		// Not kept: it shows again next time.
	}
}

/** What a take asked for words is at: waiting its turn, heard, or heard in parts. */
export function takeWordsLine(run: TakeWordsRun, t: ReturnType<typeof useI18n>["t"]): string {
	if (run.waiting) return t("assets.wordsWaiting");
	if (run.part !== undefined && run.parts !== undefined && run.parts > 1) return t("assets.gettingWordsPart", { part: run.part, parts: run.parts });
	return t("assets.gettingWords");
}

/** In the Media tab: each file of this project whose words are coming, how far, and Cancel. */
export function WordsProgress() {
	const { t } = useI18n();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const runs = useTakeWordsRuns();
	const shown = Object.entries(runs).filter(([, run]) => run.projectId === projectId);
	if (!shown.length) return null;
	return (
		<ul role="status" data-words-progress className="bg-muted/50 mb-2 flex flex-col gap-1 rounded-md border p-2 text-xs">
			{shown.map(([mediaId, run]) => (
				<li key={mediaId} className="flex min-w-0 items-center gap-2">
					<span className="min-w-0 flex-1 truncate" title={run.name}>
						<span className="font-medium">{run.name}</span>
						<span className="text-muted-foreground"> · {takeWordsLine(run, t)}</span>
					</span>
					<Button
						type="button" size="sm" variant="ghost" className="h-6 shrink-0 px-2 text-xs"
						aria-label={t("assets.cancelWords", { name: run.name })}
						onClick={() => cancelTakeWords(mediaId)}
					>
						{t("common.cancel")}
					</Button>
				</li>
			))}
		</ul>
	);
}

/** In the Media tab: long recordings without words, and what words give. Dismissed once per project. */
export function WordsHint() {
	const { t } = useI18n();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const assets = useEditor((e) => e.media.getAssets());
	const status = useTakeWordsStatus();
	const available = useWordsAvailable();
	const [dismissed, setDismissed] = useState(() => (projectId ? readDismissed().includes(projectId) : false));
	const long = longWithoutWords(assets, status);
	if (!projectId || dismissed || long.length === 0) return null;
	return (
		<div role="note" data-words-hint className="bg-muted/50 mt-2 flex flex-col gap-1.5 rounded-md border p-2.5 text-xs">
			<p className="font-medium">{long.length === 1 ? t("wordsHint.one", { name: long[0].name }) : t("wordsHint.many", { count: long.length })}</p>
			<p className="text-muted-foreground">{t("wordsHint.why")} {available ? "" : t("wordsHint.setup")}</p>
			<div className="flex flex-wrap gap-1.5">
				{available ? (
					<Button type="button" size="sm" className="h-7 text-xs" onClick={() => getMediaWords(editor, long)}>
						{long.length === 1 ? t("assets.getWords") : t("assets.getWordsCount", { count: long.length })}
					</Button>
				) : (
					<Button asChild size="sm" variant="outline" className="h-7 text-xs">
						<a href="/?tab=accounts" target="_blank" rel="noreferrer">{t("wordsHint.openSetup")}</a>
					</Button>
				)}
				<Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { dismiss(projectId); setDismissed(true); }}>
					{t("wordsHint.dismiss")}
				</Button>
			</div>
		</div>
	);
}
