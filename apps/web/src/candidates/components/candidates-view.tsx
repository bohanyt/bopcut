"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { dismissToast } from "@/utils/toast";
import { Button } from "@/components/ui/button";
import { CopyButton, candidatesPrompt } from "@/agent/components/connect-ai";
import { useEditor } from "@/editor/use-editor";
import { EditorCore } from "@/core";
import { useI18n } from "@/i18n/provider";
import { localizeErrorDetail } from "@/i18n/error-details";
import { cn } from "@/utils/ui";
import { pickCandidate, PickError } from "@/editing/pick-candidate";
import { type Candidate, type CandidateAction, type CandidateGoal, type Candidates, candidateSeconds, clock, emptyCandidates } from "../candidates";
import { placedCandidate } from "../place";
import { candidatesListOpened, noteCandidates } from "@/candidates/waiting";

const fileUrl = (path: string) => `/api/agent/file?p=${encodeURIComponent(path)}`;

/**
 * Footage the agent found per moment (#13): the person picks a card, which places it at the moment's time
 * (or swaps the earlier pick), or rejects cards so the agent proposes better ones. Read when the tab opens
 * and when the window gets focus again, as the Brief is.
 */
export function CandidatesView() {
	const { t } = useI18n();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const projectName = useEditor((e) => e.project.getActiveOrNull()?.metadata.name ?? "");
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null);
	const media = useEditor((e) => e.media.getAssets());
	const [candidates, setCandidates] = useState<Candidates>(emptyCandidates);
	const [loaded, setLoaded] = useState(false);
	// The list last read: the badge counts only what was read for the project open now.
	const [readFrom, setReadFrom] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const url = projectId && `/api/agent/candidates?projectId=${encodeURIComponent(projectId)}`;
	// A read that answers after another project opened is dropped.
	const load = useCallback(async (live: () => boolean) => {
		if (!url) return;
		const response = await fetch(url, { cache: "no-store" }).catch(() => null);
		const read = response?.ok ? await response.json().catch(() => null) as Candidates | null : null;
		if (!live()) return;
		if (read) {
			setCandidates(read);
			setReadFrom(url);
		}
		setLoaded(true);
	}, [url]);
	useEffect(() => {
		let live = true;
		const again = () => void load(() => live);
		const closed = candidatesListOpened();
		setCandidates(emptyCandidates());
		setLoaded(false);
		again();
		window.addEventListener("focus", again);
		return () => {
			live = false;
			closed();
			window.removeEventListener("focus", again);
		};
	}, [load]);
	// The rail's badge counts what this list shows.
	useEffect(() => {
		if (projectId && url && readFrom === url) noteCandidates(projectId, candidates);
	}, [projectId, url, readFrom, candidates]);

	const decide = async (goal: CandidateGoal, candidate: Candidate, action: CandidateAction) => {
		if (!url) return false;
		const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ goalId: goal.goalId, candidateId: candidate.id, action }) }).catch(() => null);
		if (!response?.ok) return false;
		setCandidates(await response.json() as Candidates);
		return true;
	};

	const pick = async (goal: CandidateGoal, candidate: Candidate) => {
		setBusy(candidate.id);
		const id = toast.loading(t("candidates.picking", { name: candidate.title }));
		try {
			const { swapped } = await pickCandidate({ editor: EditorCore.getInstance(), goal, candidate });
			toast.success(t(swapped ? "candidates.swapped" : "candidates.picked", { name: candidate.title, time: clock(goal.target.start) }), { id, duration: 5000 });
			if (!await decide(goal, candidate, "pick")) toast.warning(t("candidates.saveFailed"), { duration: 6000 });
		} catch (error) {
			if (EditorCore.getInstance().project.getSessionSignal().aborted) return dismissToast(id);
			const reason = error instanceof PickError ? t(`candidates.${error.reason}`) : localizeErrorDetail(error instanceof Error ? error.message : String(error), t);
			toast.error(t("candidates.failed"), { id, duration: 10_000, description: reason });
		} finally {
			setBusy(null);
		}
	};

	const mark = async (goal: CandidateGoal, candidate: Candidate, action: "reject" | "restore") => {
		setBusy(candidate.id);
		if (!await decide(goal, candidate, action)) toast.error(t("candidates.saveFailed"), { duration: 6000 });
		setBusy(null);
	};

	const goals = useMemo(() => [...candidates.goals].sort((a, b) => a.target.start - b.target.start), [candidates.goals]);
	if (!projectId) return null;
	return (
		<div className="flex h-full flex-col gap-3 overflow-y-auto p-3" data-candidates>
			<div className="flex flex-col gap-2">
				<p className="text-muted-foreground text-xs">{t("candidates.intro")}</p>
				<CopyButton text={candidatesPrompt({ id: projectId, name: projectName })} label={t("candidates.copyPrompt")} className="self-start" />
			</div>
			{loaded && goals.length === 0 && <p className="text-muted-foreground text-sm">{t("candidates.empty")}</p>}
			{goals.map((goal) => {
				const placed = tracks ? placedCandidate({ goal, tracks, media }) : null;
				const open = goal.candidates.filter((candidate) => !candidate.rejected);
				const rejected = goal.candidates.filter((candidate) => candidate.rejected);
				return (
					<section key={goal.goalId} className="flex flex-col gap-2" data-goal={goal.goalId}>
						<header className="flex items-baseline justify-between gap-2">
							<h3 className="truncate text-sm font-medium" title={goal.label}>{goal.label}</h3>
							<span className="text-muted-foreground shrink-0 text-xs tabular-nums">{t("candidates.at", { time: clock(goal.target.start) })}</span>
						</header>
						<div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
							{open.map((candidate) => (
								<CandidateCard key={candidate.id} goal={goal} candidate={candidate} placed={placed === candidate.id} busy={busy !== null}
									onPick={() => void pick(goal, candidate)} onMark={() => void mark(goal, candidate, "reject")} />
							))}
						</div>
						{rejected.length > 0 && (
							<details className="text-xs">
								<summary className="text-muted-foreground cursor-pointer">{t("candidates.rejectedCount", { count: rejected.length })}</summary>
								<div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 opacity-70">
									{rejected.map((candidate) => (
										<CandidateCard key={candidate.id} goal={goal} candidate={candidate} placed={placed === candidate.id} busy={busy !== null}
											onPick={() => void pick(goal, candidate)} onMark={() => void mark(goal, candidate, "restore")} />
									))}
								</div>
							</details>
						)}
					</section>
				);
			})}
		</div>
	);
}

function CandidateCard({ goal, candidate, placed, busy, onPick, onMark }: {
	goal: CandidateGoal; candidate: Candidate; placed: boolean; busy: boolean; onPick: () => void; onMark: () => void;
}) {
	const { t } = useI18n();
	const seconds = candidateSeconds(candidate, goal.target);
	const range = candidate.type === "image" ? null : `${clock(candidate.start ?? 0)}${candidate.end !== undefined ? `–${clock(candidate.end)}` : ""}`;
	return (
		<article className={cn("bg-card flex min-w-0 flex-col overflow-hidden rounded-md border", placed && "border-primary")}
			data-candidate={candidate.id} data-placed={placed || undefined}>
			<Preview candidate={candidate} />
			<div className="flex min-w-0 flex-1 flex-col gap-1 p-2">
				<p className="truncate text-xs font-medium" title={candidate.title}>{candidate.title}</p>
				{candidate.why && <p className="text-muted-foreground line-clamp-3 text-[11px]" title={candidate.why}>{candidate.why}</p>}
				<p className="text-muted-foreground truncate text-[11px] tabular-nums" title={candidate.path}>
					{[range, seconds !== null && `${Math.round(seconds * 10) / 10} s`, candidate.path.split("/").pop()].filter(Boolean).join(" · ")}
				</p>
				<div className="mt-auto flex gap-1 pt-1">
					{placed
						? <span className="text-primary flex-1 text-[11px] font-medium leading-6">{t("candidates.placed")}</span>
						: <Button size="sm" className="h-6 flex-1 px-2 text-[11px]" disabled={busy} onClick={onPick}>{t("candidates.pick")}</Button>}
					<Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={busy} onClick={onMark}>
						{t(candidate.rejected ? "candidates.restore" : "candidates.reject")}
					</Button>
				</div>
			</div>
		</article>
	);
}

/** A still for images, the opening frame for clips (played on demand), a player for sounds. */
function Preview({ candidate }: { candidate: Candidate }) {
	const src = fileUrl(candidate.path);
	if (candidate.type === "audio") return <audio className="w-full" controls preload="none" src={src} />;
	if (candidate.type === "image") return <img className="bg-muted aspect-video w-full object-contain" src={src} alt="" loading="lazy" />;
	const media = `${src}#t=${candidate.start ?? 0}${candidate.end !== undefined ? `,${candidate.end}` : ""}`;
	return <video className="bg-muted aspect-video w-full object-contain" src={media} controls muted preload="metadata" playsInline />;
}
