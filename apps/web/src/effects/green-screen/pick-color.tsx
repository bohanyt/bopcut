"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { ColorPickerIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { SCREEN_BLUE, SCREEN_GREEN } from "@/effects/definitions/green-screen";
import { useI18n } from "@/i18n/provider";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import type { ElementRef } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { clipPicture, hasOwnPicture } from "./clip-picture";
import { colorAt, pointInClip } from "./key-color";

/** Wide enough that a click lands on the pixels the person sees. */
const PICK_WIDTH = 1280;

type ColorPick = {
	clip: ElementRef;
	effectId: string;
	/** The playhead when it started: the picture is of that moment. */
	time: number;
	/** The clip's own picture, once it is read: the preview shows it without its effects meanwhile. */
	picture: ImageData | null;
};

/** The green screen waiting for a click on the color to take out, or null. */
export const useKeyColorPick = create<{ pick: ColorPick | null }>(() => ({ pick: null }));

const clipOf = (editor: EditorCore, clip: ElementRef) => editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;

/**
 * Waits for a click on the clip's background. Playback stops, and a playhead off the clip moves to its
 * start. "hidden" and "failed" mean nothing waits: the clip is not drawn, or its picture cannot be read.
 */
export async function startKeyColorPick(editor: EditorCore, { clip, effectId, read = clipPicture }: {
	clip: ElementRef; effectId: string; read?: typeof clipPicture;
}): Promise<"ready" | "hidden" | "failed" | "cancelled"> {
	const element = clipOf(editor, clip);
	if (!hasOwnPicture(element)) return "failed";
	if (element.hidden) return "hidden";
	editor.playback.pause();
	const now = editor.playback.getCurrentTime();
	if (now < element.startTime || now >= element.startTime + element.duration) editor.playback.seek({ time: element.startTime });
	const pick: ColorPick = { clip, effectId, time: editor.playback.getCurrentTime(), picture: null };
	useKeyColorPick.setState({ pick });
	const waiting = () => useKeyColorPick.getState().pick === pick;
	try {
		const picture = await read({ editor, clip: element, at: pick.time, maxWidth: PICK_WIDTH });
		if (!waiting()) return "cancelled";
		useKeyColorPick.setState({ pick: { ...pick, picture } });
		return "ready";
	} catch (error) {
		console.warn("Could not read the clip's picture to pick a color from:", error);
		if (!waiting()) return "cancelled";
		stopKeyColorPick();
		return "failed";
	}
}

export const stopKeyColorPick = () => useKeyColorPick.setState({ pick: null });

/** Over the preview while a color is picked: the clip as it was shot, one click takes the color, Escape cancels. */
export function KeyColorPickLayer() {
	const pick = useKeyColorPick((state) => state.pick);
	return pick && <PickLayer pick={pick} />;
}

function PickLayer({ pick }: { pick: ColorPick }) {
	const { clip, effectId, picture, time } = pick;
	const viewport = usePreviewViewport();
	const editor = useEditor();
	const { t } = useI18n();
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const [under, setUnder] = useState<string | null>(null);

	useEffect(() => {
		const cancel = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopImmediatePropagation();
			stopKeyColorPick();
		};
		window.addEventListener("keydown", cancel, true);
		return () => window.removeEventListener("keydown", cancel, true);
	}, []);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !picture) return;
		canvas.width = picture.width;
		canvas.height = picture.height;
		canvas.getContext("2d")?.putImageData(picture, 0, 0);
	}, [picture]);

	// Another moment, or a clip or effect that is gone: there is nothing to pick from any more.
	const gone = useEditor((e) => {
		const element = clipOf(e, clip);
		return e.playback.getCurrentTime() !== time || !hasOwnPicture(element) || !element.effects?.some(({ id }) => id === effectId);
	});
	useEffect(() => {
		if (gone) stopKeyColorPick();
	}, [gone]);

	const bounds = gone ? undefined : getVisibleElementsWithBounds({
		tracks: editor.scenes.getActiveScene().tracks, currentTime: time, canvasSize: editor.project.getCanvasSize(),
		mediaAssets: editor.media.getAssets(), onlyElements: [clip],
	})[0]?.bounds;
	const colorUnder = (event: ReactPointerEvent): string | null => {
		const point = viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });
		const at = point && bounds && pointInClip(bounds, point);
		return at && picture ? colorAt(picture, at) : null;
	};
	const scale = viewport.getDisplayScale();
	const center = bounds && viewport.canvasToOverlay({ canvasX: bounds.cx, canvasY: bounds.cy });

	return (
		<div
			role="application"
			aria-label={t("greenScreen.clickColor")}
			className="absolute inset-0 z-40 cursor-crosshair touch-none overflow-hidden"
			onPointerDown={(event) => {
				event.preventDefault();
				event.stopPropagation();
				setUnder(colorUnder(event));
			}}
			onPointerMove={(event) => setUnder(colorUnder(event))}
			onPointerUp={(event) => {
				if (event.button !== 0 || !event.isPrimary) return;
				event.stopPropagation();
				const color = colorUnder(event);
				// Outside the clip, or before its picture is there: the click is waited for again.
				if (!color) return;
				stopKeyColorPick();
				editor.timeline.updateClipEffectParams({ ...clip, effectId, params: { color } });
			}}
		>
			{bounds && center && picture && (
				<canvas
					ref={canvasRef}
					className="pointer-events-none absolute max-w-none"
					style={{
						left: center.x,
						top: center.y,
						width: Math.abs(bounds.width) * scale.x,
						height: Math.abs(bounds.height) * scale.y,
						transform: `translate(-50%, -50%) rotate(${bounds.rotation}deg) scale(${Math.sign(bounds.width) || 1}, ${Math.sign(bounds.height) || 1})`,
					}}
				/>
			)}
			<div className="bg-popover pointer-events-none absolute top-3 left-1/2 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-2 rounded-md border px-3 py-1.5 text-xs shadow">
				<span aria-hidden="true" data-color-under={under ?? ""} className="size-4 shrink-0 rounded-sm border" style={{ background: under ?? "transparent" }} />
				{t("greenScreen.clickColor")}
			</div>
		</div>
	);
}

/** Under a green screen's color: picks it from the clip in the preview, or sets the usual green or blue. */
export function KeyColorTools({ clip, effectId, color }: { clip: ElementRef; effectId: string; color: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const picking = useKeyColorPick(({ pick }) => pick?.effectId === effectId && pick.clip.elementId === clip.elementId);
	const toggle = async () => {
		if (picking) return stopKeyColorPick();
		const started = await startKeyColorPick(editor, { clip, effectId });
		if (started === "hidden") toast.info(t("greenScreen.hidden"));
		else if (started === "failed") toast.error(t("greenScreen.unreadable"));
	};
	return (
		<div className="flex items-center gap-2">
			<Button variant={picking ? "secondary" : "outline"} size="sm" aria-pressed={picking} onClick={() => void toggle()}>
				<HugeiconsIcon icon={ColorPickerIcon} />
				{t("greenScreen.pick")}
			</Button>
			{([["greenScreen.green", SCREEN_GREEN], ["greenScreen.blue", SCREEN_BLUE]] as const).map(([label, value]) => (
				<button
					key={value}
					type="button"
					title={t(label)}
					aria-label={t(label)}
					aria-pressed={color.toLowerCase() === value}
					className={cn("focus-visible:ring-ring size-7 rounded-md border outline-none focus-visible:ring-2", color.toLowerCase() === value && "ring-primary ring-2")}
					style={{ background: value }}
					onClick={() => {
						stopKeyColorPick();
						if (color.toLowerCase() !== value) editor.timeline.updateClipEffectParams({ ...clip, effectId, params: { color: value } });
					}}
				/>
			))}
		</div>
	);
}
