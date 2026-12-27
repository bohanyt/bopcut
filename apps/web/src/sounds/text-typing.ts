// The typing of a text as sounds: which keys, from when, and how the clips are named. The Animation tab's button
// (editing/typing-sound) and an agent's `typing-sound` op lay the same ones.
import { typedCharacters } from "@/text/draw-styled";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import { type TypedKey, typedKeys, typingParts } from "@/text/typing-times";
import type { AudioElement, SceneTracks, TextElement } from "@/timeline/types";
import { addMediaTime, type MediaTime, mediaTimeFromSeconds } from "@/wasm";
import { KEY_SECONDS, TYPING_RATE } from "./typing-sound";

/** Keys without a long pause between them: one sound, from `from` seconds after the text's start, on a frame. */
export type TextTyping = { keys: TypedKey[]; from: number };

/** The sounds of a text's typing: each from a frame at or just before its first key. */
export function textTyping({ element, canvasHeight, fps }: { element: TextElement; canvasHeight: number; fps: { numerator: number; denominator: number } }): TextTyping[] {
	const layout = measureTextElement({ element, canvasHeight, localTime: 0, ctx: getTextMeasurementContext() });
	const rate = fps.numerator / fps.denominator;
	return typingParts(typedKeys(element, typedCharacters(layout))).map((keys) => ({ keys, from: Math.floor(keys[0].at * rate + 1e-6) / rate }));
}

/** How long its sound is, in seconds. */
export const typingSeconds = ({ keys, from }: TextTyping): number => Math.ceil((keys[keys.length - 1].at - from + KEY_SECONDS) * TYPING_RATE) / TYPING_RATE;

/** Where its sound starts on the text's timeline. */
export const typingStart = (element: TextElement, { from }: TextTyping): MediaTime => addMediaTime({ a: element.startTime, b: mediaTimeFromSeconds({ seconds: from }) });

/**
 * The sounds of this name that were laid at the same moments before: they make way for the new ones. Not on a locked
 * track, nor a locked clip. When another text of the same name starts with this one, they may be its sounds: only one
 * with the agent id of the new ones goes.
 */
export function typingLaid({ tracks, text, name, starts, agentIds = [] }: {
	tracks: SceneTracks; text: TextElement; name: string; starts: readonly number[]; agentIds?: readonly string[];
}): { trackId: string; element: AudioElement }[] {
	const twin = [...tracks.overlay, tracks.main].some((track) => track.elements.some((other) => other.type === "text" && other.id !== text.id && other.name === text.name && other.startTime === text.startTime));
	return tracks.audio.flatMap((track) => (track.locked ? [] : track.elements)
		.filter((element): element is AudioElement => element.type === "audio" && element.name === name && !element.locked && starts.includes(element.startTime) && (!twin || (!!element.agentId && agentIds.includes(element.agentId))))
		.map((element) => ({ trackId: track.id, element })));
}
