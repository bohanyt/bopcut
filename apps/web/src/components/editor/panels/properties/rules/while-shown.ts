// *While it shows*: three ready-made movements of a whole clip, between its in and its out animation. They are
// ordinary sways, so the panel of each property, its keyframes and an agent's `rules` show and change them too.
import { getFollow, setRule } from "@/animation/rule-edits";
import type { AnimationPath, ElementAnimations, PropertyRule, SwayRule } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { keysOf, ownRule, SECONDS, startAmount } from "./rule-settings";

export const SHOWN_MOVEMENTS = ["float", "rock", "pulse"] as const;
export type ShownMovement = (typeof SHOWN_MOVEMENTS)[number];
export const isShownMovement = (value: string): value is ShownMovement => SHOWN_MOVEMENTS.some((known) => known === value);

/** What each one moves. The sides of a size go as one, each by its own share, so the picture keeps its shape. */
export const SHOWN_PATHS: Record<ShownMovement, readonly [AnimationPath, ...AnimationPath[]]> = {
	float: ["transform.positionY"],
	rock: ["transform.rotate"],
	pulse: ["transform.scaleX", "transform.scaleY"],
};
/** Degrees a clip rocks to each side, and seconds of one pulse. */
const ROCK = 3;
const PULSE_SECONDS = 2;

const isSway = (rule: PropertyRule | undefined): rule is SwayRule => rule?.kind === "sway";

/** The movements this clip can have: those whose properties it has. */
export const offeredMovements = (element: TimelineElement): ShownMovement[] =>
	SHOWN_MOVEMENTS.filter((movement) => SHOWN_PATHS[movement].every((path) => resolveAnimationTarget({ element, path })?.param.type === "number"));

/** What the clip does while it shows; "custom" when its place, turn and size move in another way than one of these. */
export function shownMovement(element: TimelineElement): ShownMovement | "none" | "custom" {
	const moving = SHOWN_MOVEMENTS.filter((movement) => SHOWN_PATHS[movement].some((path) => ownRule(element, path)));
	if (moving.length === 0) return "none";
	const rules = SHOWN_PATHS[moving[0]].map((path) => ownRule(element, path));
	const asOne = rules.filter(isSway).filter(({ seconds, shift }, _, [first]) => seconds === first.seconds && shift === first.shift);
	return moving.length === 1 && asOne.length === rules.length ? moving[0] : "custom";
}

/** The property a movement needs that does something else already, or follows another clip: it is not taken from the person. */
export const takenBy = (element: TimelineElement, movement: ShownMovement): AnimationPath | undefined =>
	SHOWN_PATHS[movement].find((propertyPath) => getFollow({ animations: element.animations, propertyPath }) || (ownRule(element, propertyPath) && !isSway(ownRule(element, propertyPath))));

function sizeOf(element: TimelineElement, path: AnimationPath): number {
	return keysOf(element.animations, path)[0]?.value ?? Number(resolveAnimationTarget({ element, path })?.getBaseValue() ?? 0);
}

/** How far a property goes for one that its movement's first property goes: the sides of a picture keep its shape. */
function shareOf(element: TimelineElement, movement: ShownMovement, path: AnimationPath): number {
	const [firstPath] = SHOWN_PATHS[movement];
	const first = Math.abs(sizeOf(element, firstPath));
	return path === firstPath || first === 0 ? 1 : Math.abs(sizeOf(element, path)) / first;
}

/** The sway a movement starts with, as its first property has it. */
export function firstSway(element: TimelineElement, movement: ShownMovement, frameHeight: number): SwayRule {
	const [path] = SHOWN_PATHS[movement];
	const param = resolveAnimationTarget({ element, path })?.param;
	const amount = movement === "rock" || param?.type !== "number" ? ROCK : startAmount({ path, param, value: sizeOf(element, path), frameHeight });
	return { kind: "sway", amount, seconds: movement === "pulse" ? PULSE_SECONDS : SECONDS.default };
}

/**
 * The animations with this movement instead of the one before. Only a sway gives way: a wiggle, a loop or a
 * spring of another property stays, and one on a property the movement needs refuses it (nothing changes).
 * `none` takes all off. The keyframes stay.
 */
export function withMovement({ element, movement, frameHeight }: { element: TimelineElement; movement: ShownMovement | "none"; frameHeight: number }): ElementAnimations | undefined {
	if (movement !== "none" && (shownMovement(element) === movement || takenBy(element, movement) || !offeredMovements(element).includes(movement))) return element.animations;
	let { animations } = element;
	for (const propertyPath of Object.values(SHOWN_PATHS).flat()) {
		const before = ownRule(element, propertyPath);
		if (before && (movement === "none" || isSway(before))) animations = setRule({ animations, propertyPath, rule: undefined });
	}
	if (movement === "none") return animations;
	const sway = firstSway(element, movement, frameHeight);
	for (const propertyPath of SHOWN_PATHS[movement]) animations = setRule({ animations, propertyPath, rule: { ...sway, amount: sway.amount * shareOf(element, movement, propertyPath) } });
	return animations;
}

/** The animations with another number of the movement; `amount` is that of its first property, and the other side of a size goes by its own share. */
export function withMovementSetting(element: TimelineElement, movement: ShownMovement, setting: Partial<Pick<SwayRule, "amount" | "seconds">>): ElementAnimations | undefined {
	return SHOWN_PATHS[movement].reduce((animations, propertyPath) => {
		const rule = ownRule(element, propertyPath);
		if (!isSway(rule)) return animations;
		return setRule({ animations, propertyPath, rule: { ...rule, ...setting, ...(setting.amount !== undefined && { amount: setting.amount * shareOf(element, movement, propertyPath) }) } });
	}, element.animations);
}
