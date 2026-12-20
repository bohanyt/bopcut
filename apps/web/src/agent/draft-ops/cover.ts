// The cover op: a new scene with the clean frame at a moment, its cut-out subject with an outline and up to two
// lines of big text, as the preview's Make a cover does. The editor reads the frame and cuts the subject out
// before the draft runs (cover-prep).
import { coverScene, withCoverSubject } from "@/cover/scene";
import { coverOpError } from "../cover-prep";
import type { DraftContext, OpOf } from "./context";
import { MAX_MIX_NAME } from "./mix";

export function coverOp(ctx: DraftContext, op: OpOf<"cover">, result: any): void {
	const wrong = coverOpError(op);
	if (wrong) throw new Error(`cover: ${wrong}`);
	const taken = new Set(ctx.list.map(({ name }) => name));
	const wanted = op.name?.trim();
	if (wanted && (wanted.length > MAX_MIX_NAME || taken.has(wanted))) {
		throw new Error(taken.has(wanted) ? `cover: a scene is already named "${wanted}"; choose another name` : `cover: name has at most ${MAX_MIX_NAME} characters`);
	}
	const parts = ctx.coverOf?.(op);
	if (!parts) throw new Error("cover: the frame was not read; send the draft to an open editor");
	if (typeof parts === "string") throw new Error(`cover: ${parts}`);
	let name = wanted ?? "Cover";
	for (let number = 2; !wanted && taken.has(name); number++) name = `Cover ${number}`;
	const { canvas, picture, subject } = parts;
	const scene = coverScene({ name, canvas, picture, lines: op.lines ?? [] });
	const [behind] = scene.tracks.main.elements;
	const texts = scene.tracks.overlay.flatMap(({ elements }) => elements.map(({ id }) => id));
	const tracks = subject && withCoverSubject({ tracks: scene.tracks, pictureId: behind.id, canvas, ...subject, trackName: "Subject" });
	ctx.list = [...ctx.list, tracks ? { ...scene, tracks } : scene];
	Object.assign(result, { sceneId: scene.id, name, canvas, ...(parts.seconds !== undefined && { sourceTime: parts.seconds }) });
	// The ids of its clips, to change them in a draft with this sceneId.
	result.clips = { picture: behind.id, ...(tracks && { subject: tracks.overlay.at(-1)!.elements[0].id }), lines: texts };
	if (parts.noSubject) result.noSubject = parts.noSubject;
}
