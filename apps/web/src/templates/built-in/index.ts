import type { TemplateDefinition } from "../definition";
import { marginName } from "./margin-name";
import { slabTitle } from "./slab-title";
import { ticketFollow } from "./ticket-follow";

/** The designs bopcut comes with, families together. Free to use and change in any work (CC0). */
export const BUILT_IN_TEMPLATES: readonly TemplateDefinition[] = [marginName, ticketFollow, slabTitle];
