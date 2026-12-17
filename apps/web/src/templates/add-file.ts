// A template file the person chose or dropped, put among their own.
import { openTemplateFile, TEMPLATE_LIMITS, type TemplateFile } from "./file";
import { loadOwnTemplates, ownTemplate, saveOwn, useOwnTemplates } from "./own";
import type { TemplateHead } from "./own-types";
import { freeName, namedLike } from "./save-draft";

/** One of theirs has the same name and is another design: it takes its place, gets a name of its own, or stays out. */
export type SameName = "replace" | "new" | null;

const design = ({ frame, duration, in: start, out, fields, space, tracks, clip, pictures }: TemplateFile) => JSON.stringify([frame, duration, start, out, fields, space, tracks, clip, pictures]);

async function read(given: File): Promise<TemplateFile> {
	if (given.size > TEMPLATE_LIMITS.bytes) throw new Error("larger than 8 MB");
	let content: unknown;
	try {
		content = JSON.parse((await given.text()).replace(/^﻿/, ""));
	} catch {
		throw new Error("this is not a bopcut template");
	}
	return openTemplateFile(content);
}

/**
 * Checks it and saves it, with the id it has when that is free, so clips made from it on another computer know it.
 * `known`: they had this one already. Null when the person left it out. Throws with the reason when it is no template.
 */
export async function addTemplateFile(given: File, ask: (name: string) => Promise<SameName>): Promise<{ head: TemplateHead; known: boolean } | null> {
	const file = await read(given);
	await loadOwnTemplates();
	const { templates, failed } = useOwnTemplates.getState();
	if (failed || !templates) throw new Error("The templates could not be reached");
	const taken = namedLike(templates, file.name);
	const sameId = templates.find(({ id }) => id === file.id);
	for (const head of new Set([taken, sameId])) {
		if (head && design((await ownTemplate(head.id)).file) === design(file)) return { head, known: true };
	}
	if (!taken) return { head: await saveOwn(file), known: false };
	const choice = await ask(taken.name);
	if (!choice) return null;
	// Others can have been saved while it was asked.
	if (choice === "new") await loadOwnTemplates();
	const head = choice === "replace" ? await saveOwn({ ...file, id: taken.id }, true) : await saveOwn({ ...file, name: freeName(useOwnTemplates.getState().templates ?? templates, file.name) });
	return { head, known: false };
}
