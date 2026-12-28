// The pictures a draft fills templates in with: `fields` names a file as an asset (`{"logo": {"path": "logo.png"}}`),
// which is loaded like a clip's before the timeline changes; its media id goes in its place.
import { isDrawnFile } from "@/media/media-utils";
import type { DraftOp } from "./draft";
import type { AgentAsset, LoadedMedia } from "./elements";

const filesOf = (op: DraftOp): [fields: Record<string, unknown>, names: string[]] => {
	const fields = op && (op.op === "template" || op.op === "set") && op.fields && typeof op.fields === "object" ? op.fields : {};
	return [fields, Object.keys(fields).filter((id) => fields[id] && typeof fields[id] === "object" && !Array.isArray(fields[id]))];
};

/** Whether a field of the op names a file that still has to be loaded. */
export const namesPictureFile = (op: DraftOp): boolean => filesOf(op)[1].length > 0;

export async function fillPictureFields(op: DraftOp, load: (asset: AgentAsset) => Promise<LoadedMedia>): Promise<void> {
	const [fields, names] = filesOf(op);
	for (const id of names) {
		const given = fields[id] as Partial<AgentAsset>;
		const media = await load({ ...given, type: "image", name: given.name ?? (given.path ?? given.url ?? "").split(/[?#]/)[0].split(/[\\/]/).pop()! });
		fields[id] = media.id;
	}
}

/** What a media file is to a template: one the editor draws itself (a 3D model, a Lottie) is not a picture it can show. */
export const templateMediaType = ({ type, name }: { type: string; name: string }): string => (type === "image" && isDrawnFile({ name }) ? "3D or Lottie" : type);

/**
 * A `set` that names a file in a clip's settings (`params.mediaId`): a picture goes to a light or the ground of a 3D
 * scene, a LUT to an adjustment layer. `takesPicture`: whether the clip is such a light or ground. Throws what to send instead.
 */
export function checkSetMedia({ params, element, takesPicture, typeOf }: {
	params: unknown; element: { type: string; agentId?: string; name: string }; takesPicture: boolean; typeOf: (mediaId: string) => string | undefined;
}): void {
	const id = (params as { mediaId?: unknown } | undefined)?.mediaId;
	if (typeof id !== "string" || !id) return;
	const type = typeOf(id), who = element.agentId ?? element.name;
	if (takesPicture) {
		if (type !== "image") throw new Error(`set: mediaId ${id} is ${type ? `${type} media` : "not in the project"}; ${who} takes a picture of the project (a 360° photo as .hdr, .jpg or .png for a light, a picture of where it is wet for the ground)`);
	} else if (type === "image") {
		throw new Error(`set: mediaId ${id} is a picture, and ${who} takes none in its settings: only a light or the ground of a 3D scene does (an adjustment layer takes a LUT)`);
	}
}
