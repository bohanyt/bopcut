import { agentKeyframeValue } from "./keyframe-value";
import type { ParamValues } from "@/params";
import type { TextElement } from "@/timeline";
import { buildTextElement } from "@/timeline/element-utils";
import { generateUUID } from "@/utils/id";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import {
	distributeWordTimings,
	makeCaption,
	reconcileCaptionEdit,
	type CaptionData,
	type CaptionWord,
} from "@/text/caption";
import { textWidthShare } from "@/text/frame-room";
import { flatStyle, validateTextPreset, type TextStylePreset } from "@/text/presets";
import type { AgentElement, PendingKeyframe } from "./elements";

/** A caption nobody gave a size comes in as large as the app's own (see subtitles): a title's size runs out of the frame. */
const CAPTION_SIZE = 5;

export interface AgentCaption {
	text: string;
	words?: CaptionWord[];
	preset?: string;
	style?: ParamValues;
	highlight?: {
		color: string;
		emphasisColor?: string;
		/** How many times the text's size the emphasized words are. */
		emphasisScale?: number;
		scale?: number;
		enabled?: boolean;
	};
}

export function resolveCaptionPreset(
	caption: AgentCaption,
	presets: readonly TextStylePreset[],
): AgentCaption;
export function resolveCaptionPreset(
	caption: Partial<AgentCaption>,
	presets: readonly TextStylePreset[],
): Partial<AgentCaption>;
export function resolveCaptionPreset(
	caption: Partial<AgentCaption>,
	presets: readonly TextStylePreset[],
): Partial<AgentCaption> {
	if (!caption.preset) return caption;
	const preset = presets.find((preset) => preset.name === caption.preset);
	if (!preset) throw new Error(`Text preset not found: ${caption.preset}`);
	return {
		...caption,
		preset: undefined,
		style: { ...validateTextPreset(preset).style, ...caption.style },
	};
}

export function captionStyle(caption: Pick<Partial<AgentCaption>, "preset" | "style" | "highlight">): ParamValues {
	if (caption.preset)
		throw new Error(`Text preset has not been loaded: ${caption.preset}`);
	// The highlight shorthand goes through the same checks as a style: colors must parse and the
	// scale is kept to the range the properties panel allows.
	const highlight = caption.highlight;
	const emphasisColor = highlight?.emphasisColor ?? highlight?.color;
	return flatStyle(validateTextPreset({
		name: "Style",
		style: {
			...(caption.style ?? {}),
			...(highlight && {
				"caption.activeEnabled": highlight.enabled ?? true,
				...(highlight.color !== undefined && { "caption.activeColor": highlight.color }),
				...(emphasisColor !== undefined && { "caption.highlightColor": emphasisColor }),
				...(highlight.emphasisScale !== undefined && { "caption.highlightScale": highlight.emphasisScale }),
				"caption.activeScale": highlight.scale ?? 1,
			}),
		},
	}).style);
}

export function updateAgentCaption(
	element: TextElement,
	caption: Partial<AgentCaption>,
): TextElement {
	const text = caption.text ?? String(element.params.content ?? "");
	const next = {
		...element,
		params: { ...element.params, ...captionStyle(caption), content: text },
	};
	if (caption.words || !element.caption)
		return { ...next, caption: captionWords(element, text, caption.words) };
	return reconcileCaptionEdit(element, next);
}

/**
 * Word timings for a caption element. Given words are in seconds of the untrimmed element, so they are
 * checked against its whole extent (a split half keeps the words of the other half). Without words, the
 * text is spread over the visible part.
 */
function captionWords(
	element: Pick<TextElement, "duration" | "trimStart" | "trimEnd">,
	text: string,
	words?: CaptionWord[],
): CaptionData {
	const visible = element.duration / TICKS_PER_SECOND;
	const trimStart = (element.trimStart ?? 0) / TICKS_PER_SECOND;
	if (words) return makeCaption(text, trimStart + visible + (element.trimEnd ?? 0) / TICKS_PER_SECOND, words);
	makeCaption(text, visible);
	return distributeWordTimings(text, visible, trimStart);
}

/** The caption with its text: written beside it as `text`, as any other text clip takes it, or only in its words, it is that. */
function withText(e: AgentElement, caption: AgentCaption): AgentCaption {
	return { ...caption, text: caption.text ?? e.text ?? caption.words?.map(({ text }) => text).join(" ") ?? "" };
}

/**
 * Checks a caption element of a bundle or draft without building it: its preset must be resolved, its style
 * valid and its words must fit. Throws the same errors the build would.
 */
export function checkAgentCaption(e: AgentElement): void {
	if (!e.caption) return;
	const caption = withText(e, e.caption);
	captionStyle(caption);
	const seconds = (value: number | undefined) => mediaTimeFromSeconds({ seconds: value ?? 0 });
	captionWords(
		{ duration: seconds(e.duration), trimStart: seconds(e.trimStart), trimEnd: seconds(0) },
		caption.text,
		caption.words,
	);
}

export function buildAgentCaption({
	e,
	trackId,
	sceneId,
	canvas,
	keyframes,
	sized,
}: {
	/** Whether its size is given, by its params, keyframes or style. */
	sized: boolean;
	e: AgentElement;
	trackId: string;
	sceneId?: string;
	canvas: { width: number; height: number };
	keyframes: PendingKeyframe[];
}): TextElement {
	if (!e.caption) throw new Error("Missing caption");
	const caption = withText(e, e.caption);
	const base: TextElement = {
		...buildTextElement({
			raw: { name: e.name, params: { content: caption.text } },
			startTime: mediaTimeFromSeconds({ seconds: e.start }),
		}),
		id: generateUUID(),
		agentId: e.agent_id,
		groupId: e.group,
		duration: mediaTimeFromSeconds({ seconds: e.duration }),
		trimStart: mediaTimeFromSeconds({ seconds: e.trimStart ?? 0 }),
	};
	const element = updateAgentCaption(
		{
			...base,
			params: {
				...base.params,
				"caption.maxWidth": canvas.width * textWidthShare(canvas),
				...(!sized && { fontSize: CAPTION_SIZE }),
				...e.params,
			},
		},
		caption,
	);
	for (const key of e.keyframes ?? []) {
		for (const propertyPath of key.path === "scale"
			? ["transform.scaleX", "transform.scaleY"]
			: [key.path]) {
			keyframes.push({
				trackId,
				sceneId,
				elementId: element.id,
				propertyPath,
				time: key.time,
				interpolation: key.interpolation,
				easing: key.easing,
				value: agentKeyframeValue({ params: element.params as Record<string, unknown>, propertyPath, keyframe: key }),
			});
		}
	}
	return element;
}
