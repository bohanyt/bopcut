// Before a draft with a `cover` op runs, the editor reads the frame at its moment and, when the server has the
// subject cutout, cuts the subject out of it: the op then makes the scene of them (draft-ops/cover), or fails
// alone and says why. The same cover as the preview's Make a cover (cover/make-cover).
import { coverSubject, type Size, type SubjectBox, type SubjectPlace, WIDE_COVER } from "@/cover/layout";
import type { CoverPicture } from "@/cover/scene";
import { type CoverSource, coverSource } from "@/cover/source";
import type { MediaAsset } from "@/media/types";
import type { TScene } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";

export type CoverOp = {
	op: "cover";
	/** Root timeline seconds of the frame, on the timeline as it is before the draft. */
	at: number;
	/** The cover's frame: the timeline's own (default), or 1920 x 1080. */
	frame?: "same" | "16:9";
	/** One or two lines of big text. */
	lines?: string[];
	/** The new scene's name (default "Cover", numbered when taken). */
	name?: string;
	/** false: the whole frame, without cutting the subject out. */
	subject?: boolean;
};
export type CoverParts = {
	canvas: Size;
	picture: CoverPicture;
	/** The moment of the video's file it shows; none for a picture clip. */
	seconds?: number;
	subject?: { cutout: CoverPicture; place: SubjectPlace };
	/** Why the cover has no cut-out subject. */
	noSubject?: string;
};

const MAX_LINE = 200;

/** What is wrong with a cover op, or null. */
export function coverOpError({ at, frame, lines, name, subject }: CoverOp): string | null {
	if (typeof at !== "number" || !Number.isFinite(at) || at < 0) return "cover needs at (root timeline seconds)";
	if (frame !== undefined && frame !== "same" && frame !== "16:9") return 'frame must be "same" or "16:9"';
	if (lines !== undefined && (!Array.isArray(lines) || lines.length > 2 || lines.some((line) => typeof line !== "string" || !line.trim() || line.length > MAX_LINE))) {
		return `lines is one or two texts of at most ${MAX_LINE} characters`;
	}
	if (name !== undefined && (typeof name !== "string" || !name.trim())) return "name must be a text";
	return subject !== undefined && typeof subject !== "boolean" ? "subject must be true or false" : null;
}

/** What the cover of `op` is made of, or why it cannot be made. */
export async function coverForDraft({ op, scenes, rootSceneId, canvas, assets, saveFrame, cutOut, readBox }: {
	op: CoverOp; scenes: readonly TScene[]; rootSceneId: string; canvas: Size; assets: readonly MediaAsset[];
	/** Saves the frame a video shows as a picture in Media. */
	saveFrame: (source: CoverSource & { seconds: number }) => Promise<CoverPicture>;
	/** Cuts the subject out of a picture in Media, into Media; null when the server has no command for it. */
	cutOut: ((picture: CoverPicture) => Promise<CoverPicture>) | null;
	readBox: (cutout: CoverPicture) => Promise<{ size: Size; box: SubjectBox | null }>;
}): Promise<CoverParts | string> {
	const wrong = coverOpError(op);
	if (wrong) return wrong;
	const tracks = scenes.find(({ id }) => id === rootSceneId)?.tracks;
	const source = tracks && coverSource({ scenes, tracks, at: mediaTimeFromSeconds({ seconds: op.at }), assets });
	if (!source) return `no video or picture shows at ${op.at} s (the timeline before this draft)`;
	const { name, asset, seconds } = source;
	let picture: CoverPicture;
	try {
		picture = seconds === undefined ? { mediaId: asset.id, name, width: asset.width, height: asset.height } : await saveFrame({ ...source, seconds });
	} catch (error) {
		return `the frame could not be read: ${error instanceof Error ? error.message : String(error)}`;
	}
	const parts: CoverParts = { canvas: op.frame === "16:9" ? WIDE_COVER : canvas, picture, ...(seconds !== undefined && { seconds }) };
	if (op.subject === false) return parts;
	if (!cutOut) return { ...parts, noSubject: "the server has no subject cutout command (BOPENCUT_CUTOUT)" };
	try {
		const cutout = await cutOut(picture);
		const { size, box } = await readBox(cutout);
		const place = coverSubject({ canvas: parts.canvas, cut: size, box });
		return place ? { ...parts, subject: { cutout: { ...cutout, ...size }, place } } : { ...parts, noSubject: "no clear subject was found in this frame; try another moment" };
	} catch (error) {
		return { ...parts, noSubject: `the subject was not cut out: ${error instanceof Error ? error.message : String(error)}` };
	}
}
