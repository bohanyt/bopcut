"use client";

// Beside the row while a cut, a clip's content or a clip is fine-tuned: the frames that meet at the cut, how
// far it moved and what stops it, or why it cannot start. Mounted always, for its spoken line; the pictures
// and their decoders exist only while there is an edit to show.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HugeiconsIcon } from "@hugeicons/react";
import { Alert02Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { frameTicksOf } from "@/timeline/cuts";
import type { FineTrimKind } from "@/timeline/fine-trim";
import { type FineTrimFrames, hasPicture, openFineTrimFrames, type Picture, type Shot, shotsOf } from "@/timeline/fine-trim-frames";
import { type FineTrimNotice, type FineTrimPlace, type FineTrimView, pickCut, useFineTrimStore } from "@/timeline/fine-trim-store";
import { FINE_TRIM_NAMES, limitText, movedText, noticeText, placeText } from "@/timeline/fine-trim-text";
import { cn } from "@/utils/ui";
import { FineTrimIcon } from "./fine-trim-tools";

const CAPTIONS: Record<FineTrimKind, Partial<Record<Shot["cell"], StaticMessageKey>>> = {
	roll: { before: "fineTrim.frame.before", after: "fineTrim.frame.after" },
	slip: { first: "fineTrim.frame.first", last: "fineTrim.frame.last" },
	slide: { before: "fineTrim.frame.before", first: "fineTrim.frame.clipStart", last: "fineTrim.frame.clipEnd", after: "fineTrim.frame.after" },
};

const MARGIN_PX = 8;
const PADDING_PX = 8;
const GAP_PX = 2;
/** Between the two cuts of a slide. */
const PAIR_GAP_PX = 10;
/** The pictures' height (px): less for the four of a slide, and less again where the screen is narrow. */
const PICTURE_HEIGHT_PX = { pair: 120, four: 90 };
const MIN_TEXT_WIDTH_PX = 256;
/** What the panel takes above its pictures' height: captions, two lines and its padding. */
const TEXT_HEIGHT_PX = 88;

/** The pictures' height and widths for what the screen can hold, and the panel's width with them. */
export function pictureLayout({ aspects, screenWidth }: { aspects: readonly number[]; screenWidth: number }): { height: number; widths: number[]; panelWidth: number } {
	const gaps = aspects.length === 4 ? 2 * GAP_PX + PAIR_GAP_PX : GAP_PX;
	const room = screenWidth - 2 * MARGIN_PX - 2 * PADDING_PX - gaps;
	const wanted = aspects.length === 4 ? PICTURE_HEIGHT_PX.four : PICTURE_HEIGHT_PX.pair;
	const height = Math.floor(Math.min(wanted, room / aspects.reduce((sum, aspect) => sum + aspect, 0)));
	const widths = aspects.map((aspect) => Math.floor(height * aspect));
	return { height, widths, panelWidth: Math.max(MIN_TEXT_WIDTH_PX, widths.reduce((sum, width) => sum + width, gaps + 2 * PADDING_PX)) };
}

/** Beside the row: above it, or below when there is no room above, and inside the screen. */
export function panelPlace({ place, width, height, screen }: { place: FineTrimPlace; width: number; height: number; screen: { width: number; height: number } }): { left: number; top?: number; bottom?: number } {
	const left = Math.max(MARGIN_PX, Math.min(screen.width - width - MARGIN_PX, place.x - width / 2));
	if (place.top - height - MARGIN_PX >= 0 || place.bottom + height + MARGIN_PX > screen.height) {
		return { left, bottom: Math.min(screen.height - height - MARGIN_PX, screen.height - place.top + MARGIN_PX) };
	}
	return { left, top: place.bottom + MARGIN_PX };
}

const screenSize = () => ({ width: window.innerWidth, height: window.innerHeight });

const PANEL = "bg-popover text-popover-foreground pointer-events-none fixed z-50 rounded-md border p-2 text-xs shadow-lg";

function Notice({ notice }: { notice: FineTrimNotice }) {
	const { t } = useI18n();
	const width = Math.min(288, screenSize().width - 2 * MARGIN_PX);
	return (
		<div data-fine-trim-notice={notice.reason} className={cn(PANEL, "flex gap-2")} style={{ width, ...panelPlace({ place: notice.place, width, height: TEXT_HEIGHT_PX, screen: screenSize() }) }}>
			<HugeiconsIcon icon={InformationCircleIcon} className="mt-0.5 size-4 shrink-0" />
			<span>{noticeText({ t, notice })}</span>
		</div>
	);
}

function drawPicture(canvas: HTMLCanvasElement, picture: Picture | null): void {
	const context = canvas.getContext("2d");
	if (!context) return;
	context.clearRect(0, 0, canvas.width, canvas.height);
	if (!picture) return;
	// Whole, as recorded: a still of another shape keeps its own.
	const scale = Math.min(canvas.width / picture.width, canvas.height / picture.height);
	const [width, height] = [picture.width * scale, picture.height * scale];
	context.drawImage(picture.source, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}

/** The edit's pictures. One of these per edit: its decoders close with it. */
function Pictures({ shots, kind, layout }: { shots: readonly Shot[]; kind: FineTrimKind; layout: ReturnType<typeof pictureLayout> }) {
	const { t } = useI18n();
	const editor = useEditor();
	const canvases = useRef(new Map<Shot["cell"], HTMLCanvasElement>());
	const [frames, setFrames] = useState<FineTrimFrames | null>(null);
	const density = Math.min(2, window.devicePixelRatio || 1);
	const pixelHeight = Math.round(layout.height * density);

	useEffect(() => {
		const opened = openFineTrimFrames({
			editor,
			height: pixelHeight,
			onPicture: ({ cell }, picture) => {
				const canvas = canvases.current.get(cell);
				if (canvas) drawPicture(canvas, picture);
			},
		});
		setFrames(opened);
		return () => opened.dispose();
	}, [editor, pixelHeight]);
	useEffect(() => {
		frames?.request(shots.filter(({ element }) => hasPicture(element)));
	}, [frames, shots]);

	return (
		<div aria-hidden="true" className="mb-1.5 flex justify-center">
			{shots.map(({ cell, element }, index) => (
				<div
					key={cell}
					className="flex flex-col"
					style={{ width: layout.widths[index], marginLeft: index === 0 ? 0 : index === 2 ? PAIR_GAP_PX : GAP_PX }}
				>
					{hasPicture(element) ? (
						<canvas
							ref={(canvas) => {
								if (canvas) canvases.current.set(cell, canvas);
								else canvases.current.delete(cell);
							}}
							data-fine-trim-frame={cell}
							className="w-full rounded-xs bg-black"
							style={{ height: layout.height }}
							width={Math.max(1, Math.round(layout.widths[index] * density))}
							height={Math.max(1, pixelHeight)}
						/>
					) : (
						<div data-fine-trim-frame={cell} className="bg-muted text-muted-foreground grid w-full place-items-center overflow-hidden rounded-xs p-1 text-center text-[10px]" style={{ height: layout.height }}>
							<span className="line-clamp-3 break-words">{element.name}</span>
						</div>
					)}
					<span className="text-muted-foreground mt-0.5 truncate text-center text-[10px] leading-3">{t(CAPTIONS[kind][cell]!)}</span>
				</div>
			))}
		</div>
	);
}

function Edit({ view }: { view: FineTrimView }) {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	const { trim, result, place } = view;
	const shots = useMemo(() => (fps ? shotsOf({ trim, result }, frameTicksOf(fps)) : []), [trim, result, fps]);
	// Sound and text have no picture: how far it moved says it all.
	const pictured = shots.some(({ element }) => hasPicture(element));
	const aspects = shots.map(({ element }) => {
		if (!hasPicture(element)) return 1;
		const asset = "mediaId" in element ? editor.media.getAssets().find(({ id }) => id === element.mediaId) : undefined;
		const size = asset?.width && asset.height ? { width: asset.width, height: asset.height } : editor.project.getCanvasSize();
		return Math.min(2.4, Math.max(0.5, size.width / size.height));
	});
	const screen = screenSize();
	const layout = pictureLayout({ aspects: pictured ? aspects : [], screenWidth: screen.width });
	const height = (pictured ? layout.height : 0) + TEXT_HEIGHT_PX;
	if (!fps) return null;
	return (
		<div data-fine-trim-panel={trim.kind} className={PANEL} style={{ width: layout.panelWidth, ...panelPlace({ place, width: layout.panelWidth, height, screen }) }}>
			{pictured && <Pictures key={`${trim.kind} ${trim.ref.elementId}`} shots={shots} kind={trim.kind} layout={layout} />}
			<div className="flex items-center gap-1.5">
				<FineTrimIcon kind={trim.kind} />
				<span className="text-muted-foreground min-w-0 flex-1 truncate">{t(FINE_TRIM_NAMES[trim.kind])}</span>
				<span data-fine-trim-place="" className="text-muted-foreground shrink-0 tabular-nums">{placeText({ t, locale, view })}</span>
			</div>
			<div data-fine-trim-moved="" className="font-medium tabular-nums">{movedText({ t, locale, kind: trim.kind, frames: result.frames, fps })}</div>
			{/* Its line is always there, so the pictures stay in place as a limit is reached and left. */}
			<div data-fine-trim-limit={result.limit?.reason ?? ""} className="flex min-h-4 items-center gap-1 leading-4">
				{result.limit && (
					<>
						<HugeiconsIcon icon={Alert02Icon} className="size-3.5 shrink-0 text-amber-500" />
						<span className="line-clamp-2 min-w-0">{limitText({ t, trim, limit: result.limit })}</span>
					</>
				)}
			</div>
		</div>
	);
}

export function FineTrimPanel() {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const view = useFineTrimStore((state) => state.view);
	const notice = useFineTrimStore((state) => state.notice);
	const tool = useFineTrimStore((state) => state.tool);
	const picked = useFineTrimStore((state) => state.picked);

	// A picked cut is let go by a press anywhere else.
	useEffect(() => {
		if (!picked) return;
		const release = (event: Event) => {
			const zone = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-cut-zone]") : null;
			if (zone?.dataset.cutZone !== picked.after) pickCut(null);
		};
		document.addEventListener("pointerdown", release, true);
		return () => document.removeEventListener("pointerdown", release, true);
	}, [picked]);

	const fps = editor.project.getActiveOrNull()?.settings.fps;
	// With its place, as two presses in a row both move "1 frame later".
	const nudged = view?.byKeys && fps
		? [movedText({ t, locale, kind: view.trim.kind, frames: view.result.frames, fps }), placeText({ t, locale, view }), ...(view.result.limit ? [limitText({ t, trim: view.trim, limit: view.result.limit })] : [])] : [];
	const status = useSpokenStatus(notice ? noticeText({ t, notice }) : nudged.join(". "));
	return (
		<>
			<p role="status" className="sr-only" data-fine-trim-status="">{status}</p>
			<p role="status" className="sr-only">{tool ? t("fineTrim.leaveTool", { tool: t(FINE_TRIM_NAMES[tool]) }) : ""}</p>
			{view && createPortal(<Edit view={view} />, document.body)}
			{notice && createPortal(<Notice notice={notice} />, document.body)}
		</>
	);
}

/** The line for a screen reader. A focused cut is a slider and says its own new place, so it is not said twice. */
function useSpokenStatus(text: string): string {
	const [spoken, setSpoken] = useState("");
	useLayoutEffect(() => {
		const onCut = document.activeElement?.hasAttribute("data-cut-zone") ?? false;
		setSpoken(onCut ? "" : text);
	}, [text]);
	return spoken;
}
