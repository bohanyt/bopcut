"use client";

import { getRule } from "@/animation/rule-edits";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { NumberParamDefinition } from "@/params";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { PropertyParamField } from "../components/property-param-field";
import { standingIn } from "./follow-actions";
import { FollowSource, Toggle } from "./follow-controls";
import { amountField, firstAmount, followedBy, isFromNow, keepFromNow, startsFromNow, wouldCircle } from "./follow-settings";
import { amountForAll, followedByAll, otherForFollowers, otherOfFollowers, sharedNumber, type Steps, stepsOf, type Way, withSteps } from "./follow-several";
import { DELAY, DELAY_EACH, DELAY_FIRST, keysOf } from "./rule-settings";
import type { Clip, Follower, SharedProperty } from "./several";

const ORDERS: Record<Way, readonly [there: "follow.across" | "follow.down" | "follow.time", back: "follow.acrossBack" | "follow.downBack" | "follow.timeBack"]> = {
	across: ["follow.across", "follow.acrossBack"],
	down: ["follow.down", "follow.downBack"],
	time: ["follow.time", "follow.timeBack"],
};

/** What the selected clips follow together, and how much later each of them is. */
export function FollowTogether({ clips, followers, property, replaced, onAnotherClip }: {
	clips: readonly Clip[]; followers: readonly Follower[]; property: SharedProperty; replaced: number; onAnotherClip: () => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const tracks = useEditor((e) => e.scenes.getActiveScene().tracks);
	const frameHeight = useEditor((e) => e.project.getCanvasSizeOrNull()?.height ?? 1080);
	// Their places change as they move: only the way they go shows here.
	useEditor((e) => { const { way, order } = stepsOf(followers, e.playback.getCurrentTime()); return `${way} ${order}`; });
	const time = editor.playback.getCurrentTime();
	const [of, ...others] = followers;
	const followed = followedBy({ tracks, of, time, standing: standingIn(editor) });
	if (!followed) return null;
	const list = followed.list.filter((each) => each === followed.property || !others.some((other) => wouldCircle(tracks, other, followed.element, each)));

	const now = () => ({ tracks: editor.scenes.getActiveScene().tracks, followers, time: editor.playback.getCurrentTime() });
	const steps = stepsOf(followers, time);
	/** Whether each started from how it was, as far as it follows now: that goes on with the numbers it gets. */
	const keep = (updates: readonly ElementUpdate[], fromNow = (follower: Follower) => isFromNow(follower)) => {
		for (const follower of followers) {
			const patch = updates.find(({ elementId }) => elementId === follower.element.id)?.patch;
			if (patch) keepFromNow({ ...follower, element: { ...follower.element, ...patch } as Follower["element"] }, fromNow(follower));
		}
	};
	const save = (updates: ElementUpdate[], fromNow?: (follower: Follower) => boolean) => {
		if (updates.length === 0) return;
		keep(updates, fromNow);
		editor.timeline.updateElements({ updates });
	};
	/** As a number is dragged or typed, all from how they were then (`followers`): one that is back there shows that, not the last number it had. */
	const change = (updates: ElementUpdate[]) => {
		keep(updates);
		if (updates.length === 0) return editor.timeline.discardPreview();
		editor.timeline.previewElements({ updates: followers.map(({ trackId, element: { id, animations } }) => ({
			trackId, elementId: id, updates: updates.find(({ elementId }) => elementId === id)?.patch ?? { animations },
		})) });
	};
	const changeSteps = (fields: Partial<Steps>) => change(withSteps(now(), steps.ids, { first: steps.first, each: steps.each, ...fields }));
	const commit = () => editor.timeline.commitPreview();
	const mixed = <span className="text-muted-foreground text-xs">{t("properties.animationMixed")}</span>;
	const field = (param: NumberParamDefinition, value: number, suffix: string | undefined, differs: boolean, onPreview: (next: number) => void) => (
		<PropertyParamField key={param.key} param={param} value={value} suffix={suffix} afterLabel={differs ? mixed : undefined} onPreview={(next) => onPreview(Number(next))} onCommit={commit} />
	);
	const amount = amountField({ followed, of, own: property });
	const much = sharedNumber(followers, "amount");
	const other = otherOfFollowers({ tracks, followers });
	const seconds = t("rules.secondsUnit");
	const orders = ORDERS[steps.way];
	const otherName = other && t("rules.sameFor", { property: t(other.labelKey) });
	const isStill = keysOf(of.element.animations, of.paths[0]).length < 2 && !getRule({ animations: of.element.animations, propertyPath: of.paths[0] });

	return (
		<>
			<FollowSource followed={{ ...followed, list }} onAnotherClip={onAnotherClip} onAnotherProperty={(next) => {
				const first = firstAmount({ of, own: property, followed: followed.element, property: next, frameHeight });
				save(followedByAll({ ...now(), clips, property, followed: followed.element, there: next, amount: first, steps, ids: steps.ids }), (follower) => startsFromNow(follower, followed.element, next));
			}} />
			{replaced > 0 && <p className="text-caution text-xs text-pretty">{t("follow.replacedMany", { count: replaced })}</p>}
			{isStill && <p className="text-muted-foreground text-xs text-pretty">{t("follow.still")}</p>}
			{field(amount.param, much.value, amount.suffix, much.differs, (next) => change(amountForAll(now(), next)))}
			{amount.says && !much.differs && <p className="text-muted-foreground -mt-2 text-xs">{t("follow.amountUnits", amount.says)}</p>}
			{field(followers.length > 1 ? DELAY_FIRST : DELAY, steps.first, seconds, false, (first) => changeSteps({ first }))}
			{followers.length > 1 && field(DELAY_EACH, steps.each, seconds, steps.differs, (each) => changeSteps({ each }))}
			{followers.length > 1 && steps.each > 0 && (
				<ToggleGroup
					type="single"
					size="sm"
					value={steps.order ?? ""}
					aria-label={t("follow.order")}
					onValueChange={(next) => {
						if (!next) return;
						const ids = steps.order ? steps.ids.toReversed() : next === "there" ? steps.there : steps.there.toReversed();
						save(withSteps(now(), ids, steps));
					}}
					className="flex-wrap justify-start"
				>
					<ToggleGroupItem value="there" className="border px-2 text-xs">{t(orders[0])}</ToggleGroupItem>
					<ToggleGroupItem value="back" className="border px-2 text-xs">{t(orders[1])}</ToggleGroupItem>
				</ToggleGroup>
			)}
			{other && otherName && <Toggle label={otherName} checked={other.together} onChange={(isOn) => save(otherForFollowers(now(), isOn))} />}
		</>
	);
}
