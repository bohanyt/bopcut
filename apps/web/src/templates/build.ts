// A design made into a clip for the timeline: an ordinary compound clip whose content is a template.
import { applyAgentKeyframes, type BuildContext, buildAgentCompound, cloneTracks, compoundContentElements } from "@/agent/compound-content";
import type { AgentCompoundContent } from "@/agent/elements";
import type { Locale } from "@/i18n/locale";
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { mediaTimeFromSeconds, type MediaTime } from "@/wasm";
import type { Frame, TemplateDefinition } from "./definition";
import { asMade, fillTemplate } from "./fields";
import { type Layout, refitLetters } from "./letters";
import { stretchTemplate, wholeTemplatePatch } from "./stretch";

/** The frame a design's `fits` are written for. */
export const WRITTEN_FOR: Frame = { width: 1920, height: 1080 };

export type BuiltTemplate = { scene: TScene; /** The clip that shows it; its start time says nothing. */ element: CompoundElement };

const layoutOf = (content: AgentCompoundContent, { height }: Frame): Layout => ({ params: new Map(compoundContentElements(content).map(({ agent_id = "", params = {} }) => [agent_id, params])), height });

/**
 * The design for a frame, filled in: `values` by field id, the design's own words in `locale` for the others.
 * `duration` in seconds. With an `agentId` the clips inside are the agent's, named `<agentId>.<part>`.
 */
export function buildTemplate({ definition, frame, locale, values = {}, duration, agentId: owner }: {
	definition: TemplateDefinition; frame: Frame; locale: Locale; values?: Record<string, unknown>; duration?: number; agentId?: string;
}): BuiltTemplate {
	const words = Object.fromEntries(definition.fields.flatMap(({ id, text }) => (text ? [[id, text[locale]]] : [])));
	const context: BuildContext = { canvas: frame, keyframes: [], mediaFor: () => undefined, existing: [], created: [], attachments: [], rules: [], motions: [] };
	const content = definition.content(frame, words);
	const built = buildAgentCompound({
		e: { name: definition.name[locale], start: 0, duration: definition.duration, compound: content },
		hostSceneId: "", ctx: context,
	});
	const [scene] = applyAgentKeyframes({ scenes: context.created, keyframes: context.keyframes, defaultSceneId: "", strict: true });
	const tracks = cloneTracks(scene.tracks);
	const ids = new Map<string, string>();
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		track.elements = (track.elements as (TimelineElement & { agentId?: string })[]).map(({ agentId, ...element }) => {
			if (agentId) ids.set(agentId, element.id);
			return owner && agentId ? { ...element, agentId: `${owner}.${agentId}` } : element;
		}) as typeof track.elements;
	}
	const seconds = (value: number) => mediaTimeFromSeconds({ seconds: value });
	const sameShape = frame.width * WRITTEN_FOR.height === frame.height * WRITTEN_FOR.width;
	const [before, after] = [layoutOf(sameShape ? content : definition.content(WRITTEN_FOR, words), sameShape ? frame : WRITTEN_FOR), layoutOf(content, frame)];
	const whole: TScene = {
		...scene, tracks,
		template: {
			from: { id: definition.id, hash: String(definition.version) },
			name: definition.name[locale],
			frame: { width: frame.width, height: frame.height },
			in: seconds(definition.in), out: seconds(definition.out),
			fields: definition.fields.map((field) => refitLetters(field, before, after)).map(({ id, name, fits, set }) => ({
				id, name: name[locale], ...(fits && { fits }),
				set: set.map((target) => ({ ...target, element: ids.get(target.element) ?? target.element })),
			})),
		},
	};
	const filled = fillTemplate(asMade(fillTemplate(whole, definition.start?.(frame) ?? {}), ({ field }) => Object.hasOwn(values, field.id)), values);
	const length = (duration === undefined ? calculateTotalDuration({ tracks }) : seconds(duration)) as MediaTime;
	const { agentId: _none, ...element } = built as CompoundElement & { agentId?: string };
	return { scene: stretchTemplate(filled, length), element: { ...element, duration: length, ...wholeTemplatePatch(length) } };
}
