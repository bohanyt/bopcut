// What the "Save as template" dialog starts from: the compound clip chosen, or the one the chosen clips would become.
import type { EditorCore } from "@/core";
import type { CompoundElement, ElementRef, TScene } from "@/timeline";
import { buildCompoundFromElements, isAutoCompoundName, isCompoundElement } from "@/timeline/compound";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { Frame } from "./definition";
import { type FileGroup, TEMPLATE_LIMITS, toFileName } from "./file";
import type { TemplateHead } from "./own-types";
import { type FieldChoice, fieldChoices, guessTiming, shownContent } from "./save";
import type { SceneTemplate } from "./types";
import { clipList } from "./tracks";

export type SaveDraft = {
	clips: ElementRef[];
	/** What the clip shows. */
	content: TScene;
	clip: CompoundElement;
	frame: Frame;
	name: string;
	group: FileGroup;
	choices: FieldChoice[];
	/** Seconds. */
	timing: { in: number; out: number };
	/** The clip shows all of its content: saving makes it a template here too. */
	whole: boolean;
};

const rounded = (seconds: number) => Math.round(seconds * 100) / 100;

/** Throws as making a compound clip does, when the clips cannot be one. */
export function saveDraft(editor: EditorCore, clips: ElementRef[], own: readonly TemplateHead[] = []): SaveDraft {
	const open = editor.scenes.getActiveScene();
	const found = (scenes: readonly TScene[], id: string, host = scenes.find((scene) => scene.id === open.id)) => (host ? clipList(host.tracks).find((element) => element.id === id) : undefined);
	const before = editor.scenes.getScenes();
	const only = clips.length === 1 ? found(before, clips[0].elementId) : undefined;
	const made = only && isCompoundElement(only) ? null : buildCompoundFromElements({ scenes: before, hostSceneId: open.id, elements: clips, name: "" });
	const clip = (made ? found(made.scenes, made.compound.elementId) : only) as CompoundElement;
	const scene = (made?.scenes ?? before).find(({ id }) => id === clip.sceneId);
	if (!scene) throw new Error("Compound clip not found");
	const content = shownContent(scene, clip);
	const choices = fieldChoices(content);
	const from = own.find(({ id }) => id === scene.template?.from?.id);
	const design = BUILT_IN_TEMPLATES.find(({ id }) => id === scene.template?.from?.id);
	const title = choices.find(({ kind, as }) => kind === "text" && as === "title")?.value;
	const guess = content.template ?? guessTiming(content);
	return {
		clips, content, clip, choices, whole: content === scene,
		frame: scene.template?.frame ?? editor.project.getCanvasSize(),
		name: toFileName(from?.name ?? (clip.name && !isAutoCompoundName(clip.name) ? clip.name : typeof title === "string" ? title : "")),
		group: from?.group ?? design?.group ?? "titles",
		timing: { in: rounded(mediaTimeToSeconds({ time: guess.in })), out: rounded(mediaTimeToSeconds({ time: guess.out })) },
	};
}

/** The template a saved clip is from then on. */
export const savedTemplate = ({ head, fields, timing, frame }: { head: Pick<TemplateHead, "id" | "hash" | "name">; fields: SceneTemplate["fields"]; timing: { in: number; out: number }; frame: Frame }): SceneTemplate => ({
	from: { id: head.id, hash: head.hash }, name: head.name, frame,
	in: mediaTimeFromSeconds({ seconds: timing.in }), out: mediaTimeFromSeconds({ seconds: timing.out }), fields,
});

/** Whether what is saved is a copy of this version of a template, which it then replaces: not of another one that got its id or its name, nor of one changed since. */
export const isCopyOf = ({ content }: Pick<SaveDraft, "content">, { id, hash }: Pick<TemplateHead, "id" | "hash">) => content.template?.from?.id === id && content.template.from.hash === hash;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The template of the person's own, not of a pack, that has this name. */
export const namedLike = (templates: readonly TemplateHead[], name: string) => templates.find((head) => !head.pack && sameName(head.name, name));

/** "Opener" when it is free, else "Opener 2", "Opener 3", … */
export function freeName(templates: readonly TemplateHead[], name: string): string {
	const wanted = name.trim();
	for (let next = 1; ; next++) {
		const tail = next === 1 ? "" : ` ${next}`;
		const tried = `${wanted.slice(0, TEMPLATE_LIMITS.name - tail.length).trimEnd()}${tail}`;
		if (!namedLike(templates, tried)) return tried;
	}
}
