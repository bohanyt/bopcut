"use client";

import { SectionField } from "@/components/section";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { NumberParamDefinition } from "@/params";
import type { SwayRule } from "@/animation/types";
import { getRule } from "@/animation/rule-edits";
import type { TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { PropertyParamField } from "../components/property-param-field";
import { scaleInPercent } from "../components/scale-fields";
import { amountParam, amountSuffix, SECONDS } from "./rule-settings";
import { firstSway, isShownMovement, offeredMovements, SHOWN_MOVEMENTS, SHOWN_PATHS, shownMovement, type ShownMovement, takenBy, withMovement, withMovementSetting } from "./while-shown";

type Clip = { trackId: string; element: TimelineElement };

/**
 * The list of movements for these clips. One that a clip cannot take, as its property moves by itself already,
 * is off and says which property; with several clips it goes on those that can.
 */
export function WhileShownSelect({ clips }: { clips: readonly Clip[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const frameHeight = useEditor((e) => e.project.getCanvasSizeOrNull()?.height ?? 1080);
	const offered = SHOWN_MOVEMENTS.filter((movement) => clips.some(({ element }) => offeredMovements(element).includes(movement)));
	if (offered.length === 0) return null;
	const states = new Set(clips.map(({ element }) => shownMovement(element)));
	const [state] = states.size === 1 ? states : ["mixed"];
	const isListed = state === "none" || isShownMovement(state);
	const nameOf = (element: TimelineElement, path: string) => {
		const label = resolveAnimationTarget({ element, path })?.param.labelKey;
		return label ? t(label) : path;
	};
	const choose = (movement: string) => {
		if (movement !== "none" && !isShownMovement(movement)) return;
		const updates = clips.flatMap(({ trackId, element }) => {
			const animations = withMovement({ element, movement, frameHeight });
			return animations === element.animations ? [] : [{ trackId, elementId: element.id, patch: { animations } }];
		});
		// One edit, so one undo.
		if (updates.length > 0) editor.timeline.updateElements({ updates });
	};
	return (
		<SectionField label={t("animation.during")}>
			<Select value={isListed ? state : ""} onValueChange={choose}>
				<SelectTrigger className="w-full" aria-label={t("animation.during")}>
					<SelectValue placeholder={t(state === "mixed" ? "properties.animationMixed" : "animation.custom")} />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value="none">{t("params.none")}</SelectItem>
					{offered.map((movement) => {
						const taken = clips.map(({ element }) => ({ element, path: takenBy(element, movement) }));
						const [first] = taken;
						const isOff = taken.every(({ path }) => path !== undefined);
						return (
							<SelectItem key={movement} value={movement} disabled={isOff}>
								{t(`animation.${movement}`)}
								{isOff && first?.path && <span className="text-muted-foreground block text-xs text-pretty">{t("animation.duringTaken", { property: nameOf(first.element, first.path) })}</span>}
							</SelectItem>
						);
					})}
				</SelectContent>
			</Select>
		</SectionField>
	);
}

/** *While it shows* of one clip: the list, and how far and how fast the chosen movement goes. */
export function WhileShownField({ trackId, element }: Clip) {
	const movement = shownMovement(element);
	return (
		<>
			<WhileShownSelect clips={[{ trackId, element }]} />
			{isShownMovement(movement) && <MovementSettings key={movement} trackId={trackId} element={element} movement={movement} />}
		</>
	);
}

function MovementSettings({ trackId, element, movement }: Clip & { movement: ShownMovement }) {
	const { t } = useI18n();
	const editor = useEditor();
	const frameHeight = useEditor((e) => e.project.getCanvasSizeOrNull()?.height ?? 1080);
	const [path] = SHOWN_PATHS[movement];
	const target = resolveAnimationTarget({ element, path });
	const rule = getRule({ animations: element.animations, propertyPath: path }) as SwayRule | undefined;
	if (!rule || target?.param.type !== "number") return null;
	const { param } = target;
	const field = (definition: NumberParamDefinition, value: number, suffix: string | undefined, setting: "amount" | "seconds") => (
		<PropertyParamField
			param={definition}
			value={value}
			suffix={suffix}
			onPreview={(next) => editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { animations: withMovementSetting(element, movement, { [setting]: Number(next) }) } }] })}
			onCommit={() => editor.timeline.commitPreview()}
		/>
	);
	const start = firstSway(element, movement, frameHeight);
	return (
		<>
			{field(amountParam({ shown: movement === "pulse" ? scaleInPercent(param) : param, start: start.amount }), rule.amount, movement === "pulse" ? "%" : amountSuffix(path, undefined), "amount")}
			{field({ ...SECONDS, default: start.seconds }, rule.seconds, t("rules.secondsUnit"), "seconds")}
		</>
	);
}
