import type { Frame } from "./definition";
import type { TemplateFieldKind } from "./fields";
import type { FileGroup } from "./file";

/** It was deleted, or never was in this workspace. */
export class TemplateGone extends Error {}

/** One of the person's own templates, or one of a pack, as the list has it: all but its content. */
export type TemplateHead = {
	id: string;
	name: string;
	/** The name of the pack it is in: it can be used, not changed. Absent for one of their own. */
	pack?: string;
	group: FileGroup;
	about?: string;
	frame: Frame;
	/** Seconds. */
	duration: number;
	in: number;
	out: number;
	fields: { id: string; name: string; kind: TemplateFieldKind; fits?: number }[];
	fonts: string[];
	space?: "3d";
	/** How many pictures its file holds. */
	pictures?: number;
	/** Which version of it this is: a copy on a timeline has the one it was made from. */
	hash: string;
	/** It has pictures of it playing; the number changes with them. */
	strip?: number;
};
