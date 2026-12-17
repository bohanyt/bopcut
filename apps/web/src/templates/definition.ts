import type { AgentCompoundContent } from "@/agent/elements";
import type { Locale } from "@/i18n/locale";
import type { TemplateTarget } from "./types";

export type Frame = { width: number; height: number };
/** A text in each language of the interface. */
export type Words = Record<Locale, string>;
export type TemplateGroup = "names" | "titles" | "cards";

/** A design bopcut comes with: what its content is in a frame of a given size, as a draft would write it. */
export type TemplateDefinition = {
	id: string;
	/** Goes up when the design changes, so a placed copy can tell that there is a newer one. */
	version: number;
	group: TemplateGroup;
	name: Words;
	/** When to use it, in a few words. */
	about: Words;
	/** Seconds: the whole, and the start and the end that keep their length. */
	duration: number;
	in: number;
	out: number;
	fields: {
		id: string;
		name: Words;
		/** The text it starts with; the content has the values of the others. */
		text?: Words;
		/** In a 16:9 frame: about how many characters fit at full size, all of its lines together. */
		fits?: number;
		/** `element`: the `agent_id` of a clip in the content. */
		set: TemplateTarget[];
	}[];
	/** What the other fields start with, when that is not what the content has: a part that is off in this frame. */
	start?: (frame: Frame) => Record<string, unknown>;
	content: (frame: Frame, text: Record<string, string>) => AgentCompoundContent;
};
