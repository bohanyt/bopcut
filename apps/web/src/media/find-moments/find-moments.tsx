"use client";

// Find moments (#1725): the words of one recording in place of the bin, with the recording in the source view
// beside them.
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { isClipMedia } from "@/media/media-utils";
import { canHaveWords, getMediaWords, takeWordsLine, useWordsAvailable } from "@/media/media-words";
import { onSource, useSourcePlayback, useSourceView } from "@/media/source-view";
import type { ClipMediaAsset } from "@/media/types";
import { cancelTakeWords, useTakeWordsRuns, useTakeWordsStatus } from "@/recording/take-words";
import { formatTime } from "@/retrieval/time";
import { MomentsList } from "./moments-list";
import { closeFindMoments, openFindMoments, useFindMoments } from "./store";
import { Transcript } from "./transcript";
import { momentOf, useMoments } from "./use-moments";

export function FindMoments({ mediaId }: { mediaId: string }) {
	const { t } = useI18n();
	const asset = useEditor((e) => e.media.getAssets().filter(isClipMedia).find(({ id }) => id === mediaId) ?? null);
	const state = useEditor((e) => (asset ? "here" : e.media.isLoadingMedia() ? "loading" : e.media.getMissingMedia().some(({ id }) => id === mediaId) ? "offline" : "gone"));
	// Deleted, or brought back by nothing: the bin again, as the source view goes back to the timeline.
	useEffect(() => {
		if (state === "gone") closeFindMoments();
	}, [state]);

	const top = <Top mediaId={mediaId} asset={asset} />;
	if (asset?.words?.length) return <Transcript key={mediaId} asset={asset} words={asset.words} topSlot={top} />;
	return (
		<div className="flex h-full min-h-0 flex-col">
			<div className="shrink-0 border-b p-2">{top}</div>
			<div className="flex min-h-0 flex-1 flex-col items-start gap-2 overflow-y-auto p-3 text-sm" data-moments-state="">
				{asset ? <><WithoutWords asset={asset} /><MomentsWithoutWords asset={asset} /></> : state !== "gone" && <p role="status" className="text-muted-foreground">{t(state === "offline" ? "moments.offline" : "moments.loading")}</p>}
			</div>
		</div>
	);
}

/** Back to the bin, and which recording this is: another one is picked here. */
function Top({ mediaId, asset }: { mediaId: string; asset: ClipMediaAsset | null }) {
	const { t } = useI18n();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets());
	const recordings = assets.filter(isClipMedia).filter(canHaveWords);
	const back = () => {
		// The bin shows where the recording is in it.
		if (asset) useAssetsPanelStore.getState().requestRevealMedia(mediaId);
		closeFindMoments();
		// The button goes: from a keyboard, on from the panel's tab and not from the top of the page.
		document.querySelector<HTMLElement>("[data-place-tab='media'], [data-rail][aria-selected='true']")?.focus({ preventScroll: true });
	};
	return (
		<div className="flex min-w-0 items-center gap-1">
			<Button variant="ghost" size="sm" className="h-7 shrink-0 gap-0.5 px-1.5 text-xs pointer-coarse:h-9" data-moments-back="" aria-label={t("moments.back")} title={t("moments.back")} onClick={back}>
				<ChevronLeft aria-hidden="true" className="size-4" />
				{t("assets.media")}
			</Button>
			{asset && (
				<Select
					value={mediaId}
					onValueChange={(id) => {
						const projectId = editor.project.getActiveOrNull()?.metadata.id;
						if (projectId) openFindMoments({ projectId, mediaId: id, view: useFindMoments.getState().view });
					}}
				>
					<SelectTrigger variant="outline" className="min-w-0 flex-1 text-xs pointer-coarse:h-9" aria-label={t("moments.recording")}>
						<SelectValue>{asset.name}</SelectValue>
					</SelectTrigger>
					<SelectContent>
						{recordings.map(({ id, name, duration, words }) => (
							<SelectItem key={id} value={id}>
								{name}
								<span className="text-muted-foreground">
									{duration ? ` · ${formatTime(Math.floor(duration))}` : ""}{words ? "" : ` · ${t("moments.noWordsYet")}`}
								</span>
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			)}
		</div>
	);
}

/** Moments are proposed and kept without words too: they can be judged before the words come. */
function MomentsWithoutWords({ asset }: { asset: ClipMediaAsset }) {
	const duration = asset.duration ?? 0;
	const { moments, used, said, setSaid, add, decide } = useMoments({ asset, duration, words: NO_WORDS });
	const marks = useSourceView((state) => state.marks);
	const playing = useSourcePlayback((state) => state.playing);
	const chosen = marks.in !== null && marks.out !== null ? momentOf(moments, { from: marks.in, to: marks.out }) : null;
	if (!moments.length) return null;
	return (
		<div className="-mx-3 self-stretch border-t">
			<MomentsList asset={asset} duration={duration} moments={moments} used={used} chosen={chosen?.id ?? null} playing={playing}
				onPlay={(moment) => {
					if (playing && chosen === moment) return onSource(asset.id, (controls) => controls.pause());
					setSaid(null);
					useSourceView.getState().open(asset.id, { focus: false });
					useSourceView.getState().setMarks({ in: moment.start, out: moment.end });
					onSource(asset.id, (controls) => controls.playRange?.(moment.start, moment.end));
				}}
				onAdd={(picked) => add(picked.map(({ start, end }) => ({ from: start, to: end })))} onDecide={(decision) => void decide(decision)} />
			{said && <p role="status" className="border-t p-2 text-xs" data-added="">{said}</p>}
		</div>
	);
}
const NO_WORDS: never[] = [];

/** Why there is nothing to read yet, and what can be done about it. */
function WithoutWords({ asset }: { asset: ClipMediaAsset }) {
	const { t } = useI18n();
	const editor = useEditor();
	const run = useTakeWordsRuns((runs) => runs[asset.id]);
	const failed = useTakeWordsStatus((status) => status[asset.id] === "failed");
	const available = useWordsAvailable();
	// The recording is beside this too: it can be watched and marked while its words come.
	useEffect(() => useSourceView.getState().open(asset.id, { focus: false }), [asset.id]);

	const say = (text: string, action?: ReactNode) => <><p role="status">{text}</p>{action}</>;
	const get = (label: string) => <Button size="sm" className="pointer-coarse:h-9" data-get-words="" onClick={() => getMediaWords(editor, [asset])}>{label}</Button>;
	if (run) {
		return say(takeWordsLine(run, t), <Button size="sm" variant="outline" className="pointer-coarse:h-9" onClick={() => cancelTakeWords(asset.id)}>{t("common.cancel")}</Button>);
	}
	if (failed) return say(t("timeline.wordsFailed"), available && get(t("common.retry")));
	// Read, and nobody speaks; perhaps another audio track does.
	if (asset.words) return say(t("moments.noSpeech"), available && get(t("assets.getWords")));
	if (available) return say(t("moments.getWordsFirst"), get(t("assets.getWords")));
	return say(`${t("moments.getWordsFirst")} ${t("wordsHint.setup")}`, (
		<Button asChild size="sm" variant="outline" className="pointer-coarse:h-9"><a href="/?tab=accounts" target="_blank" rel="noreferrer">{t("wordsHint.openSetup")}</a></Button>
	));
}
