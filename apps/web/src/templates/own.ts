// The person's own templates as the editor has them: the list, one of them, and what is done to them.
import { create } from "zustand";
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement, TScene } from "@/timeline";
import { deepCopyCompoundElements } from "@/timeline/compound";
import { buildDefaultParamValues, getBuiltInElementParams } from "@/params/registry";
import { mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import type { BuiltTemplate } from "./build";
import type { Frame } from "./definition";
import { sceneOfFile, type TemplateFile } from "./file";
import { fitClip, fitToFrame } from "./fit-frame";
import { TemplateGone, type TemplateHead } from "./own-types";
import { stretchTemplate, wholeTemplatePatch } from "./stretch";

const PATH = "/api/agent/templates";

/** The list, read when something shows it and again after a change made here; null before. */
export const useOwnTemplates = create<{ templates: TemplateHead[] | null; problems: { file: string; problem: string }[]; failed: boolean }>(() => ({ templates: null, problems: [], failed: false }));

async function ask<T>(query: string, init?: { method: string; body?: unknown }): Promise<T> {
	const response = await fetch(`${PATH}${query}`, {
		cache: "no-store", method: init?.method ?? "GET",
		...(init?.body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
	});
	const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
	if (response.status === 404) throw new TemplateGone(body?.error);
	if (!response.ok || !body) throw new Error(body?.error ?? "The templates could not be reached");
	return body;
}

let reading = 0;
export async function loadOwnTemplates(): Promise<void> {
	const turn = ++reading;
	try {
		const { templates, problems } = await ask<{ templates: TemplateHead[]; problems: { file: string; problem: string }[] }>("");
		if (turn === reading) useOwnTemplates.setState({ templates, problems, failed: false });
	} catch {
		if (turn === reading) useOwnTemplates.setState({ failed: true });
	}
}

const changed = async <T>(work: Promise<T>): Promise<T> => {
	const result = await work;
	void loadOwnTemplates();
	return result;
};

export const ownTemplate = (id: string) => ask<{ file: TemplateFile; hash: string }>(`?id=${encodeURIComponent(id)}`);
/** Saves it as a new one, or with `replace` in place of the one with its id. */
export const saveOwn = (file: unknown, replace = false) => changed(ask<TemplateHead>("", { method: "POST", body: { file, replace } }));
export const renameOwn = (id: string, name: string) => changed(ask<TemplateHead>("", { method: "PATCH", body: { id, name } }));
/** Deletes it; what it gives back brings it back through `saveOwn`. */
export const deleteOwn = (id: string) => changed(ask<{ file: TemplateFile }>(`?id=${encodeURIComponent(id)}`, { method: "DELETE" }));
export const ownStrip = ({ id, strip }: TemplateHead) => (strip ? `${PATH}?id=${encodeURIComponent(id)}&strip=${strip}` : undefined);

/** One of the person's own templates as a clip for this frame, with new ids; `duration` in seconds. */
export function buildOwnTemplate({ file, hash, frame, duration }: { file: TemplateFile; hash: string; frame: Frame; duration?: number }): BuiltTemplate {
	const whole = fitToFrame(sceneOfFile(file, hash), frame);
	const length = duration === undefined ? calculateTotalDuration({ tracks: whole.tracks }) : mediaTimeFromSeconds({ seconds: duration });
	const content: TScene = stretchTemplate(whole, length);
	const { params = {}, ...moves } = file.clip ? fitClip(file.clip, file.frame, frame) : {};
	const clip: CompoundElement = {
		id: "clip", type: "compound", name: file.name, sceneId: content.id, startTime: ZERO_MEDIA_TIME, duration: length, ...wholeTemplatePatch(length),
		params: { ...buildDefaultParamValues(getBuiltInElementParams({ type: "compound" })), ...params }, ...moves,
	};
	const { elements: [element], scenes: [scene] } = deepCopyCompoundElements({ elements: [clip], sourceScenes: [content] });
	return { scene, element };
}
