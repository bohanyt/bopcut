// Room for other words. The texts of a design are as wide as they were typed, so a longer one filled in later would
// run out of the frame. When it is saved, each text that can be changed gets the width there is for it (pure).
import { resolveAnimationPathValueAtTime } from "@/animation";
import type { ParamValues } from "@/params";
import type { TextElement, TScene } from "@/timeline";
import type { Frame } from "./definition";
import { TEMPLATE_LIMITS } from "./file";
import { boxPadding, textRoom } from "./fit-frame";
import { type ClipParams, clipList } from "./tracks";
import type { TemplateField } from "./types";

const linesOf = ({ params }: TextElement) => String(params.content ?? "").split("\n");

/**
 * The room of every text the fields set, and the fields with about how many letters fit at full size (`fits`, all lines together).
 * `widthOf` is how wide the letters of a text are as it was typed; null when that cannot be told, and then
 * the text stays as it is. Nothing gets smaller or wraps as it is now: the width is never less than what it takes.
 */
export function findTextRoom<F extends TemplateField>({ content, fields, frame, widthOf }: { content: Pick<TScene, "tracks" | "space">; fields: readonly F[]; frame: Frame; widthOf: (element: TextElement) => number | null }): { room: ClipParams; fields: F[] } {
	const clips = clipList(content.tracks);
	const texts = new Map(clips.flatMap((element) => (element.type === "text" && !element.caption ? [[element.id, element] as const] : [])));
	const room: Record<string, ParamValues> = {};
	const fitting = new Map<string, number>();
	const measure = (element: TextElement): void => {
		const { params, animations, duration, attachedTo } = element;
		const at = (key: string) => Number(resolveAnimationPathValueAtTime({ animations, propertyPath: key, localTime: duration / 2, fallbackValue: Number(params[key] ?? (key.includes("scale") ? 1 : 0)) }));
		const own = Number(params["fit.width"] ?? 0);
		// Its box's padding counts in what it may take, also while the box is clear and draws nothing.
		const letters = widthOf({ ...element, params: { ...params, "fit.width": 0, "background.enabled": false } }), padding = 2 * boxPadding(params);
		if (letters === null) return;
		// Beside what does the frame end? Not known for one that is turned, that another clip carries, or that is in a 3D scene.
		const loose = content.space === "3d" || !!attachedTo || Math.abs(at("transform.rotate")) > 1;
		if (!(own > 0) && loose) return;
		const here = { ...params, "transform.positionX": at("transform.positionX"), "transform.scaleX": at("transform.scaleX") };
		const width = own > 0 ? own : Math.ceil(Math.max(letters + padding + 1, textRoom(here, frame.width)));
		const typed = linesOf(element);
		// Alone it can take another line. Beside other texts it would cover them: there it gets smaller.
		const set = Number(params["fit.lines"] ?? 0);
		const lines = set > 0 ? Math.max(set, typed.length) : Math.min(8, typed.length + (texts.size === 1 ? 1 : 0));
		if (!(own > 0)) room[element.id] = { "fit.width": width, "fit.lines": lines };
		const longest = Math.max(...typed.map((line) => [...line].length));
		// In any number of lines any text fits.
		if (longest === 0 || letters <= 0 || (own > 0 && !(set > 0))) return;
		fitting.set(element.id, Math.floor(((width - padding) * longest) / letters) * lines);
	};
	for (const id of new Set(fields.flatMap(({ set }) => set.flatMap(({ element, param }) => (param === "content" ? [element] : []))))) {
		const element = texts.get(id);
		if (element) measure(element);
	}
	return {
		room,
		fields: fields.map((field) => {
			// Measured again each time: its letters may be larger than when the number was written.
			const fits = Math.min(...field.set.flatMap(({ element, param }) => (param === "content" && fitting.has(element) ? [fitting.get(element)!] : [])));
			return Number.isFinite(fits) ? { ...field, fits: Math.min(TEMPLATE_LIMITS.letters, Math.max(1, fits)) } : field;
		}),
	};
}
