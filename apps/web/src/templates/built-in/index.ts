import type { TemplateDefinition } from "../definition";
import { marginName } from "./margin-name";
import { marginPlace } from "./margin-place";
import { marginQuote } from "./margin-quote";
import { marginTitle } from "./margin-title";
import { slabEnd } from "./slab-end";
import { slabHook } from "./slab-hook";
import { slabName } from "./slab-name";
import { slabNumber } from "./slab-number";
import { slabTitle } from "./slab-title";
import { ticketChapter } from "./ticket-chapter";
import { ticketFollow } from "./ticket-follow";
import { ticketName } from "./ticket-name";

/**
 * The designs bopcut comes with, families together: a video looks best with those of one. Free to use and change in
 * any work (CC0).
 */
export const BUILT_IN_TEMPLATES: readonly TemplateDefinition[] = [
	marginName, marginPlace, marginTitle, marginQuote,
	ticketName, ticketChapter, ticketFollow,
	slabName, slabHook, slabTitle, slabNumber, slabEnd,
];
