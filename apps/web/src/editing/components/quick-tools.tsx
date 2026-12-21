"use client";

import { type HTMLAttributes, type KeyboardEvent, useLayoutEffect, useRef } from "react";
import { toast } from "sonner";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
	ArrowShrinkIcon,
	AudioWave01Icon,
	ClosedCaptionIcon,
	DashboardSpeed02Icon,
	Delete02Icon,
	FaceIdIcon,
	KeyframeAddIcon,
	Mic01Icon,
	MusicNote03Icon,
	PaintBrush01Icon,
	Redo02Icon,
	ScissorIcon,
	Target01Icon,
	TextIcon,
	Undo02Icon,
	VolumeLowIcon,
} from "@hugeicons/core-free-icons";
import { invokeAction } from "@/actions";
import { pointVideos, startPointPick } from "@/attach/point-pick";
import { Button } from "@/components/ui/button";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { usePhoneSheet } from "@/components/editor/phone-sheet";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { shownBeats } from "@/media/beats";
import { startFacePick } from "@/reframe/components/face-pick";
import { useTemplateFocus } from "@/templates/focus";
import { hasTextField } from "@/templates/fields";
import type { ElementRef } from "@/timeline/types";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import { isLockedElement } from "@/timeline/lock";
import { cn } from "@/utils/ui";
import { cleanVoice } from "../clean-voice";
import { showBeats, useFindingBeats } from "../clip-beats";
import { lowerMusicUnderSpeech } from "../duck-music";
import { useNormalizing } from "../normalize-loudness";
import { type QuickToolId, quickToolsFor } from "../quick-tools";
import { useTightenPausesRequest } from "./tighten-pauses-dialog";

interface Tool {
	id: string;
	label: string;
	icon: IconSvgElement;
	run: () => void;
	disabled?: boolean;
	/** What the tool does, when its name does not say it all. */
	hint?: string;
}

const LABELS: Record<QuickToolId, StaticMessageKey> = {
	tightenPauses: "pauses.menu",
	followFace: "reframe.followMenu",
	cleanVoice: "cleanVoice.button",
	makeCaptions: "quickTools.makeCaptions",
	lowerMusic: "duck.button",
	beats: "beats.show",
	fade: "properties.fade",
	style: "quickTools.style",
	animation: "properties.animation",
	editText: "text.edit",
	followPoint: "attach.point.tool",
};
const ICONS: Record<QuickToolId, IconSvgElement> = {
	tightenPauses: ArrowShrinkIcon,
	followFace: FaceIdIcon,
	cleanVoice: Mic01Icon,
	makeCaptions: ClosedCaptionIcon,
	lowerMusic: VolumeLowIcon,
	beats: MusicNote03Icon,
	fade: AudioWave01Icon,
	style: PaintBrush01Icon,
	animation: KeyframeAddIcon,
	editText: TextIcon,
	followPoint: Target01Icon,
};

/** Shows a Properties part for the clip; on a phone, in the sheet. */
function openProperties(elementType: string, tabId: string, phone: boolean) {
	usePropertiesStore.getState().openTab({ elementType, tabId });
	if (phone) usePhoneSheet.getState().setSheet("properties");
}

/**
 * The quick tools for one selected clip (#1728), each run as the clip menu runs it. A tool that leads to
 * a panel (Make captions, Fade, Style, Animation) opens it; on a phone, in the sheet. `strip`: shown away from
 * Properties, where the words of a template are not already in front of the person.
 */
export function useQuickTools(clip: ElementRef | null, { phone, strip }: { phone: boolean; strip?: boolean }): Tool[] {
	const editor = useEditor();
	const { t } = useI18n();
	// Read again when the timeline or the media change: a tool comes and goes with what the clip is.
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const assets = useEditor((e) => e.media.getAssets());
	const running = useNormalizing((state) => state.running);
	const finding = useFindingBeats((state) => state.media);
	const found = clip ? editor.timeline.getElementsWithTracks({ elements: [clip] })[0] : undefined;
	if (!clip || !found) return [];
	const { element, track } = found;
	const asset = "mediaId" in element ? (assets.find(({ id }) => id === element.mediaId) ?? null) : null;
	const beatsShown = shownBeats(asset ?? undefined) !== null, findingBeats = asset !== null && finding.includes(asset.id);
	const runs: Record<QuickToolId, () => void> = {
		tightenPauses: () => useTightenPausesRequest.setState({ takes: [clip] }),
		// A hidden clip shows no face to click: it says so, as the Properties' Follow the face does.
		followFace: () => {
			if (!startFacePick(editor, clip)) toast.info(t("reframe.followHidden"));
		},
		cleanVoice: () => void cleanVoice({ editor, clip }),
		makeCaptions: () => {
			useAssetsPanelStore.getState().setActiveTab("captions");
			if (phone) usePhoneSheet.getState().setSheet("assets");
		},
		lowerMusic: () => void lowerMusicUnderSpeech({ editor, clip }),
		beats: () => asset && void showBeats({ editor, mediaId: asset.id, show: !beatsShown }),
		fade: () => openProperties(element.type, "audio", phone),
		style: () => openProperties(element.type, "text", phone),
		animation: () => openProperties(element.type, "animation", phone),
		editText: () => {
			useTemplateFocus.setState({ elementId: clip.elementId });
			openProperties(element.type, "compound", phone);
		},
		// The point is picked in the preview: on a phone, not under the sheet.
		followPoint: () => {
			if (phone) usePhoneSheet.getState().setSheet(null);
			startPointPick(editor, clip);
		},
	};
	const scene = editor.scenes.getActiveScene();
	const content = strip && element.type === "compound" ? editor.scenes.getScenes().find(({ id }) => id === element.sceneId) : undefined;
	return quickToolsFor({ element, asset, locked: isLockedElement(track, element), fillsIn: !!content && hasTextField(content), overVideo: scene.space !== "3d" && pointVideos({ tracks: scene.tracks, clip: element }).length > 0 }).map((id) => ({
		id,
		label: t(id === "beats" && beatsShown ? "beats.hide" : LABELS[id]),
		icon: ICONS[id],
		run: runs[id],
		// One sound job at a time: Clean voice and Lower music share Normalize's.
		disabled: id === "beats" ? findingBeats : (id === "cleanVoice" || id === "lowerMusic") && running,
		hint: id === "cleanVoice" ? t("cleanVoice.hint") : id === "lowerMusic" ? t("duck.hint") : undefined,
	}));
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };

/**
 * A labelled toolbar with one tab stop: the arrow keys, Home and End move between its buttons. The tab
 * stop is kept on the button last moved to. A tool that cannot run now is `aria-disabled`, not
 * `disabled`: it keeps its focus and its place in the row (a click on Clean voice turns it off at once).
 */
export function ToolRow({ label, className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { label: string }) {
	const ref = useRef<HTMLDivElement>(null);
	const buttons = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
	useLayoutEffect(() => {
		const all = buttons();
		const stop = all.find((button) => button.tabIndex === 0) ?? all[0];
		for (const button of all) button.tabIndex = button === stop ? 0 : -1;
	});
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const usable = buttons();
		const index = usable.indexOf(document.activeElement as HTMLButtonElement);
		const step = STEPS[event.key];
		const next = event.key === "Home" ? 0 : event.key === "End" ? usable.length - 1 : step && index >= 0 ? (index + step + usable.length) % usable.length : -1;
		if (next < 0 || !usable[next]) return;
		event.preventDefault();
		for (const button of usable) button.tabIndex = button === usable[next] ? 0 : -1;
		usable[next].focus();
	};
	return (
		<div {...rest} ref={ref} role="toolbar" aria-label={label} aria-orientation="horizontal" className={className} onKeyDown={onKeyDown}>
			{children}
		</div>
	);
}

/** The quick tools at the top of Properties, for the one clip it shows (also in the phone's sheet). */
export function QuickToolsBar({ clip }: { clip: ElementRef }) {
	const { t } = useI18n();
	const tools = useQuickTools(clip, { phone: useIsMobile() });
	if (!tools.length) return null;
	return (
		<ToolRow label={t("quickTools.label")} className="flex shrink-0 flex-wrap gap-1.5 border-b p-2" data-quick-tools="">
			{tools.map((tool) => (
				<Button
					key={tool.id}
					type="button"
					variant="outline"
					size="sm"
					className={cn("h-7 gap-1.5 px-2 text-xs", tool.disabled && "cursor-not-allowed opacity-50")}
					aria-disabled={tool.disabled || undefined}
					title={tool.hint}
					onClick={() => { if (!tool.disabled) tool.run(); }}
					data-quick-tool={tool.id}
				>
					<HugeiconsIcon icon={tool.icon} />
					{tool.label}
				</Button>
			))}
		</ToolRow>
	);
}

/** A button on the phone's strip: its name under its icon, the strip's full height (48 px on touch). */
function StripButton({ tool }: { tool: Tool }) {
	return (
		<button
			type="button"
			className={cn(
				"hover:bg-accent focus-visible:ring-ring flex h-full min-w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-sm px-2 text-[11px] leading-none outline-none focus-visible:ring-2",
				tool.disabled && "cursor-not-allowed opacity-50",
			)}
			aria-disabled={tool.disabled || undefined}
			title={tool.hint}
			onClick={() => { if (!tool.disabled) tool.run(); }}
			data-quick-tool={tool.id}
		>
			<HugeiconsIcon icon={tool.icon} size={18} />
			<span className="whitespace-nowrap">{tool.label}</span>
		</button>
	);
}

/**
 * The phone's timeline toolbar while clips are selected (#1728): Split, Delete and Speed first, then the
 * quick tools for one clip, then Undo and Redo. Tapping off the clips brings the usual toolbar back.
 */
export function ClipToolStrip() {
	const { t } = useI18n();
	const { selectedElements } = useElementSelection();
	const editor = useEditor();
	const clip = selectedElements.length === 1 ? selectedElements[0] : null;
	const tools = useQuickTools(clip, { phone: true, strip: true });
	const canUndo = useEditor((e) => e.command.canUndo() || e.command.hasDroppedSteps());
	const canRedo = useEditor((e) => e.command.canRedo());
	const found = clip ? editor.timeline.getElementsWithTracks({ elements: [clip] })[0] : undefined;
	const type = found?.element.type;
	// Video has a Speed tab; an audio clip's speed is in its Audio tab.
	const speedTab = type === "video" ? "speed" : type === "audio" ? "audio" : null;
	const strip: Tool[] = [
		{ id: "split", label: t("timeline.split"), icon: ScissorIcon, run: () => invokeAction("split-selected") },
		{ id: "delete", label: t("common.delete"), icon: Delete02Icon, run: () => invokeAction("delete-selected") },
		...(type && speedTab ? [{ id: "speed", label: t("properties.speed"), icon: DashboardSpeed02Icon, run: () => openProperties(type, speedTab, true) }] : []),
		...tools,
		{ id: "undo", label: t("shortcuts.action.undo"), icon: Undo02Icon, run: () => invokeAction("undo"), disabled: !canUndo },
		{ id: "redo", label: t("shortcuts.action.redo"), icon: Redo02Icon, run: () => invokeAction("redo"), disabled: !canRedo },
	];
	return (
		<ToolRow label={t("quickTools.clipTools")} className="flex h-full items-stretch gap-0.5" data-clip-tool-strip="">
			{strip.map((tool) => <StripButton key={tool.id} tool={tool} />)}
		</ToolRow>
	);
}
