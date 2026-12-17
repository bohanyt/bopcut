"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowDown01Icon, Target02Icon } from "@hugeicons/core-free-icons";
import { pointAt, stopClipPick, useClipPick } from "@/attach/pick";
import { clipLabel, followedClip, pieceAt } from "@/attach/targets";
import { Button, TOUCH_HIT_AREA } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { NumberParamDefinition } from "@/params";
import type { TimelineElement } from "@/timeline";
import { selectClips, toastFollows } from "@/timeline/follow-toast";
import { clipsFollowing } from "@/timeline/property-follow";
import { cn } from "@/utils/ui";
import { KeyframeToggle } from "../components/keyframe-toggle";
import { PropertyParamField } from "../components/property-param-field";
import { type FollowerOf, standingIn } from "./follow-actions";
import {
	amountField, clipsToFollow, firstAmount, type Followable, followableKey, followableName, type FollowedClip, followedBy, followIn, followLinks, isFromNow, keepFromNow, otherFollower, otherMayFollow, patchOf,
	startsFromNow, withFollowed, withFollowNumbers, withFromNow, withOtherFollowing,
} from "./follow-settings";
import { asKeyframes, DELAY, isPlace, isSize, isTurn, keysOf, type RuledProperty } from "./rule-settings";

/** While the clip to follow is picked: those that show now, for the keyboard and for sounds, which have no place to click in the picture. */
export function FollowTargets({ all, hint, onPick }: { all: readonly RuledProperty[]; hint: string; onPick: (id: string) => void }) {
	const { t } = useI18n();
	const clips = useEditor((e) => clipsToFollow({ tracks: e.scenes.getActiveScene().tracks, all, time: e.playback.getCurrentTime(), standing: standingIn(e) }));
	// With the panel gone (another clip selected, the phone's sheet closed) nothing says any more that a click is
	// waited for. Checked a moment later: in development an effect runs twice.
	const isHere = useRef(true);
	const list = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const { waiting } = useClipPick.getState();
		isHere.current = true;
		// On a phone only this says what to do now.
		list.current?.scrollIntoView?.({ block: "nearest" });
		return () => {
			isHere.current = false;
			queueMicrotask(() => { if (!isHere.current && useClipPick.getState().waiting === waiting) stopClipPick(); });
		};
	}, []);
	return (
		<div ref={list} className="flex flex-col gap-2" data-follow-targets>
			<p className="text-xs text-pretty">{hint}</p>
			{clips.length === 0 ? <p className="text-muted-foreground text-xs text-pretty">{t("follow.noneHere")}</p> : (
				<ul aria-label={t("follow.shownHere")} className="bg-background flex max-h-44 flex-col overflow-y-auto rounded-sm border p-1">
					{clips.map((clip) => (
						<li key={clip.id}>
							<Button
								variant="ghost"
								size="sm"
								className="w-full min-w-0 justify-start text-xs font-normal"
								data-follow-target={clip.id}
								onFocus={() => pointAt(clip.id)}
								onBlur={() => pointAt(null)}
								onPointerEnter={() => pointAt(clip.id)}
								onPointerLeave={() => pointAt(null)}
								onClick={() => onPick(clip.id)}
							>
								<span className="truncate">{clipLabel(clip)}</span>
							</Button>
						</li>
					))}
				</ul>
			)}
			<Button variant="outline" size="sm" className="self-start text-xs" onClick={stopClipPick}>{t("common.cancel")}</Button>
		</div>
	);
}

/** What the property follows, and its numbers. `curve`: the drawing of what it does. `replaced`: how many keyframes of its own it had. */
export function FollowSettings({ of, curve, replaced, onAnotherClip, onReplaced, onSaid }: {
	of: FollowerOf; curve: ReactNode; replaced: number; onAnotherClip: () => void; onReplaced: (count: number) => void; onSaid: (text: string) => void;
}) {
	const editor = useEditor();
	const tracks = useEditor((e) => e.scenes.getActiveScene().tracks);
	const follow = followIn(of);
	// Of one that was split, the piece at the playhead.
	useEditor((e) => follow && pieceAt(follow.to, e.scenes.getActiveScene().tracks, e.playback.getCurrentTime())?.id);
	const followed = followedBy({ tracks, of, time: editor.playback.getCurrentTime(), standing: standingIn(editor) });
	// Another clip or property starts over.
	return followed && <Settings key={`${followed.follow.to.join()} ${followed.follow.path}`} {...{ of, followed, curve, replaced, onAnotherClip, onReplaced, onSaid }} />;
}

function Settings({ of, followed, curve, replaced, onAnotherClip, onReplaced, onSaid }: {
	of: FollowerOf; followed: FollowedClip; curve: ReactNode; replaced: number; onAnotherClip: () => void; onReplaced: (count: number) => void; onSaid: (text: string) => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const { element, trackId, name } = of;
	const { follow } = followed;
	const frameHeight = useEditor((e) => e.project.getCanvasSizeOrNull()?.height ?? 1080);
	const fromNow = isFromNow(of);
	const [, redraw] = useState({});
	const before = useRef<ReturnType<typeof followLinks>>([]);
	/** The last step of a number that is being dragged. */
	const step = useRef<string>(undefined);
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const at = () => ({ tracks: tracks(), of, time: editor.playback.getCurrentTime() });
	/** `startsNow`: whether it starts from how it was, as far as it follows. */
	const save = (next: TimelineElement, startsNow = fromNow) => {
		const patch = patchOf(element, next);
		if (Object.keys(patch).length > 0) editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch }] });
		keepFromNow({ ...of, element: next }, startsNow);
	};
	const change = (fields: { amount?: number; delay?: number }) => {
		const next = withFollowNumbers({ ...at(), fields, fromNow });
		step.current = keepFromNow({ ...of, element: next }, fromNow, step.current);
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { animations: next.animations } }] });
	};
	const commit = () => {
		step.current = undefined;
		editor.timeline.commitPreview();
	};
	const field = (param: NumberParamDefinition, value: number, unit: string | undefined, setting: "amount" | "delay") => (
		<PropertyParamField param={param} value={value} suffix={unit} onPreview={(next) => change({ [setting]: Number(next) })} onCommit={commit} />
	);
	const amount = amountField({ followed, of, own: of });
	const holder = isPlace(follow.path) || isTurn(follow.path) || isSize(follow.path) ? followedClip(followed.element, tracks(), editor.playback.getCurrentTime()) : undefined;
	const other = otherFollower({ tracks: tracks(), of });
	const mayFollow = otherMayFollow({ tracks: tracks(), of });
	const otherName = other && t("rules.sameFor", { property: t(other.target.param.labelKey) });

	return (
		<>
			<FollowSource followed={followed} onAnotherClip={onAnotherClip} onAnotherProperty={(next) => {
				const amount = firstAmount({ of, own: of, followed: followed.element, property: next, frameHeight });
				save(withFollowed({ ...at(), followed: followed.element, property: next, delay: follow.delay, amount }), startsFromNow(of, followed.element, next));
			}} />
			{replaced > 0 && <p className="text-caution text-xs text-pretty">{t("follow.replaced", { count: replaced })}</p>}
			{holder && <p className="text-muted-foreground text-xs text-pretty">{t("follow.ownOnly", { name: clipLabel(holder) })}</p>}
			{curve ?? <p className="text-muted-foreground text-xs text-pretty">{t("follow.still")}</p>}
			{field(amount.param, follow.amount, amount.suffix, "amount")}
			{amount.says && <p className="text-muted-foreground -mt-2 text-xs">{t("follow.amountUnits", amount.says)}</p>}
			{field(DELAY, follow.delay, t("rules.secondsUnit"), "delay")}
			<Toggle label={t("follow.keep")} checked={fromNow} onChange={(on) => {
				if (!on) before.current = followLinks(at());
				save(withFromNow({ ...at(), on, before: before.current }), on);
				// Where both are the same, only the switch changes.
				redraw({});
			}} />
			{other && mayFollow && otherName && (
				<Toggle label={otherName} checked={other.together} onChange={(on) => {
					if (on && !other.follow) onReplaced(keysOf(element.animations, other.path).length);
					save(withOtherFollowing({ ...at(), on, fromNow }));
				}} />
			)}
			<div className="flex flex-col gap-1">
				<Button variant="outline" size="sm" className="self-start text-xs" onClick={() => {
					const animations = asKeyframes(element, other?.together ? [...of.paths, other.path] : of.paths);
					save({ ...element, animations });
					onSaid(t("rules.nowKeyframes", { property: name, count: keysOf(animations, of.paths[0]).length }));
				}}>{t("rules.toKeyframes")}</Button>
				<p className="text-muted-foreground text-xs text-pretty">{t("follow.toKeyframesHint")}</p>
			</div>
		</>
	);
}

/** The clip that is followed and its property, with the ways to another one. */
export function FollowSource({ followed: { element, name, list, property }, onAnotherClip, onAnotherProperty }: { followed: FollowedClip; onAnotherClip: () => void; onAnotherProperty: (property: Followable) => void }) {
	const { t } = useI18n();
	const editor = useEditor();
	return (
		<div className="flex flex-col gap-1.5">
			<span className="text-muted-foreground text-xs">{t("follow.source")}</span>
			<div className="flex items-center gap-2">
				<span className="min-w-0 flex-1 text-sm break-words" data-follow-source={element.id}>{property ? `${name} · ${followableName(property, t)}` : name}</span>
				<SelectButton name={name} onSelect={() => selectClips(editor, [element.id])} />
			</div>
			<div className="flex flex-wrap gap-1.5">
				<Button variant="outline" size="sm" className="text-xs" onClick={onAnotherClip}>{t("follow.anotherClip")}</Button>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button variant="outline" size="sm" className="text-xs">
							{t("follow.anotherProperty")}
							<HugeiconsIcon icon={ArrowDown01Icon} className="size-3" />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" collisionPadding={8} className="max-h-(--radix-dropdown-menu-content-available-height) max-w-[calc(100vw-1rem)] overflow-y-auto" onCloseAutoFocus={() => undefined}>
						<DropdownMenuRadioGroup value={property && followableKey(property)} onValueChange={(key) => {
							const next = list.find((each) => followableKey(each) === key);
							if (next) onAnotherProperty(next);
						}}>
							{list.map((each) => <DropdownMenuRadioItem key={followableKey(each)} value={followableKey(each)}>{followableName(each, t)}</DropdownMenuRadioItem>)}
						</DropdownMenuRadioGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</div>
	);
}

export const Toggle = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) => (
	<div className="flex items-center justify-between gap-2 text-xs">
		<span aria-hidden="true">{label}</span>
		<Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
	</div>
);

function SelectButton({ name, onSelect }: { name: string; onSelect: () => void }) {
	const { t } = useI18n();
	const label = t("follow.select", { name });
	return (
		<Button variant="outline" size="icon" className={cn("size-8 shrink-0", TOUCH_HIT_AREA)} aria-label={label} title={label} data-select-followed onClick={onSelect}>
			<HugeiconsIcon icon={Target02Icon} className="size-4" />
		</Button>
	);
}

/** On a clip that others follow: how many, and a button that selects them. With `paths`, those that follow one of these properties. */
export function FollowersLine({ id, paths }: { id: string; paths?: RuledProperty["paths"] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const followers = useEditor((e) => clipsFollowing(e.scenes.getActiveScene().tracks, id, paths));
	if (followers.length === 0) return null;
	return (
		<div className="flex items-center justify-between gap-2 text-xs" data-followers={followers.length}>
			<span>{t("follow.followers", { count: followers.length })}</span>
			<Button variant="outline" size="sm" className="text-xs" onClick={() => selectClips(editor, followers)}>{t("follow.selectFollowers")}</Button>
		</div>
	);
}

/** The keyframe button of a property. One that follows another clip gets its keyframes from there: the button says so. */
export function PropertyKeyframeToggle({ of, ...toggle }: { of: RuledProperty | undefined } & Parameters<typeof KeyframeToggle>[0]) {
	return of && followIn(of) ? <HeldKeyframeToggle of={of} isActive={toggle.isActive} /> : <KeyframeToggle {...toggle} />;
}

function HeldKeyframeToggle({ of, isActive }: { of: RuledProperty; isActive: boolean }) {
	const { t } = useI18n();
	const editor = useEditor();
	const follow = followIn(of);
	const name = useEditor((e) => {
		const clip = follow && pieceAt(follow.to, e.scenes.getActiveScene().tracks, e.playback.getCurrentTime());
		return clip ? clipLabel(clip) : "";
	});
	return <KeyframeToggle isActive={isActive} isHeld title={t("follow.keysFrom", { name })} onToggle={() => { if (follow) toastFollows(editor, follow); }} />;
}
