import type { EditorStyle } from "@/editor/editor-style";
import type { StaticMessageKey } from "@/i18n/translate";
import { TightenPausesSection } from "@/editing/components/tighten-pauses-dialog";
import type { ReactNode } from "react";
import type {
	EffectElement,
	GraphicElement,
	ImageElement,
	MaskableElement,
	RetimableElement,
	StickerElement,
	TextElement,
	VisualElement,
	VideoElement,
	AudioElement,
	CompoundElement,
	TimelineElement,
} from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { isController } from "@/attach/controller";
import { AttachedNote, AttachedSection } from "@/attach/components/attached-section";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	TextFontIcon,
	ArrowExpandIcon,
	CubeIcon,
	MusicNote03Icon,
	MagicWand05Icon,
	DashboardSpeed02Icon,
	LayerMask01Icon,
	Layers01Icon,
	LayoutTopIcon,
	KeyframeAddIcon,
	SlidersVerticalIcon,
} from "@hugeicons/core-free-icons";
import { ElementParamsTab, type ParamGroup } from "./components/element-params-tab";
import { TextOffCanvasHint } from "./components/text-off-canvas-hint";
import { ExtractAudioButton, SourceAudioOffHint } from "./components/source-audio-off-hint";
import { AudioEffectsSummary, AudioEffectsTab } from "./components/audio-effects-tab";
import { PitchSection } from "./components/pitch-section";
import { isSourceAudioEnabled } from "@/timeline/audio-separation";
import { CompoundTab } from "./components/compound-tab";
import { TemplateTab } from "@/templates/components/template-tab";
import { ClipEffectsTab, StandaloneEffectTab } from "@/effects/components/effects-tab";
import { MasksTab } from "@/masks/components/masks-tab";
import { SpeedTab } from "@/speed/components/speed-tab";
import { GraphicTab } from "@/graphics/components/graphic-tab";
import { isModelFile } from "@/media/media-utils";
import { BOX_FIT, BOX_PARAMS } from "@/media/picture-box";
import { ModelAnimationSection } from "./components/model-animation-section";
import { ModelPartsSection } from "./components/model-parts-section";
import { OcShapesIcon } from "@/components/icons";
import { CaptionProperties } from "@/text/components/caption-properties";
import { AnimationTab } from "@/animation/components/animation-tab";
import { VideoLayoutRow } from "./components/video-layout-row";
import { MotionBlurSection } from "./components/motion-blur-section";
import { HeldFromVideo } from "./components/held-from-video";
import { NormalizeLoudnessSection } from "@/editing/components/normalize-loudness-section";
import { OpenInBlenderButton } from "@/editing/components/open-in-blender-button";
import { CAMERA_3D_ID } from "@/space3d/camera";
import { isSceneClip } from "@/space3d/scene-roles";
import { SCENE_CLIP_ICONS, Scene3dSection } from "@/timeline/components/scene3d-tools";
import { isShadedByOneLight, placeParams, SCENE_CLIP_PARAMS, sceneClipGroups, type Stands, withPlace } from "./scene3d-settings";
import { Scene3dNote } from "./components/scene3d-note";
import { TEXT_FIT_KEYS } from "@/text/fit";
import { TextPartsSection } from "@/text3d/components/text-parts-section";
import { TEXT_3D_TAB, Text3dSection } from "@/text3d/components/text-3d-section";
import { Text3dNotDrawnNote } from "@/text3d/components/not-drawn-note";
import { is3dText } from "@/text3d/params";
import { text3dParams } from "@/params/registry";
import { DenoiseSection } from "@/editing/components/denoise-section";
import { VoiceToolsSection } from "@/editing/components/voice-tools-section";

// Position in a pair with buttons that line the clip up with the frame, scale as one percent slider (or one per side), rotate and opacity in view without scrolling; camera shake folds while off.
const SHAKE_GROUP: ParamGroup = {
	titleKey: "properties.cameraShake",
	rows: ["shake.intensity", "shake.frequency", "shake.rotation", "shake.seed"],
	closedWhen: (values) => !values["shake.intensity"],
};
/** Held by hand: closed until a movement is chosen. */
const HELD_GROUP: ParamGroup = {
	titleKey: "properties.heldByHand",
	rows: ["held.like", "held.strength", "held.smooth", "held.start"],
	closedWhen: (values) => !values["held.like"] || values["held.like"] === "none",
};
export const TRANSFORM_GROUPS: ParamGroup[] = [
	{
		rows: [
			{ position: ["transform.positionX", "transform.positionY"] },
			{ scale: ["transform.scaleX", "transform.scaleY"] },
			BOX_FIT,
			"transform.rotate",
			"opacity",
			"blendMode",
		],
	},
	SHAKE_GROUP,
	HELD_GROUP,
];
/** The same for a clip in a 3D scene: its place there too. */
export const TRANSFORM_3D_GROUPS: ParamGroup[] = withPlace(TRANSFORM_GROUPS);
/** A controller shows nothing: only what moves the clips attached to it. */
const CONTROLLER_GROUPS: ParamGroup[] = [{ rows: TRANSFORM_GROUPS[0].rows.filter((row) => row !== "opacity" && row !== "blendMode") }];
const CONTROLLER_3D_GROUPS: ParamGroup[] = [{ rows: withPlace(CONTROLLER_GROUPS)[0].rows.filter((row) => row !== "transform.faceCamera") }];
// The 3D tab: the model's look and turn, then the camera and the light, each a section that folds.
export const MODEL3D_GROUPS: ParamGroup[] = [
	{
		rows: [
			"modelPlacement", "modelTexture", "modelShading",
			"flatAmbient", "flatDiffuse", "flatGain", "flatTint", "flatTintAmount",
			"toonSteps", "toonSoftness", "toonShade", "toonHighlight", "toonOutline", "toonOutlineColor", "modelSoftEdge",
			"rotationX", "rotationY", "rotationZ", "modelScale",
		],
	},
	{
		titleKey: "properties.modelCamera",
		rows: ["cameraOrbit", "cameraElevation", "cameraDistance", "cameraFov", "cameraTargetX", "cameraTargetY", "cameraTargetZ", "cameraRoll"],
	},
	{ titleKey: "properties.modelLight", rows: ["lightColor", "lightIntensity", "lightX", "lightY", "lightZ", "ambientColor", "ambientIntensity"] },
	{
		titleKey: "properties.modelStage",
		rows: [
			"modelShadow", "modelShadowOpacity", "modelShadowSoftness", "modelShadowColor", "modelGround",
			"modelBackground", "modelBackgroundColor", "modelBackgroundBottom", "skyClouds", "skyHaze",
		],
	},
];
/** In a 3D scene the camera, the light, the shadow and what is behind the model are the scene's. */
export const MODEL3D_IN_SCENE_GROUPS: ParamGroup[] = MODEL3D_GROUPS.filter(({ titleKey }) => !titleKey);
// Muffled, echo and radio are in the Audio effects tab, with the equalizer and compressor.
const AUDIO_PARAM_KEYS = ["volume", "fadeIn", "fadeOut", "muted"] as const;
const strokeWidths = (values: Record<string, unknown>) =>
	["outer", "inner"].some((layer) => Number(values[`stroke.${layer}.width`] ?? 0) > 0 || Number(values[`stroke.${layer}.widthPx`] ?? 0) > 0);
// A setting with a slider takes a whole row, so the slider has room; colors and lists share rows.
export const TEXT_GROUPS: ParamGroup[] = [
	{
		rows: [
			"fontFamily",
			"fontSize",
			["color", "textAlign"],
			["fontWeight", "fontStyle"],
			["textDecoration", "textCase"],
			"letterSpacing",
			"lineHeight",
			...TEXT_FIT_KEYS,
		],
	},
	{
		titleKey: "text.outline",
		rows: [["stroke.outer.color", "stroke.inner.color"], { outline: "outer" }, { outline: "inner" }],
		closedWhen: (values) => !strokeWidths(values),
	},
	{
		titleKey: "text.shadow",
		rows: ["shadow.color", "shadow.opacity", "shadow.offsetX", "shadow.offsetY", "shadow.blur"],
		closedWhen: (values) => !values["shadow.opacity"],
	},
	{
		titleKey: "text.background",
		rows: ["background.enabled", "background.shape", ["background.color", "background.borderColor"], "background.cornerRadius", "background.paddingX", "background.paddingY", "background.borderWidth", "background.offsetX", "background.offsetY"],
		closedWhen: (values) => !values["background.enabled"],
	},
];

/** What only a text with timed words has: the look of single words (right under the words themselves), its lines and its reveal. */
export const CAPTION_WORD_GROUPS: ParamGroup[] = [
	{
		titleKey: "text.wordLook",
		rows: ["caption.highlightColor", "caption.highlightScale", "caption.activeEnabled", "caption.activeColor", "caption.activeScale"],
	},
	{
		titleKey: "text.captionLook",
		rows: ["caption.maxWidth", "caption.noOrphan", "caption.wordSpacing", "caption.reveal", "caption.revealFade", "caption.revealPop"],
		closedWhen: (values) => !values["caption.reveal"],
	},
];

/** Those of a caption: it has a line width of its own. */
export const CAPTION_GROUPS: ParamGroup[] = [
	CAPTION_WORD_GROUPS[0],
	...TEXT_GROUPS.map((group) => ({ ...group, rows: group.rows.filter((row) => typeof row !== "string" || !TEXT_FIT_KEYS.includes(row)) })),
	CAPTION_WORD_GROUPS[1],
];

/** Of those, what text in 3D is drawn with. */
export const TEXT_GROUPS_IN_3D: ParamGroup[] = [{
	rows: TEXT_GROUPS[0].rows.map((row) => (Array.isArray(row) && row[0] === "textDecoration" ? "textCase" : row)),
}];
// The 3D tab of a text: its shape, colors and turn; then the rest as a 3D model has it, folded until it is in use.
const folded = () => true;
export const TEXT3D_GROUPS: ParamGroup[] = [
	{
		rows: [
			"text3d.depth", "text3d.edge", ["text3d.sideColor", "text3d.edgeShape"], "text3d.shine", "text3d.metal",
			"rotationX", "rotationY", "rotationZ", "modelScale",
		],
	},
	{
		titleKey: "params.modelShading",
		rows: [
			"modelShading", "flatAmbient", "flatDiffuse", "flatGain", "flatTint", "flatTintAmount",
			"toonSteps", "toonSoftness", "toonShade", "toonHighlight", "toonOutline", "toonOutlineColor", "modelSoftEdge",
		],
		closedWhen: (values) => values.modelShading === "file" && !values.modelSoftEdge,
	},
	...MODEL3D_GROUPS.filter(({ titleKey }) => titleKey).map((group): ParamGroup => ({
		...group,
		closedWhen: group.titleKey === "properties.modelStage" ? (values) => values.modelShadow === "off" && values.modelBackground === "none" : folded,
	})),
];
/** In a 3D scene the camera, the light, the shadow and the background are the scene's. */
export const TEXT3D_IN_SCENE_GROUPS: ParamGroup[] = TEXT3D_GROUPS.filter((group) => !MODEL3D_GROUPS.some(({ titleKey }) => titleKey && titleKey === group.titleKey));

export type TabContentProps = {
	trackId: string;
};

export type PropertiesTabDef = {
	id: string;
	labelKey: StaticMessageKey;
	icon: ReactNode;
	content: (props: TabContentProps) => ReactNode;
	/** Its content opens with its own title: in one list it needs no header above it. */
	titled?: boolean;
	/**
	 * Choosing it changes what the preview's handles edit (Masks: the mask's handles, not the clip's). In one
	 * list it is chosen by its icon or a click in it, never by scrolling past it.
	 */
	changesCanvas?: boolean;
};

export type ElementPropertiesConfig = {
	defaultTab: string;
	tabs: PropertiesTabDef[];
};

function buildTransformTab({
	element,
	stands,
	groups = stands ? TRANSFORM_3D_GROUPS : TRANSFORM_GROUPS,
}: {
	element: VisualElement | CompoundElement;
	stands?: Stands;
	groups?: ParamGroup[];
}): PropertiesTabDef {
	return {
		id: "transform",
		labelKey: "properties.transform",
		icon: <HugeiconsIcon icon={ArrowExpandIcon} size={16} />,
		content: ({ trackId }) => (
			<>
				<AttachedNote element={element} />
				<ElementParamsTab
					element={element}
					trackId={trackId}
					groups={groups}
					extraParams={[...(stands ? placeParams(stands, element.params, element.animations) : []), ...(element.type === "image" ? BOX_PARAMS : [])]}
					sectionKey="transform"
				/>
				<HeldFromVideo element={element} trackId={trackId} />
				<MotionBlurSection element={element} trackId={trackId} />
				<AttachedSection element={element} trackId={trackId} />
			</>
		),
	};
}

/** A video clip's Transform, with its layout (game and facecam, follow the face) at the top. */
/** Transform, with the Layout section on top; a transition part goes with its clip, so it has none. */
function buildVideoTransformTab({ element, stands }: { element: VideoElement; stands?: Stands }): PropertiesTabDef {
	const transform = buildTransformTab({ element, stands });
	if (element.transitionOf) return transform;
	return {
		...transform,
		content: (props) => (
			<>
				<VideoLayoutRow trackId={props.trackId} elementId={element.id} />
				{transform.content(props)}
			</>
		),
	};
}

function buildAnimationTab({
	element,
}: {
	element: VisualElement | CompoundElement;
}): PropertiesTabDef {
	return {
		id: "animation",
		labelKey: "properties.animation",
		icon: <HugeiconsIcon icon={KeyframeAddIcon} size={16} />,
		titled: true,
		content: ({ trackId }) => <AnimationTab key={element.id} element={element} trackId={trackId} />,
	};
}


function buildAudioTab({
	element,
}: {
	element: AudioElement | VideoElement | CompoundElement;
}): PropertiesTabDef {
	// An audio clip's sound and its speed are one tab, each titled; its effects are the next tab.
	const audioClip = element.type === "audio";
	return {
		id: "audio",
		labelKey: "common.audio",
		icon: <HugeiconsIcon icon={MusicNote03Icon} size={16} />,
		titled: audioClip,
		content: ({ trackId }) => (
			<>
				{element.type === "video" && !isSourceAudioEnabled({ element }) && <SourceAudioOffHint trackId={trackId} elementId={element.id} />}
				{element.type === "video" && isSourceAudioEnabled({ element }) && <ExtractAudioButton trackId={trackId} element={element} />}
				{audioClip ? (
					<ElementParamsTab element={element} trackId={trackId} groups={[{ titleKey: "common.audio", rows: AUDIO_PARAM_KEYS }]} sectionKey="audio" />
				) : (
					<ElementParamsTab
						element={element}
						trackId={trackId}
						paramKeys={AUDIO_PARAM_KEYS}
						sectionKey="audio"
					/>
				)}
				{hasOwnSound(element) && <PitchSection element={element} trackId={trackId} />}
				{hasOwnSound(element) && <VoiceToolsSection clip={{ trackId, elementId: element.id }} element={element} />}
				{(hasOwnSound(element) || element.type === "compound") && <NormalizeLoudnessSection clips={[{ trackId, elementId: element.id }]} />}
				{(element.type === "video" || (element.type === "audio" && element.sourceType === "upload")) && hasOwnSound(element) && (
					<DenoiseSection clip={{ trackId, elementId: element.id }} disabled={!!element.locked} />
				)}
				{hasOwnSound(element) && <AudioEffectsSummary element={element} />}
				{element.type === "audio" && <SpeedTab element={element} trackId={trackId} />}
				{element.type === "audio" && <TightenPausesSection takes={[{ trackId, elementId: element.id }]} />}
			</>
		),
	};
}

/** Whether the clip plays its own sound: an audio clip, or a video clip whose sound is not split off. */
function hasOwnSound(element: TimelineElement): element is AudioElement | VideoElement {
	return element.type === "audio" || (element.type === "video" && isSourceAudioEnabled({ element }));
}

/** The chain of effects on a clip's sound: equalizer, compressor, muffled/echo/radio/robot, in their order. */
function buildAudioEffectsTab({ element }: { element: AudioElement | VideoElement }): PropertiesTabDef {
	return {
		id: "audioEffects",
		labelKey: "properties.audioEffects",
		icon: <HugeiconsIcon icon={SlidersVerticalIcon} size={16} />,
		titled: true,
		content: ({ trackId }) => <AudioEffectsTab key={element.id} element={element} trackId={trackId} />,
	};
}

function buildSpeedTab({
	element,
}: {
	element: RetimableElement;
}): PropertiesTabDef {
	return {
		id: "speed",
		labelKey: "properties.speed",
		icon: <HugeiconsIcon icon={DashboardSpeed02Icon} size={16} />,
		titled: true,
		content: ({ trackId }) => <SpeedTab element={element} trackId={trackId} />,
	};
}

function buildMasksTab({
	element,
}: {
	element: MaskableElement;
}): PropertiesTabDef {
	return {
		id: "masks",
		labelKey: "properties.masks",
		icon: <HugeiconsIcon icon={LayerMask01Icon} size={16} />,
		titled: true,
		changesCanvas: true,
		content: ({ trackId }) => <MasksTab element={element} trackId={trackId} />,
	};
}

function buildClipEffectsTab({
	element,
}: {
	element: VisualElement;
}): PropertiesTabDef {
	return {
		id: "effects",
		labelKey: "properties.effects",
		icon: <HugeiconsIcon icon={MagicWand05Icon} size={16} />,
		titled: true,
		content: ({ trackId }) => (
			<ClipEffectsTab element={element} trackId={trackId} />
		),
	};
}

function buildTextTab({ element, in3dScene }: { element: TextElement; in3dScene: boolean }): PropertiesTabDef {
	const solid = is3dText(element);
	return {
		id: "text",
		labelKey: "common.text",
		icon: <HugeiconsIcon icon={TextFontIcon} size={16} />,
		content: ({ trackId }) => (
			<>
				<ElementParamsTab element={element} trackId={trackId} groups={[{ rows: ["content"] }]} sectionKey="text-content" />
				<TextOffCanvasHint element={element} />
				{!element.caption && <Text3dSection element={element} trackId={trackId} />}
				<CaptionProperties element={element} trackId={trackId} part="presets" />
				{/* A caption is never in 3D: timing the words would make it flat. */}
				{!solid && <CaptionProperties element={element} trackId={trackId} part="words" />}
				<ElementParamsTab element={element} trackId={trackId} groups={solid ? TEXT_GROUPS_IN_3D : element.caption ? CAPTION_GROUPS : TEXT_GROUPS} sectionKey="text" />
				{solid && <Text3dNotDrawnNote in3dScene={in3dScene} />}
			</>
		),
	};
}

/** The shape, look, turn, camera and light of text in 3D, and its words and letters. */
function buildText3dTab({ element, in3dScene }: { element: TextElement; in3dScene: boolean }): PropertiesTabDef {
	return {
		id: TEXT_3D_TAB,
		labelKey: "params.text3d",
		icon: <HugeiconsIcon icon={CubeIcon} size={16} />,
		content: ({ trackId }) => (
			<>
				{in3dScene && <Scene3dNote id="modelNote" oneLight={isShadedByOneLight(element.params)} />}
				<ElementParamsTab
					element={element}
					trackId={trackId}
					groups={in3dScene ? TEXT3D_IN_SCENE_GROUPS : TEXT3D_GROUPS}
					extraParams={text3dParams}
					sectionKey="text3d"
				/>
				<TextPartsSection key={element.id} element={element} trackId={trackId} />
			</>
		),
	};
}

function buildGraphicTab({
	element,
}: {
	element: GraphicElement;
}): PropertiesTabDef {
	return {
		id: "graphic",
		labelKey: "properties.graphic",
		icon: <OcShapesIcon size={16} />,
		titled: true,
		content: ({ trackId }) => <GraphicTab element={element} trackId={trackId} />,
	};
}

function buildStandaloneEffectTab({
	element,
}: {
	element: EffectElement;
}): PropertiesTabDef {
	return {
		id: "effects",
		labelKey: "properties.effects",
		icon: <HugeiconsIcon icon={MagicWand05Icon} size={16} />,
		titled: true,
		content: ({ trackId }) => (
			<StandaloneEffectTab element={element} trackId={trackId} />
		),
	};
}

function getTextConfig({
	element,
	stands,
}: {
	element: TextElement;
	stands?: Stands;
}): ElementPropertiesConfig {
	const solid = is3dText(element);
	return {
		defaultTab: "text",
		tabs: [
			buildTextTab({ element, in3dScene: !!stands }),
			...(solid ? [buildText3dTab({ element, in3dScene: !!stands })] : []),
			buildTransformTab({ element, stands: stands && solid ? "solidText" : stands }),
			buildAnimationTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getVideoConfig({
	element,
	mediaAsset,
	stands,
}: {
	element: VideoElement;
	mediaAsset: MediaAsset | undefined;
	stands?: Stands;
}): ElementPropertiesConfig {
	const showAudioTab = mediaAsset?.hasAudio !== false;
	return {
		defaultTab: "transform",
		tabs: [
			buildVideoTransformTab({ element, stands }),
			buildAnimationTab({ element }),
			...(showAudioTab ? [buildAudioTab({ element })] : []),
			...(showAudioTab && hasOwnSound(element) ? [buildAudioEffectsTab({ element })] : []),
			buildSpeedTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getImageConfig({
	element, mediaAsset, in3dScene,
}: {
	element: ImageElement; mediaAsset?: MediaAsset; in3dScene?: boolean;
}): ElementPropertiesConfig {
	const isModel = !!mediaAsset && isModelFile(mediaAsset.file);
	return {
		defaultTab: "transform",
		tabs: [
			...(isModel ? [{
				id: "model3d", labelKey: "properties.model" as const, icon: <HugeiconsIcon icon={CubeIcon} size={16} />,
				content: ({ trackId }: TabContentProps) => (
					<>
						<OpenInBlenderButton mediaId={element.mediaId} />
						{in3dScene && <Scene3dNote id="modelNote" oneLight={isShadedByOneLight(element.params)} />}
						<ElementParamsTab element={element} trackId={trackId} groups={in3dScene ? MODEL3D_IN_SCENE_GROUPS : MODEL3D_GROUPS} sectionKey="model3d" />
						<ModelAnimationSection element={element} trackId={trackId} mediaAsset={mediaAsset} />
						<ModelPartsSection element={element} trackId={trackId} mediaAsset={mediaAsset} />
					</>
				),
			}] : []),
			buildTransformTab({ element, stands: in3dScene ? (isModel ? "model" : "flat") : undefined }),
			buildAnimationTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getStickerConfig({
	element,
	stands,
}: {
	element: StickerElement;
	stands?: Stands;
}): ElementPropertiesConfig {
	return {
		defaultTab: "transform",
		tabs: [
			buildTransformTab({ element, stands }),
			buildAnimationTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

/**
 * A 3D scene's camera, light or ground: its own settings and place in one tab. A light and the ground can
 * also fade in and out; nothing else a shape has does anything for them.
 */
function getSceneClipConfig({ element, in3dScene }: { element: GraphicElement; in3dScene?: boolean }): ElementPropertiesConfig {
	const settings = buildGraphicTab({ element });
	return {
		defaultTab: "graphic",
		tabs: [
			{
				...settings,
				icon: <HugeiconsIcon icon={SCENE_CLIP_ICONS[element.definitionId]} size={16} />,
				content: (props) => (
					<>
						{!in3dScene && <Scene3dNote id="onlyInside" />}
						{settings.content(props)}
						<ElementParamsTab
							element={element}
							trackId={props.trackId}
							groups={sceneClipGroups(element, SHAKE_GROUP, HELD_GROUP)}
							extraParams={SCENE_CLIP_PARAMS}
							sectionKey="scene-clip"
						/>
						{element.definitionId === CAMERA_3D_ID && <HeldFromVideo element={element} trackId={props.trackId} />}
						{element.definitionId === CAMERA_3D_ID && <MotionBlurSection element={element} trackId={props.trackId} help="motionBlur.camera" />}
					</>
				),
			},
			...(element.definitionId === CAMERA_3D_ID ? [] : [buildAnimationTab({ element })]),
		],
	};
}

function getGraphicConfig({
	element,
	in3dScene,
}: {
	element: GraphicElement;
	in3dScene?: boolean;
}): ElementPropertiesConfig {
	if (isSceneClip(element)) return getSceneClipConfig({ element, in3dScene });
	if (isController(element)) {
		const groups = in3dScene ? CONTROLLER_3D_GROUPS : CONTROLLER_GROUPS;
		return { defaultTab: "transform", tabs: [buildTransformTab({ element, stands: in3dScene ? "flat" : undefined, groups })] };
	}
	return {
		defaultTab: "graphic",
		tabs: [
			buildGraphicTab({ element }),
			buildTransformTab({ element, stands: in3dScene ? "flat" : undefined }),
			buildAnimationTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getAudioConfig({
	element,
}: {
	element: AudioElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "audio",
		tabs: [buildAudioTab({ element }), buildAudioEffectsTab({ element })],
	};
}

function getEffectConfig({
	element,
}: {
	element: EffectElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "effects",
		tabs: [buildStandaloneEffectTab({ element })],
	};
}

// Compound clip: name and actions (a multicam clip's angles and sounds; a template's fields), transform + blending like video, nested audio volume/mute.
function getCompoundConfig({
	element,
	stands,
	isTemplate,
}: {
	element: CompoundElement;
	stands?: Stands;
	isTemplate?: boolean;
}): ElementPropertiesConfig {
	return {
		defaultTab: "compound",
		tabs: [
			isTemplate ? {
				id: "compound",
				labelKey: "template.tab",
				icon: <HugeiconsIcon icon={LayoutTopIcon} size={16} />,
				titled: true,
				content: ({ trackId }) => <TemplateTab key={element.id} element={element} trackId={trackId} />,
			} : {
				id: "compound",
				labelKey: element.angle ? "multicam.clip" : "properties.compound",
				icon: <HugeiconsIcon icon={Layers01Icon} size={16} />,
				titled: true,
				content: ({ trackId }) => (
					<>
						<CompoundTab key={element.id} element={element} trackId={trackId} />
						{!element.angle && <Scene3dSection sceneId={element.sceneId} host={{ trackId, element }} />}
					</>
				),
			},
			buildTransformTab({ element, stands }),
			buildAnimationTab({ element }),
			buildAudioTab({ element }),
			buildMasksTab({ element }),
		],
	};
}

/** CapCut's tabs: Video, Audio, Speed, Animation and Mask, then what it has elsewhere. A tab not listed goes before them. */
const CAPCUT_TABS = ["transform", "audio", "audioEffects", "speed", "animation", "masks", "effects"];

/** A clip's tabs in the order, and with the first name, of the style's app. */
export function styleTabs(tabs: PropertiesTabDef[], { style, type }: { style: EditorStyle; type: TimelineElement["type"] }): PropertiesTabDef[] {
	if (style !== "capcut") return tabs;
	const picture = type === "video" || type === "image" || type === "compound";
	return tabs
		.map((tab) => picture && tab.id === "transform" ? { ...tab, labelKey: "properties.videoTab" as const } : tab)
		.sort((a, b) => CAPCUT_TABS.indexOf(a.id) - CAPCUT_TABS.indexOf(b.id));
}

export function getPropertiesConfig({
	element,
	mediaAssets,
	in3dScene,
	isTemplate,
}: {
	element: TimelineElement;
	mediaAssets: MediaAsset[];
	/** The open scene is a 3D one. */
	in3dScene?: boolean;
	/** The compound clip's content is a template. */
	isTemplate?: boolean;
}): ElementPropertiesConfig {
	// What is not a 3D model stands in the scene as a flat clip.
	const stands = in3dScene ? "flat" : undefined;
	switch (element.type) {
		case "text":
			return getTextConfig({ element, stands });
		case "video": {
			const mediaAsset = mediaAssets.find((a) => a.id === element.mediaId);
			return getVideoConfig({ element, mediaAsset, stands });
		}
		case "image":
			return getImageConfig({ element, mediaAsset: mediaAssets.find((a) => a.id === element.mediaId), in3dScene });
		case "sticker":
			return getStickerConfig({ element, stands });
		case "graphic":
			return getGraphicConfig({ element, in3dScene });
		case "audio":
			return getAudioConfig({ element });
		case "effect":
			return getEffectConfig({ element });
		case "compound":
			return getCompoundConfig({ element, stands, isTemplate });
	}
}
