"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import type { EditorCore } from "@/core";
import type { ElementRef } from "@/timeline/types";
import { followFace, type FaceFollowFailure } from "../apply-face-follow";

/** The clip waiting for a click on the nose, or null. */
export const useFacePick = create<{ clip: ElementRef | null }>(() => ({ clip: null }));

/**
 * Waits for a click on the clip's nose. Playback stops, and a playhead off the clip moves to its start,
 * so the click lands on this clip's frame. A hidden clip is not drawn: false, and nothing waits.
 */
export function startFacePick(editor: EditorCore, clip: ElementRef): boolean {
	const element = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (element && "hidden" in element && element.hidden) return false;
	editor.playback.pause();
	const time = editor.playback.getCurrentTime();
	if (element && (time < element.startTime || time >= element.startTime + element.duration)) {
		editor.playback.seek({ time: element.startTime });
	}
	useFacePick.setState({ clip });
	return true;
}

const FAILURES = {
	"not-video": "reframe.followNotVideo",
	"no-media": "reframe.followNoMedia",
	outside: "reframe.followOutside",
	"no-detail": "reframe.followNoDetail",
	gone: "reframe.followGone",
	stopped: "reframe.followStopped",
} as const satisfies Record<FaceFollowFailure, string>;

/** The follow under way: Escape or the progress message's Cancel stops it (one at a time). */
let running: AbortController | null = null;

/** Over the preview while a nose is picked: one click starts the follow, Escape cancels. */
export function FacePickLayer() {
	const clip = useFacePick((state) => state.clip);
	const viewport = usePreviewViewport();
	const editor = useEditor();
	const { t } = useI18n();
	useEffect(() => {
		if (!clip) return;
		const cancel = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopImmediatePropagation();
			useFacePick.setState({ clip: null });
		};
		window.addEventListener("keydown", cancel, true);
		return () => window.removeEventListener("keydown", cancel, true);
	}, [clip]);
	if (!clip) return null;

	const follow = async (point: { x: number; y: number }) => {
		running?.abort();
		const controller = new AbortController();
		running = controller;
		// While another clip's nose is being picked, Escape cancels that pick (its own listener), not this follow.
		const stopOnEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || controller.signal.aborted || useFacePick.getState().clip) return;
			event.stopImmediatePropagation();
			controller.abort();
		};
		const cancel = { label: t("common.cancel"), onClick: () => controller.abort() };
		let id: string | number | undefined;
		try {
			window.addEventListener("keydown", stopOnEscape, true);
			id = toast.loading(t("reframe.following", { percent: 0 }), { action: cancel });
			const result = await followFace(editor, {
				clip, point, signal: controller.signal,
				onProgress: (done, total) => {
					if (!controller.signal.aborted) toast.loading(t("reframe.following", { percent: Math.round((done / total) * 100) }), { id, action: cancel });
				},
			});
			// The result takes the progress toast's place: a refused click answers in the same task, before
			// sonner has even shown the progress toast, so dismissing it here would leave it on screen.
			if (!result.ok) {
				if (result.reason === "stopped") toast.info(t(FAILURES.stopped), { id, action: undefined });
				else toast.error(t(FAILURES[result.reason]), { id, action: undefined });
				return;
			}
			toast.success(result.inWindow
				? t("reframe.followed", { keys: result.keys, zoom: result.zoom.toFixed(2) })
				: t("reframe.followedFrame", { keys: result.keys }), {
				id, action: undefined,
				// A pan or push-in made by hand is replaced by the follow's keys: said, so it is not lost unseen.
				...(result.replacedKeys > 0 && { description: t("reframe.followReplacedKeys", { count: result.replacedKeys }), duration: 6000 }),
			});
			if (result.lostShare > 0.2) toast.warning(t("reframe.followLost", { percent: Math.round(result.lostShare * 100) }));
		} catch (error) {
			toast.error(t("reframe.followNoMedia"), { id, action: undefined, description: error instanceof Error ? error.message : String(error) });
		} finally {
			window.removeEventListener("keydown", stopOnEscape, true);
			if (running === controller) running = null;
		}
	};

	return (
		<div
			role="application"
			aria-label={t("reframe.clickNose")}
			className="absolute inset-0 z-40 cursor-crosshair touch-none"
			onPointerDown={(event) => {
				if (event.button !== 0 || !event.isPrimary) return;
				event.preventDefault();
				event.stopPropagation();
				const point = viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });
				useFacePick.setState({ clip: null });
				if (point) void follow(point);
			}}
		>
			<div className="bg-popover pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border px-3 py-1.5 text-xs shadow">
				{t("reframe.clickNose")}
			</div>
		</div>
	);
}
