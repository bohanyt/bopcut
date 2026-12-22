"use client";

// The "Transition in" submenu of a clip: adds, changes or removes the transition into it from the clip
// before (the same editable parts as the agents' transition op), as one Undo step.
import { Fragment } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Exchange01Icon } from "@hugeicons/core-free-icons";
import {
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuRadioGroup,
	ContextMenuRadioItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { toastLockedClips } from "@/timeline/locked-toast";
import { useEditor } from "@/editor/use-editor";
import type { EditorCore } from "@/core";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import type { TimelineElement } from "@/timeline";
import { isCompoundScene } from "@/timeline/compound";
import { clipTransitionOf, holdsLastPicture, isTransitionPart, nextTransition, transitionRoom, type TransitionCurve, type TransitionExtras } from "@/timeline/transition-link";
import { isPreviewPlaying, playSpanOnce, transitionPreviewSpan } from "@/timeline/play-span";
import { type EditorStyle, playsTransitionOnPick } from "@/editor/editor-style";
import { TICKS_PER_SECOND } from "@/wasm";
import type { TransitionEasing, TransitionType } from "@/agent/clip-transition";
import { isContinuationType, isMixType, LEAVING } from "@/timeline/transition-types";
import { isVisualElement } from "@/timeline/element-utils";

/** The simple kinds, in groups: over the cut; fading; sliding; moving away. */
export const SIMPLE_TRANSITION_GROUPS: Array<Array<{ type: TransitionType; labelKey: StaticMessageKey }>> = [
	[
		{ type: "flash", labelKey: "transitionMenu.flash" },
		{ type: "dip", labelKey: "transitionMenu.dip" },
	],
	[
		{ type: "crossfade", labelKey: "transitionMenu.crossfade" },
		{ type: "blur", labelKey: "transitionMenu.blur" },
	],
	[
		{ type: "slide-left", labelKey: "transitionMenu.slideLeft" },
		{ type: "slide-right", labelKey: "transitionMenu.slideRight" },
		{ type: "slide-up", labelKey: "transitionMenu.slideUp" },
		{ type: "slide-down", labelKey: "transitionMenu.slideDown" },
		{ type: "whip", labelKey: "transitionMenu.whip" },
	],
	[
		{ type: "zoom-in", labelKey: "transitionMenu.zoomIn" },
		{ type: "zoom-out", labelKey: "transitionMenu.zoomOut" },
		{ type: "spin", labelKey: "transitionMenu.spin" },
	],
];
/** The stylised kinds: the compositor mixes the two clips (timeline/transition-types.ts, MIX_TYPES). */
export const STYLISED_TRANSITIONS: Array<{ type: TransitionType; labelKey: StaticMessageKey }> = [
	{ type: "wipe", labelKey: "transitionMenu.wipe" },
	{ type: "circle", labelKey: "transitionMenu.circle" },
	{ type: "cross-zoom", labelKey: "transitionMenu.crossZoom" },
	{ type: "film-burn", labelKey: "transitionMenu.filmBurn" },
	{ type: "glitch", labelKey: "transitionMenu.glitch" },
	{ type: "warp", labelKey: "transitionMenu.warp" },
	{ type: "pixelize", labelKey: "transitionMenu.pixelize" },
	{ type: "ripple", labelKey: "transitionMenu.ripple" },
	{ type: "burn", labelKey: "transitionMenu.burn" },
	{ type: "cube", labelKey: "transitionMenu.cube" },
];
/** Every kind, in groups: the simple ones, then the stylised. */
export const TRANSITION_MENU_GROUPS = [...SIMPLE_TRANSITION_GROUPS, STYLISED_TRANSITIONS];
const DURATIONS = [0.2, 0.3, 0.5, 1];
const EASINGS: Array<{ easing: TransitionEasing; labelKey: StaticMessageKey }> = [
	{ easing: "linear", labelKey: "transitionMenu.even" },
	{ easing: "ease-in-out", labelKey: "transitionMenu.smooth" },
];

/** "More transitions…" in a clip's menu: the clip whose picker opens at its cut (transition-picker.tsx). */
export const useTransitionPickerRequest = create<{ clip: { trackId: string; elementId: string } | null }>(() => ({ clip: null }));

/** The kind, length and easing last chosen, for the next transition (the kind: for the shortcut's). */
const FIRST_CHOICE = { type: "crossfade", duration: 0.5, easing: "linear" } as const;
const useTransitionChoice = create<{ type: TransitionType; duration: number; easing: TransitionEasing }>(() => FIRST_CHOICE);
/** The kind of transition last picked or dropped; a crossfade before the first. */
export const lastTransitionType = () => useTransitionChoice.getState().type;

/** Tests: the first length and easing again. */
export function resetTransitionChoice(): void {
	useTransitionChoice.setState(FIRST_CHOICE);
}

/**
 * Why the menu could not add a transition, in the person's language. The op's errors are written for
 * agents, in English, and some name a clip: each is told by its fixed ending, so a clip's name cannot pick
 * another sentence. One the menu does not expect gets a plain sentence instead of that text.
 */
export function transitionErrorMessage({ t, error }: { t: ReturnType<typeof useI18n>["t"]; error: string }): string {
	if (error.endsWith("(use flash or dip)")) return t("transitionMenu.noFootage");
	if (error.endsWith(" is shorter than two frames")) return t("transitionMenu.tooShort");
	if (/\((?:slide-[a-z]+|whip) would replace it\)$/.test(error)) return t("transitionMenu.slideMoves");
	if (error === "transition: the source is on a hidden track" || error === "transition: the incoming clip is a hidden clip") return t("transitionMenu.hidden");
	if (error === "transition: no clip ends where this one starts on its track") return t("transitionMenu.needsClipBefore");
	if (error.endsWith(" cannot blur (use another kind)")) return t("transitionMenu.noBlur");
	return t("transitionMenu.notAdded");
}

/**
 * Sets the transition into the clip `elementId` (or removes it, `none`) with the transition op, as one
 * Undo step that selects the clip. An error is shown as a toast.
 */
export async function applyClipTransition({
	editor,
	t,
	elementId,
	trackId,
	type,
	duration,
	easing,
	params,
	color,
	preview = false,
	select = true,
}: TransitionExtras & {
	editor: EditorCore;
	t: ReturnType<typeof useI18n>["t"];
	elementId: string;
	trackId: string;
	type: TransitionType | "none";
	duration: number;
	/** Even, Smooth, or the curve an agent gave the transition (kept when another kind or length is picked). */
	easing: TransitionCurve;
	/** Play the new transition once, around its cut (unless playback is already running). */
	preview?: boolean;
	/** Select the clip after the cut; else the selection stays as it is. */
	select?: boolean;
}): Promise<void> {
	const project = editor.project.getActiveOrNull();
	const open = editor.scenes.getActiveSceneOrNull();
	if (!project || !open) return;
	const { lockedTransitionParts, setClipTransition, withoutClipTransition } = await import("@/agent/clip-transition");
	// Another scene opened while the code loaded: the pick was for the one that was open.
	if (editor.scenes.getActiveSceneOrNull()?.id !== open.id) return;
	// Read again after the import: the timeline may have changed meanwhile.
	const scenes = editor.scenes.getScenes();
	const before = scenes.find(({ id }) => id === open.id)?.tracks;
	if (!before) return;
	// A transition with a locked part (on a locked transition track, say) is neither changed nor removed.
	const locked = lockedTransitionParts({ tracks: before, elementId });
	if (locked > 0) {
		toastLockedClips(locked);
		return;
	}
	const canvas = editor.project.getCanvasSize();
	let after = before;
	if (type === "none") {
		after = withoutClipTransition({ tracks: before, elementId, canvas });
	} else {
		const result = setClipTransition({ scenes, sceneId: open.id, elementId, type, duration, easing, params, color, canvas, fps: project.settings.fps });
		if ("error" in result) {
			toast.error(t("transitionMenu.failed"), { description: transitionErrorMessage({ t, error: result.error }) });
			return;
		}
		after = result.tracks;
		if (result.shortened) {
			// Why: the footage the clip before has left, when that is shorter than the clip itself.
			const room = transitionRoom({ tracks: before, scenes: editor.scenes.getScenes(), elementId, fps: project.settings.fps });
			const byFootage = isContinuationType(type) && room?.continuation != null && room.continuation < room.any;
			toast.info(t("transitionMenu.shortened", { seconds: Math.round(result.duration * 100) / 100 }), {
				description: t(byFootage ? "transitionMenu.shortenedFootage" : "transitionMenu.shortenedClip"),
			});
		}
	}
	if (after === before) return;
	editor.command.execute({
		command: new TracksSnapshotCommand({ before, after, ripples: false, ...(select && { selectedElements: [{ trackId, elementId }] }) }),
	});
	// Not over the person's own playback; a pick during the last one's preview plays the new one.
	if (preview && type !== "none" && (!editor.playback.getIsPlaying() || isPreviewPlaying(editor.playback))) {
		const span = transitionPreviewSpan({ tracks: after, elementId });
		if (span) playSpanOnce(editor.playback, span);
	}
}

/**
 * The transition `type` dropped at the cut into the clip `elementId`: with the length and easing a pick in
 * the menu would give it, and played once as a pick is.
 */
export function dropTransition({ editor, t, style, elementId, trackId, type, select }: {
	editor: EditorCore;
	t: ReturnType<typeof useI18n>["t"];
	style: EditorStyle;
	elementId: string;
	trackId: string;
	type: TransitionType;
	select?: boolean;
}): Promise<void> {
	const scene = editor.scenes.getActiveSceneOrNull();
	const own = scene ? clipTransitionOf({ tracks: scene.tracks, elementId }) : null;
	useTransitionChoice.setState({ type });
	const kept: TransitionExtras = own?.type === type ? { ...(own.params && { params: own.params }), ...(own.color && { color: own.color }) } : {};
	return applyClipTransition({ editor, t, elementId, trackId, type, ...nextTransition({ own, last: useTransitionChoice.getState() }), ...kept, preview: playsTransitionOnPick(style), select });
}

/** The clip's track: only its id, kind, lock and visibility are read. */
export type ClipLane = { id: string; type: string; locked?: boolean; hidden?: boolean };

/**
 * Unlocked clips on a shown, unlocked track other than an audio one (video, image, text and other overlays),
 * outside a compound clip's own timeline, other than transition parts: the transition op takes these.
 */
export function canHaveTransition({ element, track, sceneIsCompound }: { element: TimelineElement; track: ClipLane; sceneIsCompound: boolean }): boolean {
	return !sceneIsCompound && track.type !== "audio" && !track.locked && !track.hidden && !element.locked && !isTransitionPart(element);
}

/**
 * What a clip's transition menu or picker offers and does: the transition the clip has, the kinds it can
 * take (and why some are off), the lengths and easings, and a pick applied as one Undo step. Null for a
 * clip that takes no transition.
 */
export function useTransitionChoices({ element, track }: { element: TimelineElement; track: ClipLane }) {
	const editor = useEditor();
	const { t, style } = useI18n();
	const choice = useTransitionChoice();
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps);
	if (!scene || !canHaveTransition({ element, track, sceneIsCompound: isCompoundScene(scene) })) return null;
	// The transition the clip has: its kind, length (seconds) and easing.
	const own = clipTransitionOf({ tracks: scene.tracks, elementId: element.id });
	const current: TransitionType | "none" = own?.type ?? "none";
	// A mixed kind's settings and a flash's or dip's colour stay when the length or easing changes.
	const extras: TransitionExtras = { ...(own?.params && { params: own.params }), ...(own?.color && { color: own.color }) };
	const currentSeconds = own?.duration ?? null;
	// What a pick applies: a transition the clip has keeps its own length and easing, apart from the one picked.
	const settings = (pick?: { duration?: number; easing?: TransitionCurve }) => nextTransition({ own, last: choice, pick });
	const shownEasing = settings().easing;
	// All kinds but flash and dip continue the clip that ends where this one starts, on its track.
	const frame = fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : TICKS_PER_SECOND / 30;
	const lane = [...scene.tracks.overlay, scene.tracks.main].find(({ id }) => id === track.id);
	const before = lane?.elements.filter((other) =>
		other.id !== element.id && !("hidden" in other && other.hidden) && Math.abs(other.startTime + other.duration - element.startTime) <= frame / 2,
	) ?? [];
	const hasClipBefore = before.length > 0;
	// Blur and Whip blur the clip before with an effect, which a compound clip has not.
	const canBlur = before.some((other) => isVisualElement(other));
	// How long each kind can be here (seconds): the clip's length, and the footage the clip before has left.
	const room = fps ? transitionRoom({ tracks: scene.tracks, scenes: editor.scenes.getScenes(), elementId: element.id, fps }) : null;
	const noFootage = hasClipBefore && room?.continuation === 0;
	// Under two frames long: no transition fits into it.
	const tooShort = room?.any === 0;
	/** The longest the kind `type` can be here, in seconds (null: not known). */
	const limitOf = (type: TransitionType) => (room ? (isContinuationType(type) ? room.continuation ?? 0 : room.any) : null);
	// Of the offered lengths, the one the transition has (within a frame), else the last chosen.
	const offered = currentSeconds === null ? choice.duration : DURATIONS.find((duration) => Math.abs(duration - currentSeconds) < 0.034);

	const apply = (next: { type: TransitionType | "none"; duration: number; easing: TransitionCurve } & TransitionExtras) =>
		applyClipTransition({ editor, t, elementId: element.id, trackId: track.id, ...next, preview: playsTransitionOnPick(style) });
	return {
		current,
		currentSeconds,
		offered,
		shownEasing,
		hasClipBefore,
		/** The clip before has under two frames of footage past its end: only a flash or dip fits. */
		noFootage,
		/** The transition the clip has holds the last picture of the clip before, whose footage ran out. */
		held: holdsLastPicture({ tracks: scene.tracks, elementId: element.id }),
		tooShort,
		limitOf,
		/** The length (seconds) and easing a pick applies now. */
		next: settings(),
		/** The settings of the transition the clip has, or of the kind just picked (a mixed kind's, a flash's colour). */
		extras,
		/** A kind that continues the clip before, with no clip before, no footage of it left, or one that cannot blur. */
		isOff: (type: TransitionType) => tooShort || (isContinuationType(type) && (!hasClipBefore || noFootage || (!canBlur && LEAVING[type].blur !== undefined))),
		// The same kind again keeps its settings; another kind starts from its defaults.
		pickType: (type: TransitionType | "none") => {
			if (type !== "none") useTransitionChoice.setState({ type });
			return apply({ type, ...settings(), ...(type === current ? extras : {}) });
		},
		pickDuration: (duration: number) => {
			useTransitionChoice.setState({ duration });
			// A transition the clip already has takes the new length.
			if (current !== "none") void apply({ type: current, ...settings({ duration }), ...extras });
		},
		pickEasing: (easing: TransitionEasing) => {
			useTransitionChoice.setState({ easing });
			if (current !== "none") void apply({ type: current, ...settings({ easing }), ...extras });
		},
		/** A setting of the mixed kind the clip has (a wipe's direction, ...). */
		pickSetting: (key: string, value: string | number) => {
			if (!isMixType(current)) return;
			void apply({ type: current, ...settings(), ...extras, params: { ...own?.params, [key]: value } });
		},
	};
}

/** The lengths offered (seconds), and the easings. */
export { EASINGS as TRANSITION_EASINGS };

export function TransitionMenu({ element, track, onMore }: {
	element: TimelineElement;
	track: ClipLane;
	/** "More transitions…" was chosen: the picker takes focus, so the menu gives none back. */
	onMore?: () => void;
}) {
	const { t } = useI18n();
	const choices = useTransitionChoices({ element, track });
	if (!choices) return null;
	const { current, currentSeconds, offered, shownEasing, hasClipBefore, noFootage, tooShort, isOff, pickType, pickDuration, pickEasing } = choices;
	// Why some kinds are off: a disabled item shows no tooltip.
	const offReason = tooShort ? "transitionMenu.tooShort" : !hasClipBefore ? "transitionMenu.needsClipBefore" : noFootage ? "transitionMenu.noFootage" : null;
	const pick = (value: string) => void pickType(value as TransitionType | "none");
	const items = (kinds: typeof STYLISED_TRANSITIONS) => kinds.map(({ type, labelKey }) => (
		<ContextMenuRadioItem key={type} value={type} disabled={isOff(type)}>
			{t(labelKey)}
		</ContextMenuRadioItem>
	));
	const stylised = STYLISED_TRANSITIONS.find(({ type }) => type === current);

	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={Exchange01Icon} />}>{t("transitionMenu.title")}</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				<ContextMenuRadioGroup value={current} onValueChange={pick}>
					<ContextMenuRadioItem value="none">{t("transitionMenu.none")}</ContextMenuRadioItem>
					{SIMPLE_TRANSITION_GROUPS.map((group) => (
						<Fragment key={group[0].type}>
							<ContextMenuSeparator />
							{items(group)}
						</Fragment>
					))}
				</ContextMenuRadioGroup>
				<ContextMenuSeparator />
				{/* In a menu of their own: all in one list, it is taller than most screens. */}
				<ContextMenuSub>
					<ContextMenuSubTrigger data-transition-stylised-menu>
						{stylised ? `${t("transitionMenu.stylised")} · ${t(stylised.labelKey)}` : t("transitionMenu.stylised")}
					</ContextMenuSubTrigger>
					<ContextMenuSubContent>
						<ContextMenuRadioGroup value={current} onValueChange={pick}>{items(STYLISED_TRANSITIONS)}</ContextMenuRadioGroup>
					</ContextMenuSubContent>
				</ContextMenuSub>
				{offReason && (
					<ContextMenuLabel className="max-w-56 text-xs font-normal text-muted-foreground">
						{t(offReason)}
					</ContextMenuLabel>
				)}
				<ContextMenuSeparator />
				<ContextMenuLabel className="text-xs text-muted-foreground">
					{currentSeconds !== null && offered === undefined
						? `${t("transitionMenu.length")} · ${t("transitionMenu.now", { seconds: Math.round(currentSeconds * 100) / 100 })}`
						// Without a transition, the length picked is kept for the next one.
						: t(current === "none" ? "transitionMenu.lengthNext" : "transitionMenu.length")}
				</ContextMenuLabel>
				<ContextMenuRadioGroup
					value={offered === undefined ? "" : String(offered)}
					onValueChange={(value) => pickDuration(Number(value))}
				>
					{DURATIONS.map((duration) => (
						<ContextMenuRadioItem key={duration} value={String(duration)}>{t("transitionMenu.seconds", { seconds: duration })}</ContextMenuRadioItem>
					))}
				</ContextMenuRadioGroup>
				<ContextMenuSeparator />
				<ContextMenuRadioGroup
					// The transition's own easing (none of the two for an agent's other curve); without one, the easing picked for the next.
					value={typeof shownEasing === "string" ? shownEasing : ""}
					onValueChange={(value) => pickEasing(value as TransitionEasing)}
				>
					{EASINGS.map(({ easing, labelKey }) => (
						<ContextMenuRadioItem key={easing} value={easing}>{t(labelKey)}</ContextMenuRadioItem>
					))}
				</ContextMenuRadioGroup>
				<ContextMenuSeparator />
				<ContextMenuItem
					data-transition-more
					onSelect={() => {
						onMore?.();
						// Once the menu has closed (giving no focus back), so the picker keeps the focus it takes.
						requestAnimationFrame(() => useTransitionPickerRequest.setState({ clip: { trackId: track.id, elementId: element.id } }));
					}}
				>
					{t("transitionMenu.more")}
				</ContextMenuItem>
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
