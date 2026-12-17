// One of the person's own templates made into a clip for the timeline, as `build` does with a design bopcut comes with.
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement } from "@/timeline";
import { deepCopyCompoundElements } from "@/timeline/compound";
import { buildDefaultParamValues, getBuiltInElementParams } from "@/params/registry";
import { mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import type { BuiltTemplate } from "./build";
import type { Frame } from "./definition";
import { fillTemplate } from "./fields";
import { sceneOfFile, type TemplateFile } from "./file";
import { fitClip, fitToFrame } from "./fit-frame";
import { stretchTemplate, wholeTemplatePatch } from "./stretch";
import { clipList, mapClips } from "./tracks";

/** A template file as it is read, and which version of it that is. */
export type OwnTemplate = { file: TemplateFile; hash: string };

/**
 * A template file as a clip for this frame, with new ids: `duration` in seconds, `values` by field id. With an
 * `agentId` the clips inside are the agent's, named `<agentId>.<part>`.
 */
export function buildOwnTemplate({ file, hash, frame, duration, values = {}, agentId }: OwnTemplate & { frame: Frame; duration?: number; values?: Record<string, unknown>; agentId?: string }): BuiltTemplate {
	const whole = fitToFrame(sceneOfFile(file, hash), frame);
	const length = duration === undefined ? calculateTotalDuration({ tracks: whole.tracks }) : mediaTimeFromSeconds({ seconds: duration });
	const content = stretchTemplate(fillTemplate(whole, values), length);
	const { params = {}, ...moves } = file.clip ? fitClip(file.clip, file.frame, frame) : {};
	const clip: CompoundElement = {
		id: "clip", type: "compound", name: file.name, sceneId: content.id, startTime: ZERO_MEDIA_TIME, duration: length, ...wholeTemplatePatch(length),
		params: { ...buildDefaultParamValues(getBuiltInElementParams({ type: "compound" })), ...params }, ...moves,
	};
	const { elements: [element], scenes: [scene] } = deepCopyCompoundElements({ elements: [clip], sourceScenes: [content] });
	if (!agentId) return { scene, element };
	// A copy keeps the order of its clips.
	const parts = new Map(clipList(scene.tracks).map(({ id }, index) => [id, clipList(content.tracks)[index].id]));
	return { scene: { ...scene, tracks: mapClips(scene.tracks, (part) => ({ ...part, agentId: `${agentId}.${parts.get(part.id)}` })) }, element };
}
