"use client";

// Only the moments of a recording (#1725), to judge one after another without its text: those the AI proposed and
// those the person kept.
import { type ReactNode, useRef } from "react";
import { CopyButton } from "@/agent/components/connect-ai";
import type { Moment } from "@/candidates/moments";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ClipMediaAsset } from "@/media/types";
import { formatTime } from "@/retrieval/time";
import { cn } from "@/utils/ui";
import { momentsPrompt } from "./prompt";
import { isOnTimeline, type Span } from "./use-moments";

export function MomentsList({ asset, duration, moments, used, chosen, playing, onPlay, onAdd, onDecide }: {
	asset: ClipMediaAsset; duration: number; moments: readonly Moment[]; used: readonly Span[];
	/** The moment that is selected in the recording. */
	chosen: string | null;
	playing: boolean;
	/** Selects a moment and plays it; the one that plays, pauses. */
	onPlay: (moment: Moment) => void;
	onAdd: (moments: Moment[]) => void;
	onDecide: (decision: { momentId: string; action: "reject" | "restore" | "remove" }) => void;
}) {
	const { t, locale } = useI18n();
	const project = useEditor((e) => e.project.getActiveOrNull()?.metadata ?? null);
	const list = useRef<HTMLDivElement>(null);
	const open = moments.filter(({ state }) => state !== "rejected");
	const rejected = moments.filter(({ state }) => state === "rejected");
	const kept = open.filter((moment) => moment.by === "person" && !moment.state && !isOnTimeline(used, moment));
	/** The button goes with its press: the keys stay in the list. */
	const judge = (run: () => void) => () => {
		run();
		list.current?.focus({ preventScroll: true });
	};
	const small = "h-6 px-2 text-xs pointer-coarse:h-9";

	const card = (moment: Moment, buttons: ReactNode) => (
		<li key={moment.id} data-moment={moment.id} data-chosen={moment.id === chosen || undefined} className={cn("flex flex-col gap-1 border-l-2 border-transparent p-2", moment.id === chosen && "border-primary bg-primary/10")}>
			<p className="text-xs font-medium break-words"><span className="text-muted-foreground">{t(moment.by === "agent" ? "moments.ai" : "moments.you")} · </span>{moment.title}</p>
			<p className="text-muted-foreground text-xs break-words">
				<span className="tabular-nums">{t("moments.part", { from: formatTime(Math.floor(moment.start)), to: formatTime(Math.floor(moment.end)), seconds: Math.round(moment.end - moment.start) })}</span>
				{moment.why && <> · {moment.why}</>}
			</p>
			<div className="flex flex-wrap items-center gap-1">{buttons}</div>
		</li>
	);
	const named = (label: string, { title }: Moment) => ({ "aria-label": `${label}: ${title}`, children: label });

	return (
		<div ref={list} tabIndex={-1} data-moments-list="" className="size-full overflow-y-auto outline-none">
			{open.length > 0 && (
				<ul className="divide-y">
					{open.map((moment) => card(moment, <>
						<Button variant="outline" size="sm" className={small} onClick={() => onPlay(moment)} {...named(t(playing && moment.id === chosen ? "preview.pause" : "preview.play"), moment)} />
						{isOnTimeline(used, moment)
							? <span className="text-primary px-1 text-xs">{t("moments.onTimeline")}</span>
							: <Button size="sm" className={small} data-add-moment="" onClick={judge(() => onAdd([moment]))} {...named(t("common.add"), moment)} />}
						{moment.by === "person"
							? <Button variant="ghost" size="sm" className={small} onClick={judge(() => onDecide({ momentId: moment.id, action: "remove" }))} {...named(t("moments.remove"), moment)} />
							: !moment.state && <Button variant="ghost" size="sm" className={small} onClick={judge(() => onDecide({ momentId: moment.id, action: "reject" }))} {...named(t("candidates.reject"), moment)} />}
					</>))}
				</ul>
			)}
			<div className={cn("flex flex-col items-start gap-2 p-2", open.length > 0 && "border-t")}>
				{open.length === 0 && <p className="text-muted-foreground text-sm">{t("moments.none")}</p>}
				{kept.length > 1 && <Button size="sm" className="pointer-coarse:h-9" data-add-kept="" onClick={judge(() => onAdd(kept))}>{t("moments.addKept", { count: kept.length })}</Button>}
				{project && (
					<CopyButton className="pointer-coarse:h-9" label={t("moments.askAi")} copiedLabel={t("notes.sentToAi")}
						text={momentsPrompt({ project, media: { id: asset.id, name: asset.name, duration }, moments, used, language: locale === "id" ? "Indonesian" : "English" })} />
				)}
			</div>
			{rejected.length > 0 && (
				<details className="border-t p-2 text-xs">
					<summary className="text-muted-foreground cursor-pointer">{t("candidates.rejectedCount", { count: rejected.length })}</summary>
					<ul className="mt-1 divide-y opacity-80">
						{rejected.map((moment) => card(moment, <>
							<Button variant="outline" size="sm" className={small} onClick={() => onPlay(moment)} {...named(t(playing && moment.id === chosen ? "preview.pause" : "preview.play"), moment)} />
							<Button variant="ghost" size="sm" className={small} onClick={judge(() => onDecide({ momentId: moment.id, action: "restore" }))} {...named(t("candidates.restore"), moment)} />
						</>))}
					</ul>
				</details>
			)}
		</div>
	);
}
