import type { ParamValue } from "@/params";
import type { MediaTime } from "@/wasm";

/** A property a field sets: `param` is a key of the element's params, or `hidden`. */
export type TemplateTarget = {
	element: string;
	param: string;
	/** Takes black or white instead, whichever reads best on the field's color. */
	as?: "ink";
};

/**
 * Something to fill in. It stores no value: it shows the first target's and writes all of them, so it always
 * agrees with the picture.
 */
export type TemplateField = {
	/** Stable, for agents and updates: "title". */
	id: string;
	name: string;
	set: TemplateTarget[];
	/** Text only: about how many characters fit at full size, all of its lines together. */
	fits?: number;
};

/** What makes a compound clip's content a template (`TScene.template`). */
export type SceneTemplate = {
	/** Where it came from, and which version of it. `made` is what that version has of its own, so an update knows what was filled in since. */
	from?: { id: string; hash: string; made?: { in: MediaTime; out: MediaTime; values: Record<string, ParamValue> } };
	name: string;
	/** The frame its layout is made for now. */
	frame: { width: number; height: number };
	/** The wanted lengths of the start and the end: they keep them when the clip is made longer or shorter. */
	in: MediaTime;
	out: MediaTime;
	/** In the order shown. */
	fields: TemplateField[];
};
