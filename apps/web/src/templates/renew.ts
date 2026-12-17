// A clip made from a design, made again from the design as it is now: as it has it, or with what was filled in (pure).
import type { Locale } from "@/i18n/locale";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { animationsOfCopy } from "@/timeline/property-follow";
import { linksBetweenCopies } from "@/timeline/transition-link";
import { mediaTimeToSeconds } from "@/wasm";
import { buildTemplate } from "./build";
import { buildOwnTemplate, type OwnTemplate } from "./build-own";
import type { TemplateDefinition } from "./definition";
import { byPerson, fillTemplate, fitPicture, isByPerson, pictureFit, readTemplateFields, sameValue } from "./fields";
import { stretchTemplate } from "./stretch";
import { clipList, mapClips } from "./tracks";

/**
 * A newer version of a design with what the clip had filled in, by field id. What was still the old design's own is
 * the new one's to say; of a clip from before that was noted, all of it counts as filled in.
 */
export function keepFilledIn(before: TScene, fresh: TScene): TScene {
	const made = before.template?.from?.made;
	const kinds = new Map(readTemplateFields(fresh).map(({ field, kind }) => [field.id, kind]));
	let next = fresh;
	for (const { field: { id }, kind, value, animated } of readTemplateFields(before)) {
		if (value === null || animated || kinds.get(id) !== kind) continue;
		const fit = kind === "picture" ? pictureFit([before], id) : undefined;
		if (fit) next = fitPicture(next, id, fit);
		if (made && Object.hasOwn(made.values, id) && sameValue(made.values[id], value)) continue;
		try {
			const filled = fillTemplate(next, { [id]: value });
			next = isByPerson(before, id) ? byPerson(next, filled) : filled;
		} catch {
			// The new version does not take it: it has another list to choose from, or animates it.
		}
	}
	const [was, own] = [before.template, fresh.template];
	if (!was || !own) return next;
	const edges = { in: was.in === made?.in ? own.in : was.in, out: was.out === made?.out ? own.out : was.out };
	return edges.in === own.in && edges.out === own.out ? next : stretchTemplate(next, calculateTotalDuration({ tracks: next.tracks }), edges);
}

/**
 * The fresh content with the ids of the old one, for the clips both have: those an agent knows by the same name, and
 * those a field sets in both. What is known of them by their id then holds still: what the person changed since an
 * agent last looked, and what is selected.
 */
function withKnownIds(before: TScene, fresh: TScene): TScene {
	const old = clipList(before.tracks);
	const ids = new Map<string, string>();
	const free = new Set(old.map(({ id }) => id));
	const same = (id: string, known: string | undefined) => {
		if (known !== undefined && !ids.has(id) && free.delete(known)) ids.set(id, known);
	};
	for (const { id, agentId } of clipList(fresh.tracks)) if (agentId) same(id, old.find((clip) => clip.agentId === agentId)?.id);
	const fields = fresh.template?.fields ?? [];
	for (const { id, set } of fields) {
		const was = before.template?.fields.find((field) => field.id === id)?.set ?? [];
		for (const { element, param } of set) same(element, was.find((target) => target.param === param && free.has(target.element))?.element);
	}
	const idOf = (id: string) => ids.get(id) ?? id;
	const linksOf = linksBetweenCopies(fresh.tracks);
	return {
		...fresh,
		tracks: mapClips(fresh.tracks, (element) => ({
			...element, id: idOf(element.id), ...linksOf({ element, copyOf: idOf }), ...(element.animations && { animations: animationsOfCopy(element.animations, idOf) }),
		})),
		...(fresh.template && { template: { ...fresh.template, fields: fields.map((field) => ({ ...field, set: field.set.map((target) => ({ ...target, element: idOf(target.element) })) })) } }),
	};
}

/**
 * This content made again from its design, `duration` and frame as they are: as the design has it, or with what was
 * filled in (`keep`). `agentId` is that of its clip: the clips inside are named after it again.
 */
export function renewedTemplate({ scene, design, locale, agentId, keep }: { scene: TScene; design: TemplateDefinition | OwnTemplate; locale: Locale; agentId?: string; keep: boolean }): TScene {
	const { space: _, ...before } = scene;
	if (!before.template) return scene;
	const given = { frame: before.template.frame, duration: mediaTimeToSeconds({ time: calculateTotalDuration({ tracks: before.tracks }) }), agentId };
	const { scene: fresh } = "file" in design ? buildOwnTemplate({ ...design, ...given }) : buildTemplate({ definition: design, locale, ...given });
	const { tracks, template, space } = withKnownIds(before, keep ? keepFilledIn(before, fresh) : fresh);
	return { ...before, ...(space && { space }), tracks, template, updatedAt: new Date() };
}
