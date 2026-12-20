export const MAX_FRAMES = 64;

/** What is wrong with the kind of picture a frames request asks for, or null. */
export function pictureKindError({ format, transparent, angles }: { format?: unknown; transparent?: unknown; angles?: unknown }): string | null {
	if (format !== undefined && format !== "jpeg" && format !== "png") return "format must be jpeg or png.";
	if (transparent !== undefined && typeof transparent !== "boolean") return "transparent must be true or false.";
	if (transparent && format !== "png") return "A picture without a background needs format png.";
	return transparent && angles ? "A picture of the angles has no transparency: leave out transparent or angles." : null;
}

export function parseFrameInput({ times, elements, noteId, sceneId, width, angles, format, transparent, allowMissing }: Record<string, unknown>) {
	if (times !== undefined && (!Array.isArray(times) || !times.length || times.length > MAX_FRAMES ||
		times.some((time) => typeof time !== "number" || !Number.isFinite(time) || time < 0))) {
		throw new Error("Pass up to 64 non-negative times in seconds to --times.");
	}
	if (elements !== undefined && (!Array.isArray(elements) || !elements.length || elements.length > MAX_FRAMES ||
		elements.some((id) => typeof id !== "string" || !id.trim()))) {
		throw new Error("Pass up to 64 element IDs or agent IDs to --element.");
	}
	if (noteId !== undefined && (typeof noteId !== "string" || !noteId.trim() || noteId.length > 128)) throw new Error("Pass a note ID to --note.");
	if (sceneId !== undefined && (typeof sceneId !== "string" || !sceneId.trim() || sceneId.length > 128)) throw new Error("Pass a scene ID to --scene-id (list them with mixes).");
	if ([times, elements, noteId].filter((value) => value !== undefined).length !== 1) throw new Error("Use one of --times, --element, or --note.");
	if (width !== undefined && (typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > 4096)) {
		throw new Error("Set --width to a whole number between 1 and 4096.");
	}
	if (angles !== undefined && typeof angles !== "boolean") throw new Error("angles must be true or false.");
	if (angles && noteId !== undefined) throw new Error("Use --angles with --times or --element.");
	const kind = pictureKindError({ format, transparent, angles });
	if (kind) throw new Error(kind);
	return { ...(times !== undefined && { times }), ...(elements !== undefined && { elements }), ...(noteId !== undefined && { noteId }), ...(sceneId !== undefined && { sceneId }), ...(width !== undefined && { width }), ...(angles === true && { angles }), ...(format === "png" && { format }), ...(transparent === true && { transparent }), allowMissing: allowMissing === true };
}
