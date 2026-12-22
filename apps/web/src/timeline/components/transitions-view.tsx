"use client";

// The Transitions tab: every kind as a tile, for the cut being worked on. A click puts it there, a drag
// puts it at any other cut on the timeline; below the tiles are the length, the easing and the settings,
// as in the picker at a cut (transition-picker.tsx).
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import type { TransitionType } from "@/agent/clip-transition";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef, SceneTracks, TimelineTrack } from "@/timeline";
import { isCompoundScene } from "@/timeline/compound";
import { TICKS_PER_SECOND } from "@/wasm";
import { clipTransitionOf } from "@/timeline/transition-link";
import type { EditorStyle } from "@/editor/editor-style";
import { dropTransition, lastTransitionType, TRANSITION_MENU_GROUPS } from "./transition-menu";
import { cutsWithoutTransition, KindTile, KindTiles, PickerBody, TileStyles } from "./transition-picker";

type Cuts = ReturnType<typeof cutsWithoutTransition>;
const NONE: ReadonlySet<string> = new Set();
/** A track's cuts, kept while the track is the same: the playhead asks for them on every frame it moves. */
const cutsByTrack = new WeakMap<TimelineTrack, { frameTicks: number; cuts: Cuts }>();

function cutsOf(track: TimelineTrack, frameTicks: number): Cuts {
	const known = cutsByTrack.get(track);
	if (known?.frameTicks === frameTicks) return known.cuts;
	const cuts = cutsWithoutTransition({ track, withTransition: NONE, frameTicks });
	cutsByTrack.set(track, { frameTicks, cuts });
	return cuts;
}

/**
 * The cut the tab is for, as the track and clip after it: a selected clip's (into it, else out of it), else the
 * one nearest the playhead on Main, else on the video tracks above. Captions often touch: their cuts are not
 * offered here, only by a drag or their own menu. Null when no clips touch.
 */
export function transitionTarget({ tracks, selected, playhead, frameTicks }: {
	tracks: SceneTracks;
	selected: readonly ElementRef[];
	playhead: () => number;
	frameTicks: number;
}): readonly [trackId: string, clipId: string] | null {
	const lanes = [tracks.main, ...tracks.overlay].filter(({ type }) => type !== "text");
	for (const { trackId, elementId } of selected) {
		const lane = lanes.find(({ id }) => id === trackId);
		const cuts = lane ? cutsOf(lane, frameTicks) : [];
		const cut = cuts.find(({ after }) => after.id === elementId) ?? cuts.find(({ before }) => before.id === elementId);
		if (cut) return [trackId, cut.after.id];
	}
	const near = (among: readonly TimelineTrack[]) => {
		const cuts = among.flatMap((lane) => cutsOf(lane, frameTicks).map((cut) => ({ trackId: lane.id, cut })));
		if (cuts.length === 0) return null;
		const time = playhead();
		const { trackId, cut } = cuts.reduce((best, next) => (Math.abs(next.cut.at - time) < Math.abs(best.cut.at - time) ? next : best));
		return [trackId, cut.after.id] as const;
	};
	return near([tracks.main]) ?? near(tracks.overlay.filter(({ type }) => type === "video"));
}

function currentTarget(editor: EditorCore) {
	const scene = editor.scenes.getActiveSceneOrNull();
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	if (!scene || !fps || isCompoundScene(scene)) return null;
	return transitionTarget({
		tracks: scene.tracks,
		selected: editor.selection.getSelectedElements(),
		playhead: () => editor.playback.getCurrentTime(),
		frameTicks: (TICKS_PER_SECOND * fps.denominator) / fps.numerator,
	});
}

/**
 * The shortcut: the kind last picked, at the cut the tab is for (a selected clip's, else the one nearest the
 * playhead), in place of another kind there. One Undo step. The selection stays: with the clip selected, the
 * next press after going to another cut would still be for this one.
 */
export async function addLastTransition({ editor, t, style }: { editor: EditorCore; t: ReturnType<typeof useI18n>["t"]; style: EditorStyle }): Promise<void> {
	const target = currentTarget(editor);
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!target || !scene) {
		toast.info(t("transitionMenu.needsTwoClips"), { id: "add-transition" });
		return;
	}
	const [trackId, elementId] = target;
	const type = lastTransitionType();
	if (clipTransitionOf({ tracks: scene.tracks, elementId })?.type === type) {
		const kind = TRANSITION_MENU_GROUPS.flat().find((kind) => kind.type === type);
		toast.info(t("transitionMenu.already", { kind: kind ? t(kind.labelKey) : type }), { id: "add-transition" });
		return;
	}
	await dropTransition({ editor, t, style, elementId, trackId, type, select: false });
}

export function TransitionsView() {
	const { t } = useI18n();
	const editor = useEditor();
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const target = useEditor(currentTarget);
	const track = target && scene && [scene.tracks.main, ...scene.tracks.overlay].find(({ id }) => id === target[0]);
	const element = track && track.elements.find(({ id }) => id === target[1]);
	if (!track || !element) {
		return (
			<div className="flex h-full flex-col gap-2 overflow-y-auto p-3" data-transitions-empty>
				<TileStyles />
				<p className="text-muted-foreground text-xs">{t("transitionMenu.needsTwoClips")}</p>
				<KindTiles
					id="transitions"
					inPanel
					render={(kinds) => kinds.map(({ type, labelKey }) => <KindTile key={type} kind={type} label={t(labelKey)} pressed={false} disabled onClick={() => {}} />)}
				/>
			</div>
		);
	}
	const dragOf = (transition: TransitionType, name: string) => ({
		onDragStart: ({ dataTransfer }: React.DragEvent) =>
			editor.timeline.dragSource.begin({ dataTransfer, dragData: { id: transition, name, type: "transition", transition } }),
		onDragEnd: () => editor.timeline.dragSource.end(),
	});
	return <PickerBody element={element} track={track} dragOf={dragOf} />;
}
