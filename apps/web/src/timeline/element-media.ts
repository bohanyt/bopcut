// Which of the project's files an element uses: the one it shows or plays, the LUTs its effects (or the
// adjustment layer itself) look colors up in, and the picture a graphic clip's settings name (the 360° photo of a
// 3D scene's light). Whoever asks whether a file is still used reads it here.

type Settings = { mediaId?: unknown } | undefined;
type StoredClip = { type?: unknown; mediaId?: unknown; params?: Settings; effects?: readonly { params?: Settings }[] };

const idOf = (holder: Settings): string | null => (typeof holder?.mediaId === "string" && holder.mediaId ? holder.mediaId : null);

/** A picture clip that has no picture yet (a template's field that is left empty): it draws nothing, and no file of it is missing. */
export const isEmptyPicture = (element: unknown): boolean => {
	const { type, mediaId } = element as { type?: unknown; mediaId?: unknown };
	return type === "image" && mediaId === "";
};

/** The LUTs an element's effects use, or the adjustment layer itself. */
export function elementLutIds(element: unknown): string[] {
	const { type, params, effects } = element as StoredClip;
	// A graphic's own settings name a picture, not a LUT.
	const ids = [type === "graphic" ? null : idOf(params), ...(Array.isArray(effects) ? effects.map((effect: { params?: Settings } | null) => idOf(effect?.params)) : [])];
	return ids.filter((id) => id !== null);
}

/** The picture a graphic clip's settings name: the photo a light of a 3D scene shines with, the mask of a wet ground. */
export function elementPictureId(element: unknown): string | null {
	const { type, params } = element as StoredClip;
	return type === "graphic" ? idOf(params) : null;
}

/** The LUTs that color the element's picture: those of its effects that are on, or its own as an adjustment layer. */
export function drawnLutIds(element: unknown): string[] {
	const { effects, ...rest } = element as { effects?: readonly { enabled?: boolean }[] };
	return elementLutIds({ ...rest, ...(Array.isArray(effects) && { effects: effects.filter((effect) => effect?.enabled !== false) }) });
}

/** Every file an element uses, its own first. */
export function elementMediaIds(element: unknown): string[] {
	const files = [idOf(element as StoredClip), elementPictureId(element)].filter((id) => id !== null);
	return [...files, ...elementLutIds(element)];
}

/** The element with each file in `ids` replaced by the one it maps to; the same element when it uses none of them. */
export function withElementMedia<T extends object>(element: T, ids: ReadonlyMap<string, string>): T {
	if (!elementMediaIds(element).some((id) => ids.has(id))) return element;
	const mapped = <S extends object>(holder: S): S => {
		const id = idOf(holder as Settings);
		const next = id ? ids.get(id) : undefined;
		return next ? { ...holder, mediaId: next } : holder;
	};
	const { params, effects } = element as StoredClip;
	return {
		...mapped(element),
		...(params && { params: mapped(params) }),
		...(effects && { effects: effects.map((effect) => (effect.params ? { ...effect, params: mapped(effect.params) } : effect)) }),
	};
}
