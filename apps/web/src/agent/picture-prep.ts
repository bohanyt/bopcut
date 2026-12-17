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
