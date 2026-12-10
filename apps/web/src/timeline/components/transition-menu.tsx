"use client";

// The "Transition in" submenu of a clip: adds, changes or removes the transition into it from the clip
// before (the same editable parts as the agents' transition op), as one Undo step.
import { create } from "zustand";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Exchange01Icon } from "@hugeicons/core-free-icons";
import {
	ContextMenuLabel,
	ContextMenuRadioGroup,
	ContextMenuRadioItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { useEditor } from "@/editor/use-editor";
import type { EditorCore } from "@/core";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import type { TimelineElement } from "@/timeline";
import { isCompoundScene } from "@/timeline/compound";
import { isTransitionPart, transitionEasingOf, transitionPartType, transitionPartsOf } from "@/timeline/transition-link";
import { TICKS_PER_SECOND } from "@/wasm";
import type { TransitionEasing, TransitionType } from "@/agent/clip-transition";

const TYPES: Array<{ type: TransitionType; labelKey: StaticMessageKey }> = [
	{ type: "flash", labelKey: "transitionMenu.flash" },
	{ type: "dip", labelKey: "transitionMenu.dip" },
	{ type: "crossfade", labelKey: "transitionMenu.crossfade" },
	{ type: "slide-left", labelKey: "transitionMenu.slideLeft" },
];
const DURATIONS = [0.2, 0.3, 0.5, 1];
const EASINGS: Array<{ easing: TransitionEasing; labelKey: StaticMessageKey }> = [
	{ easing: "linear", labelKey: "transitionMenu.even" },
	{ easing: "ease-in-out", labelKey: "transitionMenu.smooth" },
];

/** The length and easing last chosen, for the next transition. */
const useTransitionChoice = create<{ duration: number; easing: TransitionEasing }>(() => ({ duration: 0.5, easing: "linear" }));

/**
 * The length and easing a pick in the menu applies: a transition the clip has keeps its own (`own`),
 * except the one picked; a new transition takes the last chosen.
 */
export function transitionSettings({ own, last, pick = {} }: {
	own: { duration: number; easing: TransitionEasing } | null;
	last: { duration: number; easing: TransitionEasing };
	pick?: { duration?: number; easing?: TransitionEasing };
}): { duration: number; easing: TransitionEasing } {
	return { duration: pick.duration ?? own?.duration ?? last.duration, easing: pick.easing ?? own?.easing ?? last.easing };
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
}: {
	editor: EditorCore;
	t: ReturnType<typeof useI18n>["t"];
	elementId: string;
	trackId: string;
	type: TransitionType | "none";
	duration: number;
	easing: TransitionEasing;
}): Promise<void> {
	const project = editor.project.getActiveOrNull();
	const open = editor.scenes.getActiveSceneOrNull();
	if (!project || !open) return;
	const { setClipTransition, withoutClipTransition } = await import("@/agent/clip-transition");
	// Read again after the import: the timeline may have changed meanwhile.
	const scenes = editor.scenes.getScenes();
	const before = scenes.find(({ id }) => id === open.id)?.tracks;
	if (!before) return;
	const canvas = editor.project.getCanvasSize();
	let after = before;
	if (type === "none") {
		after = withoutClipTransition({ tracks: before, elementId, canvasWidth: canvas.width });
	} else {
		const result = setClipTransition({ scenes, sceneId: open.id, elementId, type, duration, easing, canvas, fps: project.settings.fps });
		if ("error" in result) {
			const noFootage = result.error.includes("has no footage after its end");
			toast.error(t("transitionMenu.failed"), { description: noFootage ? t("transitionMenu.noFootage") : result.error });
			return;
		}
		after = result.tracks;
	}
	if (after === before) return;
	editor.command.execute({
		command: new TracksSnapshotCommand({ before, after, ripples: false, selectedElements: [{ trackId, elementId }] }),
	});
}

/** Unlocked clips on a video or overlay track of a timeline (not inside a compound clip), other than transition parts. */
/** The clip's track: only its id and kind are read. */
type ClipLane = { id: string; type: string; locked?: boolean };

export function canHaveTransition({ element, track, sceneIsCompound }: { element: TimelineElement; track: ClipLane; sceneIsCompound: boolean }): boolean {
	return !sceneIsCompound && track.type !== "audio" && !track.locked && !element.locked && !isTransitionPart(element);
}

export function TransitionMenu({ element, track }: { element: TimelineElement; track: ClipLane }) {
	const editor = useEditor();
	const { t } = useI18n();
	const choice = useTransitionChoice();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene || !canHaveTransition({ element, track, sceneIsCompound: isCompoundScene(scene) })) return null;
	const parts = transitionPartsOf({ tracks: scene.tracks, elementId: element.id });
	const current: TransitionType | "none" = parts.length
		? (parts.map(({ element: part }) => transitionPartType(part)).find(Boolean) ?? "flash")
		: "none";
	// The transition's own length, in seconds, and easing, when it has one.
	const currentSeconds = parts.length ? Math.max(...parts.map(({ element: part }) => part.duration)) / TICKS_PER_SECOND : null;
	const currentEasing = transitionEasingOf({ tracks: scene.tracks, elementId: element.id });
	const own = currentSeconds !== null && currentEasing ? { duration: currentSeconds, easing: currentEasing } : null;
	const settings = (pick?: { duration?: number; easing?: TransitionEasing }) => transitionSettings({ own, last: choice, pick });
	// Crossfade and slide continue the clip that ends where this one starts, on its track.
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	const frame = fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : TICKS_PER_SECOND / 30;
	const lane = [...scene.tracks.overlay, scene.tracks.main].find(({ id }) => id === track.id);
	const hasClipBefore = !!lane?.elements.some((other) =>
		other.id !== element.id && !("hidden" in other && other.hidden) && Math.abs(other.startTime + other.duration - element.startTime) <= frame / 2,
	);
	// Of the offered lengths, the one the transition has (within a frame), else the last chosen.
	const offered = currentSeconds === null ? choice.duration : DURATIONS.find((duration) => Math.abs(duration - currentSeconds) < 0.034);

	const apply = (next: { type: TransitionType | "none"; duration: number; easing: TransitionEasing }) =>
		applyClipTransition({ editor, t, elementId: element.id, trackId: track.id, ...next });

	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={Exchange01Icon} />}>{t("transitionMenu.title")}</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				<ContextMenuRadioGroup
					value={current}
					onValueChange={(value) => void apply({ type: value as TransitionType | "none", ...settings() })}
				>
					<ContextMenuRadioItem value="none">{t("transitionMenu.none")}</ContextMenuRadioItem>
					{TYPES.map(({ type, labelKey }) => (
						<ContextMenuRadioItem key={type} value={type} disabled={(type === "crossfade" || type === "slide-left") && !hasClipBefore}>
							{t(labelKey)}
						</ContextMenuRadioItem>
					))}
				</ContextMenuRadioGroup>
				{hasClipBefore ? null : (
					// Why two of the types are off: a disabled item shows no tooltip.
					<ContextMenuLabel className="max-w-56 text-xs font-normal text-muted-foreground">
						{t("transitionMenu.needsClipBefore")}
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
					onValueChange={(value) => {
						const duration = Number(value);
						useTransitionChoice.setState({ duration });
						// A transition the clip already has takes the new length.
						if (current !== "none") void apply({ type: current, ...settings({ duration }) });
					}}
				>
					{DURATIONS.map((duration) => (
						<ContextMenuRadioItem key={duration} value={String(duration)}>{t("transitionMenu.seconds", { seconds: duration })}</ContextMenuRadioItem>
					))}
				</ContextMenuRadioGroup>
				<ContextMenuSeparator />
				<ContextMenuRadioGroup
					// The transition's own easing; without one, the easing picked for the next.
					value={settings().easing}
					onValueChange={(value) => {
						const easing = value as TransitionEasing;
						useTransitionChoice.setState({ easing });
						if (current !== "none") void apply({ type: current, ...settings({ easing }) });
					}}
				>
					{EASINGS.map(({ easing, labelKey }) => (
						<ContextMenuRadioItem key={easing} value={easing}>{t(labelKey)}</ContextMenuRadioItem>
					))}
				</ContextMenuRadioGroup>
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
