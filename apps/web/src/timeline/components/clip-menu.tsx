"use client";

// The right-click menu of a clip on the timeline (clip-menu-layout says where each item goes).
import { Fragment, type ComponentProps, type MouseEvent, type ReactNode, useEffect } from "react";
import {
	AiBrain01Icon,
	AiSearchIcon,
	ArrowShrinkIcon,
	AudioWave01Icon,
	Bone01Icon,
	ClipboardIcon,
	PaintBrush01Icon,
	Copy01Icon,
	CubeIcon,
	DashboardSpeed02Icon,
	ArrowTurnBackwardIcon,
	Delete02Icon,
	Download04Icon,
	Edit03Icon,
	Exchange01Icon,
	FaceIdIcon,
	Folder03Icon,
	FolderOpenIcon,
	GroupItemsIcon,
	HeadphonesIcon,
	EraserIcon,
	Image02Icon,
	KeyframeIcon,
	LayerAddIcon,
	CursorAddSelection01Icon,
	LayoutTopIcon,
	LayoutTwoRowIcon,
	Link01Icon,
	LinkSquare02Icon,
	Mic01Icon,
	ScissorIcon,
	ScissorRectangleIcon,
	Search01Icon,
	SquareLock02Icon,
	SquareUnlock02Icon,
	ThreeDViewIcon,
	Undo02Icon,
	UngroupItemsIcon,
	Unlink01Icon,
	UserSquareIcon,
	MagicWand05Icon,
	ViewIcon,
	ViewOffSlashIcon,
	VoiceIcon,
	VolumeHighIcon,
	VolumeMute02Icon,
	VolumeOffIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type TActionWithOptionalArgs, invokeAction } from "@/actions";
import { useActionShortcut } from "@/actions/shortcut-label";
import { attachMenuItems } from "@/attach/components/attach-menu";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import {
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { canCleanVoice } from "@/editing/clean-voice";
import { type ClipTool, loadClipTool, useClipTools } from "@/editing/clip-tool";
import { CutOnBeatsMenu, ShowBeatsMenuItem } from "@/editing/components/beats-menu";
import { DenoiseMenu } from "@/editing/components/denoise-section";
import { NormalizeLoudnessMenu } from "@/editing/components/normalize-loudness-section";
import { useTightenPausesRequest } from "@/editing/components/tighten-pauses-dialog";
import { useRemoveAreaRequest } from "@/editing/components/remove-area-dialog";
import { usePickCharacterRequest } from "@/editing/components/pick-character-dialog";
import { StabilizeMenu } from "@/editing/components/stabilize-menu";
import { UpscaleMenu } from "@/editing/components/upscale-menu";
import { CleanVoiceMenuItem, DuckMusicMenuItem } from "@/editing/components/voice-tools-section";
import { cutOutClipCharacter } from "@/editing/cut-out-character";
import { cutOutClipSubject } from "@/editing/cut-out-subject";
import { reverseClip } from "@/editing/reverse-clip";
import { canDuckMusic } from "@/editing/duck-music";
import { makeModelFromPicture } from "@/editing/make-model";
import { loadBlender, openInBlender, useBlender } from "@/editing/open-in-blender";
import { canTakeAttributes } from "@/clipboard/paste-attributes";
import { loadReadAloud, readAloud, useReadAloud } from "@/editing/read-aloud";
import { addSkeletonToModel } from "@/editing/rig-model";
import { isSeparableClip, separateClipVoice } from "@/editing/separate-voice";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { hasNormalizableSound } from "@/media/clip-loudness";
import { canBeNewVoice, useAsNewVoice } from "@/revoice/new-voice";
import { isDrawnFile, isModelFile, mediaSupportsAudio } from "@/media/media-utils";
import { getFullVersion, useCanGetFullVersion } from "@/media/full-versions";
import { pickReplacementMedia } from "@/media/replace-media-picker";
import { isMulticamScene } from "@/multicam/angles";
import { LineUpMenuItem } from "@/multicam/components/line-up-menu-item";
import { AngleMenu, CreateMulticamMenuItem, MakeNormalMenuItem } from "@/multicam/components/multicam-menu-items";
import { canCreateMulticam } from "@/multicam/create-selected";
import { canLineUp } from "@/multicam/line-up-selected";
import { canFollowFace } from "@/reframe/apply-face-follow";
import { useFacePick } from "@/reframe/components/face-pick";
import { useSplitLayoutRequest } from "@/reframe/components/split-layout-dialog";
import { RechunkCaptionsMenu } from "@/subtitles/components/rechunk-captions-menu";
import { canReplaceSubtitles, ReplaceSubtitlesMenuItem } from "@/subtitles/components/replace-subtitles-menu-item";
import { saveAsTemplate } from "@/templates/components/save-template-host";
import { offersTemplate } from "@/templates/offered";
import { canElementBeHidden, canElementHaveAudio, hasMediaId, isRetimableElement, type TimelineElement } from "@/timeline";
import { canToggleSourceAudio, isSourceAudioSeparated } from "@/timeline/audio-separation";
import { isElementMuted } from "@/timeline/audio-state";
import { requestAgentCheck } from "@/timeline/bookmarks/agent-check";
import { isCompoundElement, isCompoundScene } from "@/timeline/compound";
import { canCutOnBeats, heardMediaId } from "@/timeline/clip-beats";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import { isLockedElement, lockedRefs } from "@/timeline/lock";
import { relinkKind } from "@/timeline/replace-media";
import { canPutIn3dScene, is3dScene } from "@/timeline/scene3d";
import { useTimelineStore } from "@/timeline/timeline-store";
import { isTransitionPart } from "@/timeline/transition-link";
import type { ElementRef } from "@/timeline/types";
import { addMediaTime, maxMediaTime, minMediaTime, subMediaTime } from "@/wasm";
import { arrangeClipMenu, type ClipMenuEntry, type ClipMenuGroup } from "./clip-menu-layout";
import { ClipFineTrimMenu } from "./fine-trim-tools";
import { useShotSplitRequest } from "./shot-split-dialog";
import { canHaveTransition, type ClipLane, TransitionMenu } from "./transition-menu";
import { useTimelineMediaAsset } from "./use-timeline-media-asset";

const GROUP_ROWS: Record<ClipMenuGroup, { icon: typeof Edit03Icon; label: "clipMenu.edit" | "clipMenu.picture" | "clipMenu.sound" | "clipMenu.ai" | "clipMenu.file" }> = {
	edit: { icon: Edit03Icon, label: "clipMenu.edit" },
	picture: { icon: Image02Icon, label: "clipMenu.picture" },
	sound: { icon: HeadphonesIcon, label: "clipMenu.sound" },
	ai: { icon: AiBrain01Icon, label: "clipMenu.ai" },
	file: { icon: Folder03Icon, label: "clipMenu.file" },
};

/**
 * What cannot be done while every selected clip is locked; with some of them locked it is done to the others.
 * What only reads the clip stays on (Copy, Show in Media), and so does unlocking.
 */
const LOCKED_OFF = [
	"split", "cut", "paste-attributes", "delete", "group", "ungroup", "compound", "line-up", "create-multicam", "mute", "visibility", "angle",
	"split-shots", "slow-down", "reverse", "fine-trim", "cut-on-beats", "put-in-3d-scene", "break-apart", "make-normal", "split-layout", "follow-face", "remove-area", "stabilize",
	"pauses", "clean-voice", "duck-music", "source-audio", "normalize", "denoise", "new-voice",
	"character", "pick-character", "cutout", "upscale", "make-model", "rig", "separate", "read-aloud", "relink", "replace", "save-template",
];

const stop = (event: MouseEvent) => event.stopPropagation();

export function ClipMenu({ element, track, hasLanes, isExpanded, offline, onFocusElsewhere }: {
	element: TimelineElement;
	track: ClipLane;
	hasLanes: boolean;
	isExpanded: boolean;
	/** Its media file could not be loaded (the clip shows Media offline). */
	offline: boolean;
	/** An item moves focus elsewhere (the agent panel, the transition picker): the menu gives none back to the clip. */
	onFocusElsewhere: () => void;
}) {
	const { t, style } = useI18n();
	const editor = useEditor();
	const mediaId = hasMediaId(element) ? element.mediaId : null;
	const mediaAsset = useTimelineMediaAsset(mediaId) ?? null;
	const { selectedElements, isElementSelected } = useElementSelection();
	const requestRevealMedia = useAssetsPanelStore((s) => s.requestRevealMedia);
	const toggleElementExpanded = useTimelineStore((s) => s.toggleElementExpanded);
	/** Its file has sound, as far as known; a sound from the library has no file in Media. */
	const hasAudio = mediaSupportsAudio({ media: mediaAsset }) && mediaAsset?.hasAudio !== false;
	// An image clip of a picture, not of a 3D model or a Lottie the editor draws itself.
	const isPicture = element.type === "image" && !!mediaAsset?.file && !isDrawnFile(mediaAsset.file);
	const isModel = element.type === "image" && !!mediaAsset?.file && isModelFile(mediaAsset.file);
	const canGetFull = useCanGetFullVersion(mediaAsset);
	const isText = element.type === "text";

	// What the server can do, asked once per page: the items of what it cannot are left out.
	const canOpenBlender = useBlender((state) => state.available) === true;
	const canReadAloud = useReadAloud((state) => state.available) === true;
	const tools = useClipTools();
	const canSeparate = isSeparableClip(element, hasAudio);
	const isVideo = element.type === "video";
	useEffect(() => {
		if (isModel) void loadBlender();
		if (isText) void loadReadAloud();
		const wanted: [ClipTool, boolean][] = [["separate", canSeparate], ["cutout", isVideo || isPicture], ["upscale", isVideo || isPicture], ["model3d", isPicture], ["rig", isModel]];
		for (const [tool, wants] of wanted) if (wants) void loadClipTool(tool);
	}, [isModel, isText, canSeparate, isVideo, isPicture]);

	const thisClip = { trackId: track.id, elementId: element.id };
	const isSelected = isElementSelected(thisClip);
	/** The selected clips when this one is among them, else this one. */
	const clips = isSelected ? selectedElements : [thisClip];
	const many = clips.length > 1;
	const selected = editor.timeline.getElementsWithTracks({ elements: clips });
	const scene = editor.scenes.getActiveSceneOrNull();
	const scenes = editor.scenes.getScenes();
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	const off = new Set(scene && lockedRefs(scene.tracks, clips).length === clips.length ? LOCKED_OFF : []);

	const isPart = isTransitionPart(element);
	const isMuted = canElementHaveAudio(element) && isElementMuted({ element });
	const isSoundSeparated = isVideo && isSourceAudioSeparated({ element });
	const isHidden = canElementBeHidden(element) && !!element.hidden;
	const isCaption = canReplaceSubtitles(element, track);
	// Group when the selected clips are not already one group.
	const groupIds = new Set(selected.map(({ element: clip }) => clip.groupId));
	const canGroup = many && !(groupIds.size === 1 && [...groupIds][0]);
	const content = isCompoundElement(element) ? scenes.find(({ id }) => id === element.sceneId) : undefined;
	const isPiece = isMulticamScene(content);
	const copied = editor.clipboard.getEntry();
	const source = copied?.type === "elements" ? copied.items[0] : undefined;
	const canPaste = !!source && selected.some(({ element: clip }) => clip.id !== source.copiedId && canTakeAttributes(source.element, clip));
	const isPieceClip = (clip: TimelineElement) => isCompoundElement(clip) && isMulticamScene(scenes.find(({ id }) => id === clip.sceneId));
	// The selected pieces of multicam clips when this one is among them, else this one; not the locked ones.
	const pieces = isPiece ? selected.filter(({ track: owner, element: clip }) => isPieceClip(clip) && !isLockedElement(owner, clip)).map(({ track: owner, element: clip }) => ({ trackId: owner.id, elementId: clip.id })) : [];
	const attach = scene ? attachMenuItems({ clips, tracks: scene.tracks }) : [];
	const item = (key: string, icon: typeof ScissorIcon, label: string, onClick: () => void) => (
		<ContextMenuItem
			key={key}
			data-clip-menu={key}
			icon={<HugeiconsIcon icon={icon} />}
			disabled={off.has(key)}
			onClick={(event: MouseEvent) => {
				stop(event);
				onClick();
			}}
		>
			{label}
		</ContextMenuItem>
	);
	const action = (key: string, name: TActionWithOptionalArgs, icon: typeof ScissorIcon, label: string, variant?: "destructive") => (
		<ActionMenuItem key={key} data-clip-menu={key} action={name} icon={<HugeiconsIcon icon={icon} />} disabled={off.has(key)} variant={variant}>
			{label}
		</ActionMenuItem>
	);

	// Every item this clip or selection can have: kind and number decide whether it shows, a lock only whether it is on.
	const items: Record<string, ReactNode> = {
		"track-locked": track.locked && (
			<ContextMenuLabel key="track-locked" className="pl-8 text-xs font-normal text-muted-foreground">{t("clipMenu.trackLocked")}</ContextMenuLabel>
		),
		lock: item("lock", element.locked ? SquareUnlock02Icon : SquareLock02Icon, t(element.locked ? "timeline.unlock" : "timeline.lock"),
			// All of them take this clip's new state.
			() => editor.timeline.setElementsLocked({ elements: clips, locked: !element.locked })),
		// A clip whose file could not be loaded: one new file for every clip that used it, in every scene.
		relink: !many && hasMediaId(element) && offline && item("relink", Link01Icon, t("timeline.relinkMedia"), () => {
			const kind = relinkKind({ scenes: editor.scenes.getScenes(), id: element.mediaId, kind: element.type });
			pickReplacementMedia({ editor, fromId: element.mediaId, kind, skipMismatched: true });
		}),
		"open-compound": !many && isCompoundElement(element) && item("open-compound", FolderOpenIcon, t(is3dScene(content) ? "scene3d.open" : isPiece ? "multicam.open" : "timeline.openCompound"),
			() => void editor.scenes.enterCompound(thisClip)),
		angle: isCompoundElement(element) && isPiece && !!content && <AngleMenu key="angle" scene={content} piece={element} clips={pieces} disabled={off.has("angle")} />,

		split: action("split", "split-selected", ScissorIcon, t("timeline.split")),
		// Cut and Copy: with a mouse only, or on a phone, Ctrl+X is not there.
		cut: action("cut", "cut-selected", ClipboardIcon, t("common.cut")),
		copy: action("copy", "copy-selected", Copy01Icon, t("common.copy")),
		duplicate: action("duplicate", "duplicate-selected", Copy01Icon, t("common.duplicate")),
		// The look and sound of the clip copied before, for others of its kind.
		"paste-attributes": canPaste && action("paste-attributes", "paste-attributes", PaintBrush01Icon, t("clipMenu.pasteAttributes")),

		group: canGroup && action("group", "group-selected", GroupItemsIcon, t("timeline.group")),
		ungroup: selected.some(({ element: clip }) => clip.groupId) && action("ungroup", "ungroup-selected", UngroupItemsIcon, t("timeline.ungroup")),
		compound: isSelected && action("compound", "create-compound", LayerAddIcon, t("timeline.createCompound")),
		"line-up": many && !!scene && canLineUp(scene.tracks, clips) && <LineUpMenuItem key="line-up" clips={clips} disabled={off.has("line-up")} />,
		"create-multicam": many && !!scene && canCreateMulticam(scene.tracks, clips) && <CreateMulticamMenuItem key="create-multicam" clips={clips} disabled={off.has("create-multicam")} />,

		mute: canElementHaveAudio(element) && (hasAudio || element.type === "audio") && action("mute", "toggle-elements-muted-selected",
			many ? VolumeMute02Icon : isMuted ? VolumeOffIcon : VolumeHighIcon, t(isMuted ? "timeline.unmute" : "timeline.mute")),
		visibility: canElementBeHidden(element) && action("visibility", "toggle-elements-visibility-selected",
			!many && isHidden ? ViewIcon : ViewOffSlashIcon, t(isHidden ? "timeline.show" : "timeline.hide")),

		transition: !many && !!scene && canHaveTransition({ element, track, sceneIsCompound: isCompoundScene(scene) }) && (
			<TransitionMenu key="transition" element={element} track={track} onMore={onFocusElsewhere} />
		),
		attach: attach[0],
		detach: attach[1],

		// A transition part is the end of the clip before a crossfade: it is not split on its own.
		"split-shots": !many && isVideo && !isPart && item("split-shots", ScissorRectangleIcon, t("shots.menu"), () => useShotSplitRequest.setState({ clip: thisClip })),
		// Around the playhead: its ramp is in the Speed tab.
		"slow-down": isRetimableElement(element) && !isPart && action("slow-down", "slow-down-here", DashboardSpeed02Icon, t("timeline.slowDownHere")),
		// FFmpeg does it, so it is always there.
		reverse: !many && isVideo && !isPart && !offline && item("reverse", ArrowTurnBackwardIcon, t("reverse.menu"), () => void reverseClip({ editor, clip: thisClip })),
		// Of two clips the cut between them can be rolled.
		"fine-trim": clips.length <= 2 && !isPart && <ClipFineTrimMenu key="fine-trim" element={element} pair={many} disabled={off.has("fine-trim")} />,
		"cut-on-beats": many && !!scene && !!fps && canCutOnBeats({ tracks: scene.tracks, refs: clips, media: editor.media.getAssets(), fps })
			&& <CutOnBeatsMenu key="cut-on-beats" clips={clips} disabled={off.has("cut-on-beats")} />,
		subtitles: isCaption && <ReplaceSubtitlesMenuItem key="subtitles" element={element} track={track} />,
		"words-per-caption": isCaption && <RechunkCaptionsMenu key="words-per-caption" element={element} track={track} selected={selectedElements} />,
		"put-in-3d-scene": isSelected && canPutIn3dScene({ scenes, open: scene, elements: selected.map(({ element: clip }) => clip) })
			&& action("put-in-3d-scene", "put-in-3d-scene", ThreeDViewIcon, t("timeline.putIn3dScene")),
		"break-apart": !many && isCompoundElement(element) && !isPiece && action("break-apart", "break-apart-compound", Unlink01Icon, t("timeline.breakApart")),
		"make-normal": isPiece && <MakeNormalMenuItem key="make-normal" clips={pieces} disabled={off.has("make-normal")} />,

		"split-layout": !many && isVideo && item("split-layout", LayoutTwoRowIcon, t("reframe.menu"), () => useSplitLayoutRequest.setState({ clip: thisClip })),
		"follow-face": !many && canFollowFace(element) && item("follow-face", FaceIdIcon, t("reframe.followMenu"), () => {
			// The click goes to the frame on screen.
			editor.playback.pause();
			useFacePick.setState({ clip: thisClip });
		}),
		// FFmpeg does it, so it is always there.
		"remove-area": !many && (isVideo || isPicture) && !isPart && !offline && item("remove-area", EraserIcon, t("removeArea.menu"), () => useRemoveAreaRequest.setState({ clip: thisClip })),
		keyframes: !many && hasLanes && item("keyframes", KeyframeIcon, t(isExpanded ? "timeline.collapseKeyframes" : "timeline.expandKeyframes"), () => toggleElementExpanded(element.id)),

		pauses: element.type === "audio" && item("pauses", ArrowShrinkIcon, t("pauses.menu"), () => useTightenPausesRequest.setState({
			takes: selected.filter(({ element: clip }) => clip.type === "audio").map(({ track: owner, element: clip }) => ({ trackId: owner.id, elementId: clip.id })),
		})),
		"clean-voice": !many && canCleanVoice(element) && hasNormalizableSound(element, hasAudio) && <CleanVoiceMenuItem key="clean-voice" clip={thisClip} disabled={off.has("clean-voice")} />,
		"duck-music": !many && canDuckMusic(element) && <DuckMusicMenuItem key="duck-music" clip={thisClip} disabled={off.has("duck-music")} />,
		"source-audio": !many && isSelected && canToggleSourceAudio(element, mediaAsset) && item("source-audio", isSoundSeparated ? Undo02Icon : AudioWave01Icon,
			t(isSoundSeparated ? "timeline.recoverAudio" : "timeline.extractAudio"), () => invokeAction("toggle-source-audio")),
		normalize: hasNormalizableSound(element, hasAudio) && <NormalizeLoudnessMenu key="normalize" clip={thisClip} selected={selectedElements} disabled={off.has("normalize")} />,
		// The marks are the file's: every clip that plays it shows them, a locked one too.
		"show-beats": !many && !offline && !!mediaAsset && hasAudio && heardMediaId(element) !== null && <ShowBeatsMenuItem key="show-beats" media={mediaAsset} />,
		// What it replaces is worked out, or asked.
		"new-voice": !!scene && canBeNewVoice({ editor, tracks: scene.tracks, clips: selected.map(({ element: clip }) => clip) })
			&& item("new-voice", Mic01Icon, t("newVoice.menu"), () => useAsNewVoice({ editor, clips, t })),
		denoise: !many && canSeparate && <DenoiseMenu key="denoise" clip={thisClip} disabled={off.has("denoise")} />,

		character: !many && (isVideo || isPicture) && !isPart && !offline && item("character", MagicWand05Icon, t("character.menu"), () => void cutOutClipCharacter({ editor, clip: thisClip })),
		"pick-character": !many && (isVideo || isPicture) && !isPart && !offline && item("pick-character", CursorAddSelection01Icon, t("character.pickMenu"), () => usePickCharacterRequest.setState({ clip: thisClip })),
		cutout: !many && (isVideo || isPicture) && !!tools.cutout && item("cutout", UserSquareIcon, t("cutout.menu"), () => void cutOutClipSubject({ editor, clip: thisClip })),
		stabilize: !many && isVideo && !isPart && !offline && <StabilizeMenu key="stabilize" clip={thisClip} disabled={off.has("stabilize")} />,
		upscale: !many && (isVideo || isPicture) && !!tools.upscale && <UpscaleMenu key="upscale" clip={thisClip} disabled={off.has("upscale")} />,
		"make-model": !many && isPicture && !!tools.model3d && item("make-model", CubeIcon, t("model3dTool.menu"), () => void makeModelFromPicture({ editor, clip: thisClip })),
		rig: !many && isModel && !!tools.rig && item("rig", Bone01Icon, t("rigTool.menu"), () => void addSkeletonToModel({ editor, clip: thisClip })),
		separate: !many && canSeparate && !!tools.separate && item("separate", VoiceIcon, t("separate.menu"), () => void separateClipVoice({ editor, clip: thisClip })),
		"read-aloud": isText && canReadAloud && <ReadAloudMenuItem key="read-aloud" clips={clips} disabled={off.has("read-aloud")} />,
		"agent-check": item("agent-check", AiSearchIcon, t("timeline.askAgentCheck"), () => {
			onFocusElsewhere();
			const start = selected.reduce((first, { element: clip }) => minMediaTime({ a: first, b: clip.startTime }), element.startTime);
			const end = selected.reduce((last, { element: clip }) => maxMediaTime({ a: last, b: addMediaTime({ a: clip.startTime, b: clip.duration }) }), start);
			requestAgentCheck({ editor, time: start, duration: subMediaTime({ a: end, b: start }), elementIds: clips.map(({ elementId }) => elementId), note: t("bookmark.agentCheckNote") });
		}),
		"human-fields": !many && !!element.humanFields?.length && (
			<ContextMenuItem
				key="human-fields"
				inset
				onClick={(event: MouseEvent) => {
					stop(event);
					editor.timeline.updateElements({ updates: [{ ...thisClip, patch: { humanFields: undefined } }] });
				}}
			>
				{t("timeline.releaseHumanFields")}
			</ContextMenuItem>
		),

		reveal: !many && mediaId !== null && item("reveal", Search01Icon, t("timeline.revealMedia"), () => requestRevealMedia(mediaId)),
		// This clip shows a file the person picks; the other clips using its file stay.
		replace: !many && hasMediaId(element) && item("replace", Exchange01Icon, t("timeline.replaceMedia"),
			() => pickReplacementMedia({ editor, fromId: element.mediaId, kind: element.type, clips: [element.id] })),
		"full-quality": !many && canGetFull && mediaId !== null && item("full-quality", Download04Icon, t("fullVersion.get"), () => getFullVersion(mediaId)),
		blender: !many && isModel && mediaId !== null && canOpenBlender && item("blender", LinkSquare02Icon, t("blender.open"), () => void openInBlender({ editor, mediaId })),
		"save-template": offersTemplate(selected.map(({ element: clip }) => clip), isPieceClip)
			&& item("save-template", LayoutTopIcon, t("template.save"), () => saveAsTemplate({ editor, clips, t })),

		delete: action("delete", "delete-selected", Delete02Icon,
			many ? t("timeline.deleteElements", { count: clips.length }) : t(isText ? "timeline.deleteText" : "timeline.deleteClip"), "destructive"),
	};
	const has = new Set(Object.keys(items).filter((key) => items[key]));
	const show = (entry: ClipMenuEntry) => {
		if (typeof entry === "string") return items[entry];
		const { icon, label } = GROUP_ROWS[entry.group];
		return (
			<ContextMenuSub key={entry.group}>
				<ContextMenuSubTrigger icon={<HugeiconsIcon icon={icon} />} disabled={entry.off} data-clip-menu-group={entry.group}>{t(label)}</ContextMenuSubTrigger>
				<ContextMenuSubContent className="w-64" onClick={stop}>
					<MenuSections sections={entry.parts.map((part) => part.map((key) => items[key]))} />
				</ContextMenuSubContent>
			</ContextMenuSub>
		);
	};
	return <MenuSections sections={arrangeClipMenu({ has, off, many, locked: !!element.locked, style }).map((part) => part.map(show))} />;
}

/** A menu in parts: a line between the parts that have something to show, none around empty ones. */
export function MenuSections({ sections }: { sections: ReactNode[][] }) {
	// Each part keeps its own key, so one emptying or filling does not remount those after it (an open submenu stays).
	return sections
		.flatMap((items, part) => {
			const shown = items.filter(Boolean);
			return shown.length > 0 ? [{ part, shown }] : [];
		})
		.map(({ part, shown }, index) => (
			<Fragment key={part}>
				{index > 0 && <ContextMenuSeparator />}
				{shown}
			</Fragment>
		));
}

function ActionMenuItem({
	action,
	children,
	...props
}: Omit<ComponentProps<typeof ContextMenuItem>, "onClick" | "textRight"> & {
	action: TActionWithOptionalArgs;
	children: ReactNode;
}) {
	const shortcut = useActionShortcut(action);
	return (
		<ContextMenuItem
			onClick={(event: MouseEvent) => {
				event.stopPropagation();
				invokeAction(action);
			}}
			textRight={shortcut}
			{...props}
		>
			{children}
		</ContextMenuItem>
	);
}

/** Read aloud on the selected text clips (placed only when the server has a text-to-speech command). */
function ReadAloudMenuItem({ clips, disabled }: { clips: ElementRef[]; disabled: boolean }) {
	const { t } = useI18n();
	const editor = useEditor();
	// The texts that have words to read.
	const texts = editor.timeline.getElementsWithTracks({ elements: clips })
		.filter(({ element }) => element.type === "text" && String(element.params.content ?? "").trim()).length;
	return (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={VolumeHighIcon} />}
			disabled={disabled}
			data-read-aloud
			onClick={(event: MouseEvent) => {
				event.stopPropagation();
				void readAloud({ editor, clips });
			}}
		>
			{texts > 1 ? t("readAloud.menuCount", { count: texts }) : t("readAloud.menu")}
		</ContextMenuItem>
	);
}
