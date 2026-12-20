"use client";

// The source view (#1726): a recording from Media plays in the preview area, with a scrub bar, In, Out
// and Add, so only the part that is needed goes on the timeline. A 3D model is looked at there instead
// (model-view.tsx). Closing it shows the timeline again.
import { Pause, Play, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { isClipMedia, isModelFile } from "@/media/media-utils";
import type { ClipMediaAsset } from "@/media/types";
import { formatTime } from "@/retrieval/time";
import { cn } from "@/utils/ui";
import { addSourcePart, registerSourceControls, sourcePart, useSourcePlayback, useSourceView } from "@/media/source-view";
import { openFindMoments, useFindMoments } from "@/media/find-moments/store";
import { canHaveWords } from "@/media/media-words";
import { ModelView } from "./model-view";
import { useSourceFocus } from "./use-source-focus";

/** The open recording's (or 3D model's) source view over the preview, or nothing when the preview shows the timeline. */
export function SourceView() {
	const mediaId = useSourceView((state) => state.mediaId);
	const asset = useEditor((e) => (mediaId ? e.media.getAssets().filter(isClipMedia).find(({ id }) => id === mediaId) ?? null : null));
	// Its media went away (deleted, another project opened): the preview shows the timeline again.
	useEffect(() => {
		if (mediaId && !asset) useSourceView.getState().close();
	}, [mediaId, asset]);
	if (!mediaId || !asset) return null;
	if (asset.type === "image") return isModelFile(asset.file) ? <ModelView key={asset.id} asset={asset} /> : null;
	return <SourcePlayer key={asset.id} asset={asset} />;
}

function SourcePlayer({ asset }: { asset: ClipMediaAsset }) {
	const { t } = useI18n();
	const editor = useEditor();
	const video = useRef<HTMLVideoElement>(null);
	const home = useRef<HTMLElement>(null);
	const marks = useSourceView((state) => state.marks);
	const { mark, close } = useSourceView.getState();
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps);
	const frame = fps && fps.numerator > 0 ? fps.denominator / fps.numerator : 1 / 30;
	const [time, setTime] = useState(0);
	const [length, setLength] = useState(asset.duration ?? 0);
	const [playing, setPlaying] = useState(false);
	const [failed, setFailed] = useState(!asset.url);
	const [added, setAdded] = useState<{ from: number; to: number } | null>(null);
	// Its words are beside it: the part is added there, so there is one Add to understand.
	const reading = useFindMoments((state) => state.reading === asset.id);
	useEffect(() => useSourcePlayback.setState({ time, playing, failed }), [time, playing, failed]);
	useEffect(() => () => useSourcePlayback.setState({ time: 0, playing: false, failed: false }), []);

	// A part played to its end: one timer for what is left of it, set again whenever playing goes on from
	// somewhere (a seek, or after the browser waited for the file).
	const until = useRef<number | null>(null);
	const ending = useRef<ReturnType<typeof setTimeout>>(undefined);
	const stopAtEnd = useCallback(() => {
		clearTimeout(ending.current);
		const player = video.current;
		if (!player || until.current === null || player.paused) return;
		const left = until.current - player.currentTime;
		if (left > 0.01) {
			ending.current = setTimeout(stopAtEnd, (left * 1000) / (player.playbackRate || 1));
			return;
		}
		until.current = null;
		player.pause();
	}, []);
	useEffect(() => () => clearTimeout(ending.current), []);

	const go = useCallback((seconds: number) => {
		const player = video.current;
		if (!player) return;
		const to = Math.min(Math.max(0, seconds), player.duration || length || 0);
		player.currentTime = to;
		setTime(to);
	}, [length]);
	const seek = useCallback((seconds: number) => {
		until.current = null;
		go(seconds);
	}, [go]);
	const start = useCallback(() => {
		const player = video.current;
		if (player && !failed && player.paused) void player.play().catch(() => {});
	}, [failed]);
	const play = useCallback(() => {
		until.current = null;
		start();
	}, [start]);
	const playRange = useCallback((from: number, to: number) => {
		go(from);
		until.current = to;
		start();
		stopAtEnd();
	}, [go, start, stopAtEnd]);
	const pause = useCallback(() => video.current?.pause(), []);
	const toggle = useCallback(() => {
		if (video.current?.paused) play();
		else pause();
	}, [play, pause]);
	const readLength = (player: HTMLVideoElement) => {
		// A recorded WebM can report an endless length until the browser has read further into it.
		if (Number.isFinite(player.duration) && player.duration > 0) setLength(player.duration);
	};

	useSourceFocus(home);
	useEffect(() => {
		registerSourceControls({
			toggle,
			play,
			pause,
			time: () => video.current?.currentTime ?? 0,
			seek,
			step: (seconds) => seek((video.current?.currentTime ?? 0) + seconds),
			frame: () => frame,
			playRange,
		});
		return () => registerSourceControls(null);
	}, [toggle, play, pause, seek, frame, playRange]);

	const part = sourcePart({ duration: length, marks });
	const marked = marks.in !== null || marks.out !== null;
	const add = () => {
		video.current?.pause();
		const done = addSourcePart(editor, asset, length);
		if (!done) return;
		setAdded(done);
		// Ready for the next part.
		mark("in", null);
		mark("out", null);
	};
	const percent = (seconds: number) => (length > 0 ? (seconds / length) * 100 : 0);

	return (
		<section
			ref={home}
			tabIndex={-1}
			aria-label={t("sourceView.label", { name: asset.name })}
			data-source-view=""
			className="bg-background absolute inset-0 z-30 flex flex-col outline-none"
		>
			<header className="flex items-center gap-2 border-b px-3 py-1.5">
				<h2 className="min-w-0 truncate text-sm font-medium">{asset.name}</h2>
				<span className="text-muted-foreground shrink-0 text-xs">{t("assets.choosePart")}</span>
				{!reading && canHaveWords(asset) && (
					<Button variant="outline" size="sm" className="ml-auto h-7 shrink-0 text-xs" data-find-moments="" onClick={() => {
						const projectId = editor.project.getActiveOrNull()?.metadata.id;
						if (projectId) openFindMoments({ projectId, mediaId: asset.id });
					}}>
						{t("moments.title")}
					</Button>
				)}
				<Button variant="ghost" size="icon" className={cn("size-7 shrink-0", (reading || !canHaveWords(asset)) && "ml-auto")} aria-label={t("sourceView.close")} title={t("sourceView.close")} onClick={close}>
					<X className="size-4" />
				</Button>
			</header>
			<div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
				{failed ? (
					<p className="max-w-xs p-4 text-center text-sm text-white/80">{t("sourceView.cannotPlay")}</p>
				) : (
					// A click plays or pauses, as Space does; the buttons below do it for the keyboard.
					<video
						ref={video}
						src={asset.url}
						preload="metadata"
						playsInline
						className="size-full object-contain"
						onClick={toggle}
						onLoadedMetadata={(event) => readLength(event.currentTarget)}
						onDurationChange={(event) => readLength(event.currentTarget)}
						onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
						onPlay={() => setPlaying(true)}
						onPlaying={stopAtEnd}
						onSeeked={stopAtEnd}
						onWaiting={() => clearTimeout(ending.current)}
						onPause={() => {
							clearTimeout(ending.current);
							setPlaying(false);
						}}
						onError={() => setFailed(true)}
					/>
				)}
			</div>
			<div className="flex flex-col gap-2 border-t p-3">
				<div className="flex flex-col gap-1">
					<Slider
						min={0}
						max={Math.max(length, frame)}
						step={frame}
						value={[Math.min(time, length)]}
						onValueChange={([seconds]) => seek(seconds)}
						disabled={failed}
						aria-label={t("sourceView.position")}
						valueText={`${formatTime(time)} / ${formatTime(length)}`}
					/>
					{/* The marked part, under the scrub bar so its thumb and track never cover it. */}
					<div aria-hidden="true" className="bg-muted relative h-1 rounded-full">
						{marked && part.to > part.from && (
							<div
								data-source-part=""
								className="bg-primary absolute inset-y-0 rounded-full"
								style={{ left: `${percent(part.from)}%`, width: `${percent(part.to - part.from)}%` }}
							/>
						)}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Button variant="outline" size="icon" className="size-8" disabled={failed} aria-label={t(playing ? "preview.pause" : "preview.play")} onClick={toggle}>
						{playing ? <Pause className="size-4" /> : <Play className="size-4" />}
					</Button>
					<span className="text-muted-foreground text-xs tabular-nums">{`${formatTime(time)} / ${formatTime(length)}`}</span>
					<div className="ml-auto flex flex-wrap gap-2">
						<Button variant="outline" size="sm" disabled={failed} data-mark="in" title={t("sourceView.markIn")} onClick={() => mark("in", video.current?.currentTime ?? time)}>
							{marks.in === null ? t("sourceView.in") : t("sourceView.inAt", { time: formatTime(marks.in) })}
						</Button>
						<Button variant="outline" size="sm" disabled={failed} data-mark="out" title={t("sourceView.markOut")} onClick={() => mark("out", video.current?.currentTime ?? time)}>
							{marks.out === null ? t("sourceView.out") : t("sourceView.outAt", { time: formatTime(marks.out) })}
						</Button>
						{!reading && (
							<Button size="sm" data-add-part="" disabled={!(part.to > part.from)} onClick={add}>
								{t(marked ? "sourceView.addPart" : "sourceView.addWhole")}
							</Button>
						)}
					</div>
				</div>
				{!reading && (
					<p role="status" className="text-muted-foreground text-xs">
						{added
							? t("sourceView.added", { from: formatTime(added.from), to: formatTime(added.to) })
							: t("sourceView.hint")}
					</p>
				)}
			</div>
		</section>
	);
}
