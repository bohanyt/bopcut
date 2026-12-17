// One of the person's own templates made into a clip for the timeline, as `build` does with a design bopcut comes with.
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement, TScene } from "@/timeline";
import { deepCopyCompoundElements } from "@/timeline/compound";
import { buildDefaultParamValues, getBuiltInElementParams } from "@/params/registry";
import { mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import type { BuiltTemplate } from "./build";
import type { Frame } from "./definition";
import { asMade, fillTemplate } from "./fields";
import { sceneOfFile, type TemplateFile } from "./file";
import { fitClip, fitToFrame } from "./fit-frame";
import { stretchTemplate, wholeTemplatePatch } from "./stretch";
import { clipList, mapClips } from "./tracks";

/** A template file as it is read, and which version of it that is. */
export type OwnTemplate = {
	file: TemplateFile;
	hash: string;
	/** The project's media its pictures are, by their name in the file: added before it is built (templates/pictures). */
	media?: Readonly<Record<string, string>>;
};

/** Its pictures by their own names: for what does not reach a project. */
export const picturesAsNamed = ({ pictures = {} }: Pick<TemplateFile, "pictures">): Record<string, string> => Object.fromEntries(Object.keys(pictures).map((key) => [key, key]));

/** The content with the project's pictures. */
function withMedia(scene: TScene, media: Readonly<Record<string, string>>): TScene {
	return {
		...scene,
		tracks: mapClips(scene.tracks, (element) => {
			if (element.type !== "image" || !element.mediaId) return element;
			const mediaId = Object.hasOwn(media, element.mediaId) ? media[element.mediaId] : undefined;
			if (!mediaId) throw new Error(`the picture ${element.mediaId} of this template is not in the project`);
			return { ...element, mediaId };
		}),
	};
}

/**
 * A template file as a clip for this frame, with new ids: `duration` in seconds, `values` by field id. With an
 * `agentId` the clips inside are the agent's, named `<agentId>.<part>`.
 */
export function buildOwnTemplate({ file, hash, media = {}, frame, duration, values = {}, agentId }: OwnTemplate & { frame: Frame; duration?: number; values?: Record<string, unknown>; agentId?: string }): BuiltTemplate {
	const whole = fitToFrame(withMedia(sceneOfFile(file, hash), media), frame);
	const length = duration === undefined ? calculateTotalDuration({ tracks: whole.tracks }) : mediaTimeFromSeconds({ seconds: duration });
	const content = stretchTemplate(fillTemplate(asMade(whole, ({ field }) => Object.hasOwn(values, field.id)), values), length);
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
