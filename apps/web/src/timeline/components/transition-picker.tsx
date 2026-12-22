"use client";

// The transition into a clip, picked at its cut on the timeline: a click on a transition's block, or on the
// ⇄ button at a cut without one, opens this beside it. The same choices as the clip's "Transition in" menu,
// as tiles that play the handover (simple kinds, then stylised ones), and below them, kept in view, the
// length, the easing, a stylised kind's settings and a way to give every cut on the track the same.
import { type ComponentProps, memo, type ReactElement, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Exchange01Icon } from "@hugeicons/core-free-icons";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ColorPicker } from "@/components/ui/color-picker";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { toastLockedClips } from "@/timeline/locked-toast";
import type { EditorCore } from "@/core";
import type { TransitionType } from "@/agent/clip-transition";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { isTransitionPart, MAX_TRANSITION_SECONDS, type TransitionCurve, type TransitionExtras } from "@/timeline/transition-link";
import { isContinuationType, isMixType, MIX_SETTINGS, mixShaderParams, type MixSetting, type MixType, readMixSettings } from "@/timeline/transition-types";
import { rendererDevice } from "@/services/renderer/renderer-device";
import type { StaticMessageKey } from "@/i18n/translate";
import { getTimelinePixelsPerSecond } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { focusVisible, motionAllowed } from "@/utils/motion";
import { cn } from "@/utils/ui";
import { TIMELINE_LAYERS } from "./layers";
import {
	canHaveTransition,
	type ClipLane,
	SIMPLE_TRANSITION_GROUPS,
	STYLISED_TRANSITIONS,
	TRANSITION_EASINGS,
	TRANSITION_MENU_GROUPS,
	useTransitionChoices,
	useTransitionPickerRequest,
} from "./transition-menu";

const KINDS = TRANSITION_MENU_GROUPS.flat();
const SIMPLE_KINDS = SIMPLE_TRANSITION_GROUPS.flat();
/** The slider's longest (seconds) and its step, about a tenth of a second on whole frames. */
const SLIDER_MAX = 2;
const SLIDER_STEP = 0.1;

// The tiles' handover: clip A (on top, as the clip before is) hands over to clip B over 1.6 s: A for the
// first 30 %, the handover to 65 %, then B.
const frames = (from: string, to: string, [hold, done] = ["0%, 30%", "65%, 100%"]) => `${hold} { ${from} } ${done} { ${to} }`;
const CUT = "0%, 47.4% { opacity: 1; } 47.5%, 100% { opacity: 0; }";
const OVER_CUT = "0%, 30% { opacity: 0; } 47.5% { opacity: 1; } 65%, 100% { opacity: 0; }";
const WHIP: [string, string] = ["0%, 38%", "56%, 100%"];
const slide = (axis: "X" | "Y", away: string) => ({
	a: frames(`transform: translate${axis}(0);`, `transform: translate${axis}(${away});`),
	b: frames(`transform: translate${axis}(${away.startsWith("-") ? away.slice(1) : `-${away}`});`, `transform: translate${axis}(0);`),
});
/** Per kind, the keyframes of clip A, clip B and the cover over the cut (white or black), as `LEAVING` and `SLIDE_IN` move them. */
const HANDOVERS: Record<TransitionType | "none", { a?: string; b?: string; fx?: string }> = {
	none: { a: CUT },
	flash: { a: CUT, fx: OVER_CUT },
	dip: { a: CUT, fx: OVER_CUT },
	crossfade: { a: frames("opacity: 1;", "opacity: 0;") },
	blur: { a: frames("opacity: 1; filter: blur(0);", "opacity: 0; filter: blur(6px);") },
	"slide-left": slide("X", "-100%"),
	"slide-right": slide("X", "100%"),
	"slide-up": slide("Y", "-100%"),
	"slide-down": slide("Y", "100%"),
	whip: {
		a: frames("transform: translateX(0); filter: blur(0);", "transform: translateX(-100%); filter: blur(4px);", WHIP),
		b: frames("transform: translateX(100%); filter: blur(4px);", "transform: translateX(0); filter: blur(0);", WHIP),
	},
	"zoom-in": { a: frames("transform: scale(1); opacity: 1;", "transform: scale(1.6); opacity: 0;") },
	"zoom-out": { a: frames("transform: scale(1); opacity: 1;", "transform: scale(0.5); opacity: 0;") },
	spin: { a: frames("transform: rotate(0) scale(1); opacity: 1;", "transform: rotate(180deg) scale(0.4); opacity: 0;") },
	// The stylised kinds as CSS can draw them (the compositor draws the real ones).
	wipe: { a: frames("clip-path: inset(0 0 0 0);", "clip-path: inset(0 100% 0 0);") },
	circle: { b: frames("clip-path: circle(0% at 50% 50%);", "clip-path: circle(75% at 50% 50%);") },
	"cross-zoom": {
		a: frames("transform: scale(1); filter: blur(0); opacity: 1;", "transform: scale(1.5); filter: blur(4px); opacity: 0;"),
		b: frames("transform: scale(1.5); filter: blur(4px);", "transform: scale(1); filter: blur(0);"),
	},
	glitch: {
		a: "0%, 30% { opacity: 1; transform: translateX(0); } 38% { opacity: 1; transform: translateX(-8%); } 44% { opacity: 0.7; transform: translateX(6%); } 50% { opacity: 0.4; transform: translateX(-4%); } 57% { opacity: 0.15; transform: translateX(3%); } 65%, 100% { opacity: 0; transform: translateX(0); }",
	},
	"film-burn": { a: frames("opacity: 1; filter: brightness(1);", "opacity: 0; filter: brightness(2.5);") },
	warp: { a: frames("clip-path: inset(0 0 0 0);", "clip-path: inset(0 100% 0 0);") },
	pixelize: { a: frames("opacity: 1;", "opacity: 0;") },
	ripple: { a: frames("opacity: 1; transform: scale(1);", "opacity: 0; transform: scale(1.1);") },
	burn: { a: frames("opacity: 1; filter: contrast(1);", "opacity: 0; filter: contrast(3);") },
	cube: {
		a: frames("transform: perspective(20rem) translateX(0) rotateY(0);", "transform: perspective(20rem) translateX(100%) rotateY(90deg);"),
		b: frames("transform: perspective(20rem) translateX(-100%) rotateY(-90deg);", "transform: perspective(20rem) translateX(0) rotateY(0);"),
	},
};

/**
 * The tiles' rules, rendered with the picker (React keeps one copy). A tile rests on the middle of its
 * handover and plays while hovered or focused (not when off), unless motion is reduced. Playing runs the
 * same keyframes under a second name: back at rest, the resting name starts anew, on the middle frame,
 * wherever the play stopped.
 */
const TILE_CSS = [
	".tx-stage > * { position: absolute; inset: 0; animation-duration: 1.6s; animation-timing-function: ease-in-out; animation-iteration-count: infinite; animation-play-state: paused; animation-delay: -0.8s; }",
	".tx-a { background: linear-gradient(135deg, #0ea5e9, #6366f1); }",
	".tx-b { background: linear-gradient(135deg, #fbbf24, #f97316); }",
	".tx-fx { opacity: 0; }",
	'[data-tx="flash"] .tx-fx { background: #fff; }',
	'[data-tx="dip"] .tx-fx { background: #000; }',
	// The circle opens the clip after the cut over the clip before.
	'[data-tx="circle"] .tx-b { z-index: 1; }',
	...Object.entries(HANDOVERS).flatMap(([kind, layers]) => (["a", "b", "fx"] as const).flatMap((layer) => {
		const keyframes = layers[layer];
		if (!keyframes) return [];
		const name = `tx-${kind}-${layer}`;
		const timing = keyframes === CUT ? " animation-timing-function: linear;" : "";
		return [
			`@keyframes ${name} { ${keyframes} }`,
			`@keyframes ${name}-play { ${keyframes} }`,
			`[data-tx="${kind}"] .tx-${layer} { animation-name: ${name};${timing} }`,
			`@media (prefers-reduced-motion: no-preference) { .tx-tile:is(:hover, :focus-visible):not(:disabled) [data-tx="${kind}"] .tx-${layer} { animation-name: ${name}-play; animation-play-state: running; } }`,
		];
	})),
].join("\n");

/**
 * A stylised kind's tile drawn by its own shader (services/renderer/transition-tiles.ts): a still at the
 * middle of the handover and, while `playing`, the handover at most 30 times a second. Until it draws
 * (no GPU yet), the CSS stand-in under it shows.
 */
function ShaderStage({ kind, params, playing }: { kind: MixType; params: number[]; playing: boolean }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const [drawn, setDrawn] = useState(false);
	const ready = useSyncExternalStore(rendererDevice.subscribe, () => rendererDevice.status.state === "ready", () => false);
	const paramsKey = params.join(",");
	useEffect(() => {
		if (!ready) return;
		let stopped = false;
		let request = 0;
		const shown = paramsKey === "" ? [] : paramsKey.split(",").map(Number);
		import("@/services/renderer/transition-tiles").then(({ drawTransitionTile, tileProgress, TILE_REST_MS }) => {
			const draw = (elapsed: number) => !!canvas.current && drawTransitionTile({ target: canvas.current, kind, progress: tileProgress(elapsed), params: shown });
			if (stopped) return;
			if (!playing) {
				setDrawn(draw(TILE_REST_MS));
				return;
			}
			const start = performance.now() - TILE_REST_MS;
			let last = -Infinity;
			const tick = (now: number) => {
				if (stopped) return;
				if (now - last >= 1000 / 30 - 1) {
					last = now;
					const ok = draw(now - start);
					setDrawn(ok);
					if (!ok) return;
				}
				request = requestAnimationFrame(tick);
			};
			request = requestAnimationFrame(tick);
		}, () => setDrawn(false));
		return () => {
			stopped = true;
			cancelAnimationFrame(request);
		};
	}, [ready, kind, paramsKey, playing]);
	return <canvas ref={canvas} aria-hidden className={cn("z-[2] size-full", !drawn && "invisible")} data-transition-shader-tile={drawn ? "drawn" : "waiting"} />;
}

/**
 * A kind as a tile that shows its handover (TILE_CSS; a stylised kind's by its shader when the GPU is
 * ready, with `params`). It plays while a mouse is over it or it has keyboard focus; a finger gets the still.
 */
export function KindTile({ kind, label, pressed, disabled, off, params, drag, onClick }: {
	kind: TransitionType | "none";
	label: string;
	pressed: boolean;
	disabled?: boolean;
	/** Looks off but takes a click (which says why it cannot go here) and a drag (to a cut where it can). */
	off?: boolean;
	/** A stylised kind's shader params (its settings, or its defaults). */
	params?: number[];
	/** Dragged to a cut on the timeline (the Transitions tab). */
	drag?: { onDragStart: (event: React.DragEvent) => void; onDragEnd: () => void };
	onClick: () => void;
}) {
	const [hovered, setHovered] = useState(false);
	const [focused, setFocused] = useState(false);
	const playing = (hovered || focused) && !disabled && !off && motionAllowed();
	return (
		<button
			type="button"
			aria-pressed={pressed}
			disabled={disabled}
			aria-disabled={off || undefined}
			onClick={onClick}
			draggable={drag && !disabled ? true : undefined}
			onDragStart={drag?.onDragStart}
			onDragEnd={drag?.onDragEnd}
			onPointerEnter={(event) => setHovered(event.pointerType !== "touch")}
			onPointerLeave={() => setHovered(false)}
			onFocus={(event) => setFocused(focusVisible(event.currentTarget))}
			onBlur={() => setFocused(false)}
			data-transition-kind={kind}
			className={cn(
				"tx-tile focus-visible:ring-ring flex min-w-0 flex-col gap-1 rounded-md border p-1 text-xs outline-none focus-visible:ring-1 disabled:cursor-not-allowed disabled:opacity-40",
				pressed ? "border-primary bg-primary/15 text-foreground font-medium" : "hover:bg-accent text-muted-foreground hover:text-foreground",
				off && "opacity-40",
			)}
		>
			<span aria-hidden className="tx-stage relative block aspect-video w-full overflow-hidden rounded-sm" data-tx={kind}>
				<span className="tx-b" />
				<span className="tx-a" />
				<span className="tx-fx" />
				{isMixType(kind) && params && <ShaderStage kind={kind} params={params} playing={playing} />}
			</span>
			<span className="leading-tight text-balance break-words">{label}</span>
		</button>
	);
}

/**
 * The transition `type` (length in seconds, easing) into every clip at a cut on `trackId`, replacing one a
 * clip had: one Undo step. Clips the op refuses (no footage to continue, can't blur) keep what they had.
 */
export async function applyTransitionAtEveryCut({ editor, t, trackId, clipId, type, label, duration, easing, params, color }: TransitionExtras & {
	editor: EditorCore;
	t: ReturnType<typeof useI18n>["t"];
	trackId: string;
	/** The clip the picker is for: it stays selected. */
	clipId: string;
	type: TransitionType;
	label: string;
	duration: number;
	easing: TransitionCurve;
}): Promise<void> {
	const project = editor.project.getActiveOrNull();
	const open = editor.scenes.getActiveSceneOrNull();
	if (!project || !open) return;
	const { lockedTransitionParts, setClipTransition } = await import("@/agent/clip-transition");
	if (editor.scenes.getActiveSceneOrNull()?.id !== open.id) return;
	let scenes = editor.scenes.getScenes();
	const before = scenes.find(({ id }) => id === open.id)?.tracks;
	const track = before && [...before.overlay, before.main].find(({ id }) => id === trackId);
	if (!before || !track) return;
	const { fps } = project.settings;
	const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const canvas = editor.project.getCanvasSize();
	let after = before;
	let skipped = 0;
	let set = 0;
	// Cuts whose transition has a locked part: they keep it, and the person is told why.
	let locked = 0;
	// Every cut, those with a transition too (none is left out): each gets this one.
	for (const { after: clip } of cutsWithoutTransition({ track, withTransition: new Set(), frameTicks })) {
		const lockedParts = lockedTransitionParts({ tracks: after, elementId: clip.id });
		if (lockedParts > 0) {
			locked += lockedParts;
			continue;
		}
		const result = setClipTransition({ scenes, sceneId: open.id, elementId: clip.id, type, duration, easing, params, color, canvas, fps });
		if ("error" in result) {
			skipped += 1;
			continue;
		}
		after = result.tracks;
		scenes = scenes.map((scene) => (scene.id === open.id ? { ...scene, tracks: after } : scene));
		set += 1;
	}
	if (after !== before) {
		editor.command.execute({
			command: new TracksSnapshotCommand({ before, after, ripples: false, selectedElements: [{ trackId, elementId: clipId }] }),
		});
	}
	if (set === 0 && skipped === 0 && locked === 0) {
		toast.info(t("transitionMenu.noCut"));
		return;
	}
	if (locked > 0) toastLockedClips(locked);
	if (set === 0 && skipped === 0) return;
	const message = set === 0 ? t("transitionMenu.appliedNone", { kind: label }) : t("transitionMenu.appliedAll", { kind: label, count: set });
	if (skipped > 0) toast.warning(message, { description: t("transitionMenu.appliedAllSkipped", { count: skipped }) });
	else toast.success(message);
}

function Choice({ pressed, disabled, onClick, children, ...rest }: {
	pressed: boolean;
	disabled?: boolean;
	onClick: () => void;
	children: React.ReactNode;
} & Record<`data-${string}`, string>) {
	return (
		<button
			type="button"
			aria-pressed={pressed}
			disabled={disabled}
			onClick={onClick}
			className={cn(
				"focus-visible:ring-ring flex h-8 pointer-coarse:h-10 min-w-0 items-center justify-center rounded-sm border px-1.5 text-xs outline-none focus-visible:ring-1 disabled:cursor-not-allowed disabled:opacity-40",
				pressed ? "border-primary bg-primary/15 text-foreground font-medium" : "hover:bg-accent text-muted-foreground hover:text-foreground",
			)}
			{...rest}
		>
			<span className="truncate">{children}</span>
		</button>
	);
}

/** A range setting of a stylised kind: applied when the thumb is let go, or a key released (one Undo step). */
function SettingSlider({ setting, label, value, onCommit }: {
	setting: Extract<MixSetting, { kind: "range" }>;
	label: string;
	value: number;
	onCommit: (value: number) => void;
}) {
	const [sliding, setSliding] = useState<number | null>(null);
	const byKeyboard = useRef(false);
	const pending = useRef<number | null>(null);
	const commit = (next: number) => {
		pending.current = null;
		setSliding(null);
		if (next !== value) onCommit(next);
	};
	const flush = () => {
		if (pending.current !== null) commit(pending.current);
	};
	const shown = sliding ?? value;
	return (
		<div className="flex items-center gap-2">
			<span className="text-muted-foreground w-24 shrink-0 truncate text-xs">{label}</span>
			<Slider
				min={setting.min}
				max={setting.max}
				step={1}
				value={[shown]}
				onValueChange={([next]) => setSliding(Math.round(next))}
				onPointerDown={() => {
					byKeyboard.current = false;
				}}
				onKeyDown={() => {
					byKeyboard.current = true;
				}}
				onValueCommit={([next]) => {
					if (byKeyboard.current) pending.current = Math.round(next);
					else commit(Math.round(next));
				}}
				onKeyUp={flush}
				onBlur={flush}
				aria-label={label}
				valueText={String(shown)}
				data-transition-setting={setting.key}
				className="pointer-coarse:py-2"
			/>
			<span className="w-8 shrink-0 text-right text-xs tabular-nums">{shown}</span>
		</div>
	);
}

/** A color setting of a stylised kind: applied when a drag in the picker ends, or a color is typed (one Undo step). */
function SettingColor({ settingKey, label, value, onCommit }: { settingKey: string; label: string; value: string; onCommit: (value: string) => void }) {
	const [dragged, setDragged] = useState<string | null>(null);
	return (
		<div className="flex items-center gap-2" data-transition-setting={settingKey}>
			<span className="text-muted-foreground w-24 shrink-0 truncate text-xs">{label}</span>
			<div className="min-w-0 flex-1">
				<ColorPicker
					label={label}
					value={(dragged ?? value).replace(/^#/, "").toUpperCase()}
					onChange={(color) => setDragged(`#${color.slice(0, 6)}`)}
					onChangeEnd={(color) => {
						setDragged(null);
						const next = `#${color.slice(0, 6).toLowerCase()}`;
						if (next !== value.toLowerCase()) onCommit(next);
					}}
				/>
			</div>
		</div>
	);
}

/** Opens the list at the kind the clip has: the stylised ones are below the others, out of sight. */
export function showPicked(list: HTMLElement) {
	const tile = list.querySelector('[aria-pressed="true"]:not([data-transition-kind="none"])');
	if (!tile) return;
	const below = tile.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
	if (below > 0) list.scrollTop += below + 12;
}

/** `showPicked` as the list appears, and a frame later, when the popover has the height the screen leaves it. */
function openAtPicked(list: HTMLElement | null) {
	if (!list) return;
	showPicked(list);
	const frame = requestAnimationFrame(() => showPicked(list));
	return () => cancelAnimationFrame(frame);
}

/** The kinds as tiles: the simple ones after `first`, then the stylised. */
export function KindTiles({ id, first, render, inPanel }: { id: string; first?: React.ReactNode; render: (kinds: typeof STYLISED_TRANSITIONS) => React.ReactNode; inPanel?: boolean }) {
	const { t } = useI18n();
	const grid = cn("grid gap-1.5", inPanel ? "grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))]" : "grid-cols-4");
	return (
		<>
			<p className="text-muted-foreground text-xs" id={`${id}-simple`}>{t("transitionMenu.simple")}</p>
			<div role="group" aria-labelledby={`${id}-simple`} className={grid}>
				{first}
				{render(SIMPLE_KINDS)}
			</div>
			<p className="text-muted-foreground mt-1 text-xs" id={`${id}-stylised`}>{t("transitionMenu.stylised")}</p>
			<div role="group" aria-labelledby={`${id}-stylised`} className={grid} data-transition-stylised>
				{render(STYLISED_TRANSITIONS)}
			</div>
		</>
	);
}

/** The tiles' rules: once on the page, whoever shows tiles. */
export const TileStyles = () => <style href="transition-tiles" precedence="default">{TILE_CSS}</style>;

/** What the picker shows for the clip after a cut; with `dragOf`, as the Transitions tab: it fills the panel and its tiles can be dragged. */
export function PickerBody({ element, track, dragOf }: { element: TimelineElement; track: ClipLane; dragOf?: (kind: TransitionType, label: string) => ComponentProps<typeof KindTile>["drag"] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const choices = useTransitionChoices({ element, track });
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps);
	// The length under the slider's thumb while it moves; applied when it is let go (one Undo step). Keys
	// apply theirs when released: an arrow held down is one step to undo, not one per repeat.
	const [sliding, setSliding] = useState<number | null>(null);
	const byKeyboard = useRef(false);
	const pending = useRef<number | null>(null);
	// The op loads now, so a length let go applies at once instead of after a jump back.
	useEffect(() => {
		void import("@/agent/clip-transition");
	}, []);
	if (!choices) return null;
	const { current, next, extras, shownEasing, hasClipBefore, noFootage, held, tooShort, limitOf, isOff, pickType, pickDuration, pickEasing, pickSetting } = choices;
	// The op keeps whole frames: the slider moves on them too, so what it shows is what is applied.
	const frame = fps ? fps.denominator / fps.numerator : 1 / 30;
	const step = Math.max(1, Math.round(SLIDER_STEP / frame)) * frame;
	const snap = (value: number) => Math.max(step, Math.round(value / frame) * frame);
	const commit = (value: number) => {
		pending.current = null;
		setSliding(null);
		pickDuration(snap(value));
	};
	const flush = () => {
		if (pending.current !== null) commit(pending.current);
	};
	const seconds = Math.round((sliding ?? next.duration) * 100) / 100;
	// The transition the clip has stops at what fits here: the clip's length, or the footage the clip before has left.
	const limit = current === "none" ? null : limitOf(current);
	const sliderMax = Math.max(step, Math.min(Math.max(SLIDER_MAX, Math.min(MAX_TRANSITION_SECONDS, next.duration)), limit || Infinity));
	// Shorter than the clip itself allows: the footage is what stops it (said under the slider).
	const footageLimit = current !== "none" && isContinuationType(current) && limit && limit < (limitOf("flash") ?? Infinity) ? limit : null;
	// Why some kinds are off: a disabled button shows no tooltip.
	const offReason = tooShort ? "transitionMenu.tooShort" : !hasClipBefore ? "transitionMenu.needsClipBefore" : noFootage ? "transitionMenu.noFootage" : null;
	const kindLabel = (type: TransitionType) => t(KINDS.find((kind) => kind.type === type)?.labelKey ?? "transitionMenu.none");
	// A stylised tile shows the kind as it would be picked: the clip's own settings for the kind it has.
	const shaderParams = (type: TransitionType) =>
		isMixType(type) ? mixShaderParams(type, type === current && extras.params ? extras.params : readMixSettings(type, undefined)) : undefined;
	const tiles = (kinds: Array<{ type: TransitionType; labelKey: StaticMessageKey }>) =>
		kinds.map(({ type, labelKey }) => (
			<KindTile
				key={type}
				kind={type}
				label={t(labelKey)}
				pressed={current === type}
				disabled={!dragOf && isOff(type)}
				off={!!dragOf && isOff(type)}
				params={shaderParams(type)}
				drag={dragOf?.(type, t(labelKey))}
				onClick={() => void pickType(type)}
			/>
		));
	const settings = isMixType(current) ? MIX_SETTINGS[current] : [];
	return (
		<div
			className={cn("flex flex-col", dragOf ? "h-full min-h-0" : "max-h-[min(34rem,var(--radix-popover-content-available-height,80dvh))] w-96 max-w-[calc(100vw-1rem)]")}
			data-transition-picker={element.id}
		>
			<TileStyles />
			{/* In the tab, in view while the tiles scroll: which cut a click goes to. */}
			{dragOf && <p className="shrink-0 truncate px-3 pt-3 text-sm font-medium" data-transition-cut>{t("transitionMenu.atCut", { name: element.name })}</p>}
			<div ref={openAtPicked} className={cn("flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3", dragOf && "pt-1")}>
				{!dragOf && <p className="text-sm font-medium">{t("transitionMenu.title")}</p>}
				{dragOf && <p className="text-muted-foreground pointer-coarse:hidden text-xs">{t("transitionMenu.panelHint")}</p>}
				<KindTiles
					id={element.id}
					inPanel={!!dragOf}
					first={<KindTile kind="none" label={t("transitionMenu.none")} pressed={current === "none"} onClick={() => void pickType("none")} />}
					render={tiles}
				/>
				{offReason && <p className="text-muted-foreground text-xs" data-transition-off-reason>{t(offReason)}</p>}
			</div>
			<div className={cn("flex shrink-0 flex-col border-t p-3", dragOf ? "gap-2" : "gap-3")} data-transition-picker-footer>
				<div className="flex flex-col gap-1.5">
					{!dragOf && <p className="text-muted-foreground text-xs">{t(current === "none" ? "transitionMenu.lengthNext" : "transitionMenu.length")}</p>}
					<div className="flex items-center gap-2">
						{dragOf && <span className="text-muted-foreground shrink-0 text-xs">{t("transitionMenu.length")}</span>}
						<Slider
							min={step}
							max={sliderMax}
							step={step}
							value={[sliding ?? next.duration]}
							onValueChange={([value]) => setSliding(snap(value))}
							onPointerDown={() => {
								byKeyboard.current = false;
							}}
							onKeyDown={() => {
								byKeyboard.current = true;
							}}
							onValueCommit={([value]) => {
								if (byKeyboard.current) pending.current = value;
								else commit(value);
							}}
							onKeyUp={flush}
							onBlur={flush}
							aria-label={t("transitionMenu.length")}
							valueText={t("transitionMenu.seconds", { seconds })}
							data-transition-length-slider
							className="pointer-coarse:py-2"
						/>
						<span className="w-12 shrink-0 text-right text-xs tabular-nums">{t("transitionMenu.seconds", { seconds })}</span>
					</div>
					{footageLimit !== null && (
						<p className="text-muted-foreground text-xs" data-transition-footage-limit>
							{t("transitionMenu.footageLimit", { seconds: Math.round(footageLimit * 100) / 100 })}
						</p>
					)}
					{held && <p className="text-muted-foreground text-xs" data-transition-held>{t("transitionMenu.held")}</p>}
					<div role="group" aria-label={t("transitionMenu.easing")} className="grid grid-cols-2 gap-1.5">
						{TRANSITION_EASINGS.map(({ easing, labelKey }) => (
							<Choice key={easing} pressed={shownEasing === easing} onClick={() => pickEasing(easing)} data-transition-easing={easing}>
								{t(labelKey)}
							</Choice>
						))}
					</div>
				</div>
				{settings.length > 0 && (
					<div role="group" aria-label={t("transitionMenu.settings", { kind: kindLabel(current as TransitionType) })} className="flex flex-col gap-1.5" data-transition-settings>
						{settings.map((setting) => {
							const label = t(`transitionMenu.setting.${setting.key}` as StaticMessageKey);
							const value = extras.params?.[setting.key] ?? setting.default;
							return setting.kind === "range" ? (
								<SettingSlider key={setting.key} setting={setting} label={label} value={Number(value)} onCommit={(next) => pickSetting(setting.key, next)} />
							) : setting.kind === "color" ? (
								<SettingColor key={setting.key} settingKey={setting.key} label={label} value={String(value)} onCommit={(next) => pickSetting(setting.key, next)} />
							) : (
								<div key={setting.key} className="flex items-center gap-2">
									<span className="text-muted-foreground w-24 shrink-0 truncate text-xs">{label}</span>
									<div role="group" aria-label={label} className="grid flex-1 gap-1" style={{ gridTemplateColumns: `repeat(${setting.values.length}, minmax(0, 1fr))` }}>
										{setting.values.map((choice) => (
											<Choice key={choice} pressed={value === choice} onClick={() => pickSetting(setting.key, choice)} data-transition-setting-value={`${setting.key}:${choice}`}>
												{t(`transitionMenu.value.${choice}` as StaticMessageKey)}
											</Choice>
										))}
									</div>
								</div>
							);
						})}
					</div>
				)}
				{current !== "none" && (
					<Button
						variant="outline"
						size="sm"
						data-transition-apply-all
						onClick={() => void applyTransitionAtEveryCut({
							editor, t, trackId: track.id, clipId: element.id, type: current, label: kindLabel(current), ...next, ...extras,
						})}
					>
						{t("transitionMenu.applyAll", { kind: kindLabel(current) })}
					</Button>
				)}
			</div>
		</div>
	);
}

/** The picker for the clip `clipId` on `trackId`, as the open timeline has it (gone: nothing). */
export function TransitionPicker({ clipId, trackId }: { clipId: string; trackId: string }) {
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const track = scene && [...scene.tracks.overlay, scene.tracks.main].find(({ id }) => id === trackId);
	const element = track?.elements.find(({ id }) => id === clipId);
	if (!track || !element) return null;
	return <PickerBody element={element} track={track} />;
}

/**
 * Opens the picker from `trigger`, on a click or a right-click (the block covers the clip's own menu
 * there). Presses on the trigger or in the picker do not reach the timeline (no selection box, no
 * deselect, no track menu): the picker is portaled, but React passes its events up to the row.
 */
export function TransitionPickerPopover({ clipId, trackId, trigger, onOpenChange }: {
	clipId: string;
	trackId: string;
	trigger: ReactElement;
	onOpenChange?: (open: boolean) => void;
}) {
	const [open, setOpenState] = useState(false);
	const setOpen = (next: boolean) => {
		setOpenState(next);
		onOpenChange?.(next);
	};
	// Gone while open (scrolled out of view, its clip undone): the owner hears it closed.
	const last = useRef({ open, onOpenChange });
	useEffect(() => {
		last.current = { open, onOpenChange };
	});
	useEffect(() => () => {
		if (last.current.open) last.current.onOpenChange?.(false);
	}, []);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				asChild
				onMouseDown={(event) => event.stopPropagation()}
				onPointerDown={(event) => event.stopPropagation()}
				onContextMenu={(event) => {
					event.preventDefault();
					event.stopPropagation();
					setOpen(true);
				}}
			>
				{trigger}
			</PopoverTrigger>
			<PickerPopoverContent clipId={clipId} trackId={trackId} />
		</Popover>
	);
}

/** The picker as a popover's content, above its anchor. */
function PickerPopoverContent({ clipId, trackId }: { clipId: string; trackId: string }) {
	const { t } = useI18n();
	const stop = (event: React.SyntheticEvent) => event.stopPropagation();
	return (
		<PopoverContent
			side="top"
			align="center"
			collisionPadding={8}
			className="w-auto p-0"
			data-transition-popover
			aria-label={t("transitionMenu.title")}
			onContextMenu={stop}
			onMouseDown={stop}
			onPointerDown={stop}
		>
			<TransitionPicker clipId={clipId} trackId={trackId} />
		</PopoverContent>
	);
}

/**
 * The picker "More transitions…" in a clip's menu asked for, when that clip is on `track`: opened at the
 * clip's start on the row, also for a clip with no cut or transition block to open it from.
 */
export function RequestedTransitionPicker({ track, zoomLevel }: { track: TimelineTrack; zoomLevel: number }) {
	const clip = useTransitionPickerRequest((state) => (state.clip?.trackId === track.id ? state.clip : null));
	const element = clip ? (track.elements as TimelineElement[]).find(({ id }) => id === clip.elementId) : undefined;
	const gone = !!clip && !element;
	// Its clip removed (undone, deleted): the request goes too.
	useEffect(() => {
		if (gone) useTransitionPickerRequest.setState({ clip: null });
	}, [gone]);
	if (!clip || !element) return null;
	const left = (element.startTime / TICKS_PER_SECOND) * getTimelinePixelsPerSecond({ zoomLevel });
	return (
		<Popover
			open
			onOpenChange={(open) => {
				if (!open) useTransitionPickerRequest.setState({ clip: null });
			}}
		>
			<PopoverAnchor asChild>
				<span aria-hidden data-transition-picker-anchor={clip.elementId} className="pointer-events-none absolute inset-y-0 w-px" style={{ left }} />
			</PopoverAnchor>
			<PickerPopoverContent clipId={clip.elementId} trackId={track.id} />
		</Popover>
	);
}

/** Cuts on `track` between two clips that touch, where the second has no transition yet and can take one. Times in ticks. */
export function cutsWithoutTransition({ track, withTransition, frameTicks, from = -Infinity, to = Infinity }: {
	track: TimelineTrack;
	/** Clips that already have a transition into them. */
	withTransition: ReadonlySet<string>;
	frameTicks: number;
	from?: number;
	to?: number;
}): Array<{ at: number; before: TimelineElement; after: TimelineElement }> {
	if (track.type === "audio" || ("locked" in track && track.locked) || ("hidden" in track && track.hidden)) return [];
	const clips = (track.elements as TimelineElement[])
		.filter((element) => !isTransitionPart(element) && !("hidden" in element && element.hidden))
		.sort((a, b) => a.startTime - b.startTime);
	const cuts: Array<{ at: number; before: TimelineElement; after: TimelineElement }> = [];
	for (let index = 1; index < clips.length; index++) {
		const before = clips[index - 1];
		const after = clips[index];
		if (after.startTime < from || after.startTime > to) continue;
		if (Math.abs(before.startTime + before.duration - after.startTime) > frameTicks / 2) continue;
		if (withTransition.has(after.id) || !canHaveTransition({ element: after, track, sceneIsCompound: false })) continue;
		cuts.push({ at: after.startTime, before, after });
	}
	return cuts;
}

const NO_CLIPS: ReadonlySet<string> = new Set();

/** The cut on `track` at an end of the clip playing at `time`, the nearest of the two: where a transition dropped there goes. */
export function cutAt({ track, time, frameTicks }: { track: TimelineTrack; time: number; frameTicks: number }): { at: MediaTime; clipId: string } | null {
	const cuts = cutsWithoutTransition({ track, withTransition: NO_CLIPS, frameTicks })
		.filter(({ before, after }) => time >= before.startTime && time < after.startTime + after.duration)
		.sort((a, b) => Math.abs(a.at - time) - Math.abs(b.at - time));
	return cuts[0] ? { at: cuts[0].after.startTime, clipId: cuts[0].after.id } : null;
}

/**
 * A small ⇄ at each cut of a track that has no transition: it shows while the pointer is over the row (with a
 * finger, while a clip at the cut is selected, as its trim handles take the edge from a mouse then).
 */
export const CutTransitionButtons = memo(function CutTransitionButtons({ track, withTransition, zoomLevel, selectedIds, windowStart, windowEnd }: {
	track: TimelineTrack;
	withTransition: ReadonlySet<string>;
	zoomLevel: number;
	selectedIds?: ReadonlySet<string>;
	windowStart: number;
	windowEnd: number;
}) {
	const { t } = useI18n();
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps);
	const frameTicks = fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : TICKS_PER_SECOND / 30;
	// The cut whose picker is open keeps its ⇄ (the picker's anchor) once a transition is picked there.
	const [held, setHeld] = useState<string | null>(null);
	const cuts = useMemo(() => {
		const without = held && withTransition.has(held) ? new Set([...withTransition].filter((id) => id !== held)) : withTransition;
		return cutsWithoutTransition({ track, withTransition: without, frameTicks, from: windowStart, to: windowEnd });
	}, [track, withTransition, held, frameTicks, windowStart, windowEnd]);
	if (cuts.length === 0) return null;
	const pixelsPerTick = getTimelinePixelsPerSecond({ zoomLevel }) / TICKS_PER_SECOND;
	return (
		<>
			{cuts.map(({ at, before, after }) => {
				const selected = !!(selectedIds?.has(before.id) || selectedIds?.has(after.id));
				// Its picker open: kept in place as its anchor, also once the pick selected the clip.
				const anchoring = held === after.id;
				return (
					<TransitionPickerPopover
						key={after.id}
						clipId={after.id}
						trackId={track.id}
						onOpenChange={(open) => setHeld((now) => (open ? after.id : now === after.id ? null : now))}
						trigger={
							<button
								type="button"
								tabIndex={-1}
								data-cut-transition={after.id}
								aria-label={t("transitionMenu.addAtCut")}
								title={t("transitionMenu.addAtCut")}
								className={cn(
									"bg-background/95 text-foreground absolute top-0.5 grid size-4 -translate-x-1/2 place-items-center rounded-sm border shadow-sm pointer-coarse:size-6",
									"data-[state=open]:opacity-100 group-data-[fine-trim-drag]/tracks:invisible",
									!anchoring && (selected ? "pointer-fine:hidden" : "opacity-0 group-hover/row:opacity-100 pointer-coarse:hidden"),
								)}
								style={{ left: at * pixelsPerTick, zIndex: TIMELINE_LAYERS.trackContent + 2 }}
							>
								<HugeiconsIcon icon={Exchange01Icon} className="size-3" />
							</button>
						}
					/>
				);
			})}
		</>
	);
});
