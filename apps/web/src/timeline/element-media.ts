// Which of the project's files an element uses: the one it shows or plays, and the LUTs its effects (or the
// adjustment layer itself) look colors up in. Whoever asks whether a file is still used reads it here.

type Settings = { mediaId?: unknown } | undefined;
type StoredClip = { mediaId?: unknown; params?: Settings; effects?: readonly { params?: Settings }[] };

const idOf = (holder: Settings): string | null => (typeof holder?.mediaId === "string" && holder.mediaId ? holder.mediaId : null);

/** A picture clip that has no picture yet (a template's field that is left empty): it draws nothing, and no file of it is missing. */
export const isEmptyPicture = (element: unknown): boolean => {
	const { type, mediaId } = element as { type?: unknown; mediaId?: unknown };
	return type === "image" && mediaId === "";
};

/** The LUTs an element's effects use, or the adjustment layer itself. */
export function elementLutIds(element: unknown): string[] {
	const { params, effects } = element as StoredClip;
	const ids = [idOf(params), ...(Array.isArray(effects) ? effects.map((effect: { params?: Settings } | null) => idOf(effect?.params)) : [])];
	return ids.filter((id) => id !== null);
}

/** The LUTs that color the element's picture: those of its effects that are on, or its own as an adjustment layer. */
export function drawnLutIds(element: unknown): string[] {
	const { effects, ...rest } = element as { effects?: readonly { enabled?: boolean }[] };
	return elementLutIds({ ...rest, ...(Array.isArray(effects) && { effects: effects.filter((effect) => effect?.enabled !== false) }) });
}

/** Every file an element uses, its own first. */
export function elementMediaIds(element: unknown): string[] {
	const own = idOf(element as StoredClip);
	const luts = elementLutIds(element);
	return own ? [own, ...luts] : luts;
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
