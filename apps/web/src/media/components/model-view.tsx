"use client";

// A 3D model from Media, large in the preview area (#1892): turn it, go nearer, play its own animations, and
// add it to the timeline as it is seen. It is drawn only when something in the picture changes.
import { Focus, Loader2, Pause, Play, RotateCw, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { useEditor } from "@/editor/use-editor";
import { useContainerSize } from "@/hooks/use-container-size";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { addModel, clipParams, FRONT, type ModelSight, moved, sightParams, turned, turnedBy, zoomed } from "@/media/model-view";
import { registerSourceControls, useSourceView } from "@/media/source-view";
import type { ClipMediaAsset } from "@/media/types";
import { loadModelTools, modelGraphics, ModelGraphicsError, retryModelGraphics } from "@/model3d/graphics";
import { formatTime } from "@/retrieval/time";
import { is3dScene } from "@/timeline/scene3d";
import { isCoarsePointer } from "@/utils/platform";
import { cn } from "@/utils/ui";
import { useSourceFocus } from "./use-source-focus";

type ReadModel = Awaited<ReturnType<typeof loadModelTools>>["openModel"];
type OpenModel = Awaited<ReturnType<ReadModel>>;
const readModel: ReadModel = async (file) => (await loadModelTools()).openModel(file);

/** One step of the slider and of the play keys (seconds). */
const FRAME = 1 / 30;
const TURNS_PER_SECOND = 30;
/** Keys the editor has no use for here, by name; the arrows to the sides come as its frame steps and jumps (see `takes`). */
const KEYS: Partial<Record<string, (sight: ModelSight) => ModelSight>> = {
	ArrowUp: (sight) => turnedBy(sight, 0, -15),
	ArrowDown: (sight) => turnedBy(sight, 0, 15),
	"+": (sight) => zoomed(sight, 1 / 1.1),
	"=": (sight) => zoomed(sight, 1 / 1.1),
	"-": (sight) => zoomed(sight, 1.1),
};

/** The model of `asset`, held while the view is open, and read again after its graphics were lost. */
function useOpenModel({ id, file }: ClipMediaAsset, read: ReadModel) {
	const isLost = useSyncExternalStore(modelGraphics.subscribe, modelGraphics.getSnapshot, () => false);
	const [model, setModel] = useState<OpenModel | null>(null);
	const [failed, setFailed] = useState<string | null>(null);
	const fail = useCallback((error: unknown) => setFailed(error instanceof Error ? error.message : String(error)), []);
	useEffect(() => {
		if (isLost) return;
		const leaving = new AbortController();
		let opened: OpenModel | undefined;
		read({ id, file, signal: leaving.signal }).then(
			(next) => {
				if (leaving.signal.aborted) return next.close();
				opened = next;
				setModel(next);
			},
			(error: unknown) => { if (!leaving.signal.aborted) fail(error); },
		);
		return () => {
			leaving.abort();
			opened?.close();
			setModel(null);
			setFailed(null);
		};
	}, [id, file, isLost, read, fail]);
	return { model, failed, isLost, fail };
}

/** The canvas's own pixels for a place this large on the page. */
function pictureSize(width: number, height: number): [number, number] {
	const scale = Math.min(window.devicePixelRatio || 1, 2, (isCoarsePointer() ? 960 : 1280) / Math.max(width, height));
	return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** `read`: how the model is read (a test has no graphics to draw one with). */
export function ModelView({ asset, read = readModel }: { asset: ClipMediaAsset; read?: ReadModel }) {
	const { t } = useI18n();
	const editor = useEditor();
	const isIn3dScene = useEditor((e) => is3dScene(e.scenes.getActiveSceneOrNull()));
	const { close } = useSourceView.getState();
	const home = useRef<HTMLElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const hint = useId();
	const { width, height } = useContainerSize({ containerRef: stage });
	const { model, failed, isLost, fail } = useOpenModel(asset, read);

	const [sight, setSight] = useState(FRONT);
	const [isTurning, setIsTurning] = useState(false);
	const [wasTurned, setWasTurned] = useState(false);
	/** The animation chosen; the first one until then. "" is all of them together. */
	const [choice, setChoice] = useState<string | null>(null);
	const [time, setTime] = useState(0);
	const [isPlaying, setIsPlaying] = useState(false);
	const names = useMemo(() => model?.animations.map(({ name }) => name) ?? [], [model]);
	const animation = names.length > 1 ? choice === "" || (choice !== null && names.includes(choice)) ? choice : names[0] : "";
	const length = useMemo(() => Math.max(0, ...(model?.animations ?? []).filter(({ name }) => !animation || name === animation).map(({ seconds }) => seconds)), [model, animation]);

	/** The person looks from somewhere else: it stops turning by itself. */
	const look = useCallback((next: (sight: ModelSight) => ModelSight) => {
		setIsTurning(false);
		setWasTurned(true);
		setSight(next);
	}, []);
	const reset = useCallback(() => look(() => FRONT), [look]);

	useSourceFocus(home);
	useLayoutEffect(() => {
		const picture = canvas.current;
		const ctx = model && width && height ? picture?.getContext("2d") : null;
		if (!picture || !model || !ctx) return;
		const [across, down] = pictureSize(width, height);
		if (picture.width !== across || picture.height !== down) Object.assign(picture, { width: across, height: down });
		try {
			model.draw(ctx, { params: { ...sightParams(sight, across / down), modelAnimationName: animation, modelAnimationLoop: "loop" }, time });
		} catch (error) {
			// Lost graphics are told by their own store, which also says when they are back.
			if (!(error instanceof ModelGraphicsError && modelGraphics.getSnapshot())) fail(error);
		}
	}, [model, width, height, sight, animation, time, fail]);

	const plays = isPlaying && length > 0;
	useEffect(() => {
		if (!model || (!plays && !isTurning)) return;
		let last = performance.now();
		let frame = requestAnimationFrame(function step(now) {
			const seconds = Math.min(0.1, Math.max(0, (now - last) / 1000));
			last = now;
			if (plays) setTime((was) => (was + seconds) % length);
			if (isTurning) setSight((was) => turnedBy(was, TURNS_PER_SECOND * seconds));
			frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
	}, [model, plays, isTurning, length]);

	const seek = useCallback((seconds: number) => setTime(Math.min(length, Math.max(0, seconds))), [length]);
	useEffect(() => {
		registerSourceControls({
			toggle: () => setIsPlaying((was) => !was && length > 0),
			play: () => setIsPlaying(length > 0),
			pause: () => setIsPlaying(false),
			time: () => time,
			seek,
			step: (seconds) => seek(time + seconds),
			frame: () => FRAME,
			takes: (action) => {
				switch (action) {
					case "frame-step-forward": look((was) => turnedBy(was, 15)); return true;
					case "frame-step-backward": look((was) => turnedBy(was, -15)); return true;
					case "jump-forward": look((was) => turnedBy(was, 90)); return true;
					case "jump-backward": look((was) => turnedBy(was, -90)); return true;
					case "goto-start": reset(); return true;
					// A part is not chosen here.
					case "mark-in":
					case "mark-out": return true;
					default: return false;
				}
			},
		});
		return () => registerSourceControls(null);
	}, [time, length, seek, look, reset]);

	/** Fingers and buttons down on the picture. */
	const held = useRef(new Map<number, { x: number; y: number; movesPicture: boolean; isDrag: boolean }>());
	const [isDragging, setIsDragging] = useState(false);
	const press = (event: React.PointerEvent<HTMLCanvasElement>) => {
		if (!model || event.button === 2 || held.current.size > 1) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		held.current.set(event.pointerId, { x: event.clientX, y: event.clientY, movesPicture: event.shiftKey || event.button === 1, isDrag: false });
	};
	const drag = (event: React.PointerEvent<HTMLCanvasElement>) => {
		const was = held.current.get(event.pointerId);
		if (!was) return;
		const to = { x: event.clientX, y: event.clientY };
		const [across, down] = [to.x - was.x, to.y - was.y];
		const other = [...held.current].find(([id]) => id !== event.pointerId)?.[1];
		if (!other && !was.isDrag && Math.hypot(across, down) <= 3) return;
		const picture = { width: event.currentTarget.clientWidth, height: event.currentTarget.clientHeight };
		if (other) {
			// Two fingers: their middle moves the picture, and the room between them is how near it is.
			const apart = (from: { x: number; y: number }) => Math.max(1, Math.hypot(from.x - other.x, from.y - other.y));
			const times = apart(was) / apart(to);
			look((sight) => moved(zoomed(sight, times), across / 2, down / 2, picture));
		} else {
			look((sight) => (was.movesPicture ? moved(sight, across, down, picture) : turned(sight, across, down, picture.height)));
		}
		held.current.set(event.pointerId, { ...was, ...to, isDrag: true });
		setIsDragging(true);
	};
	const release = (event: React.PointerEvent<HTMLCanvasElement>) => {
		held.current.delete(event.pointerId);
		if (held.current.size === 0) setIsDragging(false);
	};
	useEffect(() => {
		const picture = canvas.current;
		if (!picture) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const by = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1);
			look((sight) => zoomed(sight, Math.exp(Math.max(-40, Math.min(40, by)) / 300)));
		};
		picture.addEventListener("wheel", onWheel, { passive: false });
		return () => picture.removeEventListener("wheel", onWheel);
	}, [look]);

	const add = () => {
		addModel(editor, asset, clipParams({ sight, animation, isAnimated: names.length > 0, isIn3dScene }));
		close();
	};
	const addLabel = t(isIn3dScene ? "scene3d.add" : "sounds.addToTimeline");

	return (
		<section
			ref={home}
			tabIndex={-1}
			aria-label={t("modelView.label", { name: asset.name })}
			data-source-view="model"
			className="bg-background @container absolute inset-0 z-30 flex flex-col outline-none"
			onKeyDown={(event) => {
				const next = KEYS[event.key];
				if (!next || !model || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
				event.preventDefault();
				look(next);
			}}
		>
			<header className="flex items-center gap-2 border-b px-3 py-1.5">
				<h2 className="min-w-0 truncate text-sm font-medium">{asset.name}</h2>
				<span className="text-muted-foreground shrink-0 text-xs">{t("assets.model3d")}</span>
				<Button variant="ghost" size="icon" className="ml-auto size-7 shrink-0" aria-label={t("sourceView.close")} title={t("sourceView.close")} onClick={close}>
					<X className="size-4" />
				</Button>
			</header>
			<div ref={stage} className="relative min-h-24 flex-1 overflow-hidden bg-linear-to-b from-[#5b6472] to-[#2b2f37] text-white">
				<canvas
					ref={canvas}
					role="img"
					aria-label={t("modelView.label", { name: asset.name })}
					aria-describedby={hint}
					className={cn("absolute inset-0 size-full touch-none", model ? isDragging ? "cursor-grabbing" : "cursor-grab" : "invisible")}
					onPointerDown={press}
					onPointerMove={drag}
					onPointerUp={release}
					onPointerCancel={release}
					// Also when the browser takes the pointer away without saying it went up.
					onLostPointerCapture={release}
					// The middle button moves the picture here; the browser would start to scroll.
					onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
				/>
				<p
					id={hint}
					className={cn(model && !wasTurned
						? "pointer-events-none absolute bottom-2 left-1/2 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 rounded-md bg-black/75 px-2 py-1 text-center text-xs"
						: "sr-only")}
				>
					{t(isCoarsePointer() ? "modelView.hintTouch" : "modelView.hint")}
				</p>
				{isLost ? (
					<StageNote>
						<p role="status">{t("editor.modelGraphicsUnavailable")}</p>
						<Button variant="secondary" size="sm" onClick={retryModelGraphics}>{t("editor.retryModelGraphics")}</Button>
					</StageNote>
				) : failed !== null ? (
					<StageNote>
						<p role="status">{t("modelView.cannotShow")}<br /><span className="text-white/80">{localizeErrorDetail(failed, t)}</span></p>
					</StageNote>
				) : !model && <Loading picture={asset.thumbnailUrl} />}
			</div>
			<div className="flex flex-wrap items-center gap-2 border-t p-3 @max-[23rem]:p-2">
				<div className="flex min-h-8 min-w-44 flex-1 items-center gap-2 @max-[23rem]:min-w-24">
					{names.length > 0 ? (
						<>
							<Button
								variant="outline" size="icon" className="size-8 shrink-0 pointer-coarse:size-10"
								aria-label={t(isPlaying ? "preview.pause" : "preview.play")}
								onClick={() => setIsPlaying(!isPlaying)}
							>
								{isPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
							</Button>
							<Slider
								className="min-w-14 flex-1"
								min={0} max={Math.max(length, FRAME)} step={FRAME}
								value={[Math.min(time, length)]}
								onValueChange={([seconds]) => seek(seconds)}
								aria-label={t("modelView.position")}
								valueText={`${formatTime(time)} / ${formatTime(length)}`}
							/>
							<span className="text-muted-foreground shrink-0 text-xs tabular-nums @max-[23rem]:hidden">{`${formatTime(time)} / ${formatTime(length)}`}</span>
						</>
					) : model && <p className="text-muted-foreground text-xs">{t("modelView.noAnimation")}</p>}
				</div>
				{names.length > 1 && (
					<Select
						// By place, as an animation may have any name: -1 is all of them together.
						value={String(names.indexOf(animation))}
						onValueChange={(index) => {
							setChoice(names[Number(index)] ?? "");
							setTime(0);
						}}
					>
						<SelectTrigger className="w-36 @max-[38rem]:order-last @max-[38rem]:w-full" aria-label={t("params.modelAnimationName")}>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="-1">{t("properties.modelAnimationAll")}</SelectItem>
							{names.map((name, index) => <SelectItem key={name} value={String(index)}>{name}</SelectItem>)}
						</SelectContent>
					</Select>
				)}
				<div className="flex shrink-0 items-center gap-1.5">
					<IconTooltip label={t("modelView.reset")}>
						<Button variant="ghost" size="icon" className="size-8 pointer-coarse:size-10" disabled={!model} aria-label={t("modelView.reset")} onClick={reset}>
							<Focus className="size-4" />
						</Button>
					</IconTooltip>
					<IconTooltip label={t("modelView.autoTurn")}>
						<Button
							variant="ghost" size="icon" className={cn("size-8 pointer-coarse:size-10", isTurning && "bg-primary/10 text-primary")}
							disabled={!model} aria-label={t("modelView.autoTurn")} aria-pressed={isTurning}
							onClick={() => setIsTurning(!isTurning)}
						>
							<RotateCw className="size-4" />
						</Button>
					</IconTooltip>
					<Button size="sm" className="h-8 pointer-coarse:h-10" data-add-model="" disabled={!model} aria-label={addLabel} title={t("modelView.addHint")} onClick={add}>
						<span className="@max-[30rem]:hidden">{addLabel}</span>
						<span className="hidden @max-[30rem]:inline">{t("common.add")}</span>
					</Button>
				</div>
			</div>
		</section>
	);
}

function StageNote({ children }: { children: React.ReactNode }) {
	return <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-sm">{children}</div>;
}

function Loading({ picture }: { picture?: string }) {
	const { t } = useI18n();
	const [isSlow, setIsSlow] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setIsSlow(true), 3000);
		return () => clearTimeout(timer);
	}, []);
	return (
		<>
			{picture && <img src={picture} alt="" className="absolute inset-0 size-full object-cover opacity-30" />}
			<StageNote>
				<Loader2 aria-hidden="true" className="size-5 animate-spin" />
				<p role="status">{t("modelView.loading")}{isSlow && <><br /><span className="text-white/80">{t("modelView.loadingLarge")}</span></>}</p>
			</StageNote>
		</>
	);
}
