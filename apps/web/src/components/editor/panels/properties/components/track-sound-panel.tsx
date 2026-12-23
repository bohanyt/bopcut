"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import type { EditorCore } from "@/core";
import { PanelTitle } from "@/components/editor/panel-title";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { usePhoneSheet } from "@/components/editor/phone-sheet";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { readAudioChain } from "@/media/audio-chain";
import { trackAudioFx, trackHasEffects } from "@/media/track-sound";
import type { TimelineTrack } from "@/timeline";
import { isPhoneLayout } from "@/timeline/components/layout";
import { AudioEffectsTab, audioFxNameKey } from "./audio-effects-tab";

/** Shows a track's sound effects in Properties (on a phone, in the sheet), in place of a clip's settings. */
export function openTrackSound(editor: EditorCore, trackId: string): void {
	editor.selection.clearSelection();
	usePropertiesStore.getState().showTrackSound(trackId);
	if (isPhoneLayout()) usePhoneSheet.getState().setSheet("properties");
}

/** The names of a track's effects, in the order they run. */
export function trackEffectNames(track: TimelineTrack, t: ReturnType<typeof useI18n>["t"]): string {
	const params = trackAudioFx(track);
	return readAudioChain(params).map((fx) => t(audioFxNameKey(fx, params))).join(" → ");
}

/** The sound effects of a whole track (media/track-sound), as the Audio effects tab shows a clip's. */
export function TrackSoundPanel({ track }: { track: TimelineTrack }) {
	const { t } = useI18n();
	const editor = useEditor();
	const showTrackSound = usePropertiesStore((state) => state.showTrackSound);
	return (
		<div className="panel bg-background flex h-full flex-col overflow-hidden rounded-sm border" data-track-sound={track.id}>
			<PanelTitle panel="properties" detail={track.name} />
			<div className="flex shrink-0 items-start gap-2 border-b px-3.5 py-2.5">
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<h2 className="truncate text-sm font-medium">{t("trackSound.title", { name: track.name })}</h2>
					<p className="text-muted-foreground text-xs text-pretty">{t("trackSound.hint")}</p>
				</div>
				<Button variant="ghost" size="icon" className="-mr-1.5 shrink-0" aria-label={t("trackSound.close")} title={t("trackSound.close")} onClick={() => showTrackSound(null)}>
					<HugeiconsIcon icon={Cancel01Icon} />
				</Button>
			</div>
			{track.locked && (
				<div role="note" className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm">
					<span>{t("clipMenu.trackLocked")}</span>
					<Button size="sm" variant="outline" onClick={() => editor.timeline.toggleTrackLock({ trackId: track.id })}>{t("timeline.unlockTrack")}</Button>
				</div>
			)}
			<ScrollArea className="min-h-0 flex-1 scrollbar-hidden">
				<div inert={track.locked} className={track.locked ? "opacity-60" : undefined}>
					<AudioEffectsTab key={track.id} track={track} />
				</div>
			</ScrollArea>
		</div>
	);
}

/** Below a clip's own effects: those of its whole track, or the way to add some. */
export function TrackSoundLink({ trackId }: { trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const track = useEditor((e) => e.timeline.getTrackById({ trackId }));
	if (!track) return null;
	const has = trackHasEffects(track);
	return (
		<button
			type="button"
			data-track-sound-link=""
			className="hover:bg-accent focus-visible:ring-ring flex w-full items-center gap-2 border-t px-3.5 py-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset"
			onClick={() => openTrackSound(editor, trackId)}
		>
			<span className="flex min-w-0 flex-1 flex-col">
				<span>{t("trackSound.title", { name: track.name })}</span>
				<span className="text-muted-foreground truncate text-xs">{has ? trackEffectNames(track, t) : t("trackSound.none")}</span>
			</span>
			<HugeiconsIcon icon={ArrowRight01Icon} className="text-muted-foreground size-4 shrink-0" />
		</button>
	);
}
