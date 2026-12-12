"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { CopyButton, notesPrompt, startPrompt } from "@/agent/components/connect-ai";
import { useEditor } from "@/editor/use-editor";
import { useRootBookmarks, useSceneBookmarks } from "@/timeline/bookmarks/components/notes-list";
import { notesToHandOff } from "@/timeline/bookmarks/open-notes";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { cn } from "@/utils/ui";
import { claimKeepalive } from "@/utils/keepalive";
import { type Brief, type BriefSource, type SourceKind, MAX_SOURCES, afterSave, emptyBrief, newSourceId } from "../brief";

const KIND_LABELS: Record<SourceKind, StaticMessageKey> = {
	link: "brief.kindLink", file: "brief.kindFile", document: "brief.kindDocument", note: "brief.kindNote",
};
const ADDABLE: SourceKind[] = ["link", "file", "document", "note"];
const SAVE_DELAY_MS = 800;

/**
 * The project's Brief: what the person wants to make, and its sources. Saved a moment after each
 * change; read again when the person comes back to the editor, so what their AI added shows up.
 */
export function BriefView() {
	const { t } = useI18n();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const projectName = useEditor((e) => e.project.getActiveOrNull()?.metadata.name ?? "");
	const bookmarks = useSceneBookmarks();
	// The person's open notes and the reviews they rejected: both wait for the AI app. Inside a compound
	// clip the root timeline's notes count too, as in the notes list (agent reviews live there).
	const root = useRootBookmarks();
	const handOff = useMemo(() => notesToHandOff([...bookmarks, ...root.bookmarks]), [bookmarks, root.bookmarks]);
	const openNotes = handOff.open + handOff.rejected;
	const [showRemark, setShowRemark] = useState(false);
	const media = useEditor((e) => e.media.getAssets());
	const [brief, setBrief] = useState<Brief>(emptyBrief);
	const [loaded, setLoaded] = useState(false);
	const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
	const [kind, setKind] = useState<SourceKind>("link");
	const [value, setValue] = useState("");
	const [note, setNote] = useState("");
	/** The Brief as last stored (its updatedAt is the base of the next save). */
	const stored = useRef<Brief>(emptyBrief());
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	/** Changes not saved yet: a reload from the server waits for them. */
	const dirty = useRef(false);
	/** Counts changes, so a save that comes back knows whether the person changed more meanwhile. */
	const edits = useRef(0);
	/** The Brief a pending save would send (sent at once when the tab closes). */
	const pending = useRef<Brief | null>(null);
	/** The stored goal the person's goal text started from: a goal changed elsewhere since is not overwritten. */
	const goalBase = useRef<string | null>(null);
	/** A goal saved elsewhere (another tab, a file edit) while the person typed theirs; null when none. */
	const [otherGoal, setOtherGoal] = useState<string | null>(null);

	const load = useCallback(async () => {
		if (!projectId || dirty.current) return;
		const response = await fetch(`/api/agent/brief?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" }).catch(() => null);
		const next = response?.ok ? (await response.json()) as Brief : null;
		if (next && !dirty.current) {
			stored.current = next;
			goalBase.current = next.goal;
			setBrief(next);
		}
		setLoaded(true);
	}, [projectId]);

	useEffect(() => {
		void load();
		window.addEventListener("focus", load);
		return () => window.removeEventListener("focus", load);
	}, [load]);

	const save = useCallback(async (next: Brief, closing = false) => {
		if (!projectId) return;
		pending.current = null;
		const version = edits.current;
		if (!closing) setStatus("saving");
		try {
			const body = JSON.stringify({ goal: next.goal, sources: next.sources, base: stored.current.updatedAt, baseGoal: goalBase.current });
			// Closing: in a request that outlives the page, when it fits beside the others in flight.
			const release = closing ? claimKeepalive(body) : null;
			let response: Response;
			try {
				response = await fetch(`/api/agent/brief?projectId=${encodeURIComponent(projectId)}`, {
					method: "POST", headers: { "Content-Type": "application/json" }, keepalive: release !== null, body,
				});
			} finally {
				release?.();
			}
			if (!response.ok) throw new Error(String(response.status));
			const { goalConflict, ...merged } = (await response.json()) as Brief & { goalConflict?: boolean };
			stored.current = merged;
			if (closing) return;
			// The goal changed elsewhere too: it stays stored, the person's text stays here, and they pick.
			if (goalConflict) setOtherGoal(merged.goal);
			else {
				goalBase.current = merged.goal;
				setOtherGoal(null);
				if (edits.current === version) dirty.current = false;
			}
			// Typing that went on meanwhile stays; sources the agent added come in.
			setBrief((current) => ({
				...merged,
				goal: !goalConflict && current.goal === next.goal ? merged.goal : current.goal,
				sources: afterSave(current.sources, next.sources, merged.sources),
			}));
			setStatus("saved");
		} catch {
			if (closing) return;
			// Tried again with the next change, or when the tab closes.
			pending.current ??= next;
			setStatus("failed");
		}
	}, [projectId]);

	const change = (next: Brief) => {
		setBrief(next);
		dirty.current = true;
		edits.current += 1;
		pending.current = next;
		clearTimeout(timer.current);
		timer.current = setTimeout(() => void save(next), SAVE_DELAY_MS);
	};
	// Leaving the tab or the page right after typing still saves it.
	useEffect(() => {
		const flush = () => {
			clearTimeout(timer.current);
			if (pending.current) void save(pending.current, true);
		};
		// Alt-tabbing to the AI app (the window loses focus) saves at once, so it reads the latest Brief.
		const saveNow = () => {
			clearTimeout(timer.current);
			if (pending.current) void save(pending.current);
		};
		window.addEventListener("pagehide", flush);
		window.addEventListener("blur", saveNow);
		return () => {
			window.removeEventListener("pagehide", flush);
			window.removeEventListener("blur", saveNow);
			flush();
		};
	}, [save]);

	const takeOtherGoal = () => {
		if (otherGoal === null) return;
		goalBase.current = otherGoal;
		setOtherGoal(null);
		dirty.current = false;
		setBrief((current) => ({ ...current, goal: otherGoal }));
	};
	const keepMyGoal = () => {
		if (otherGoal === null) return;
		goalBase.current = otherGoal;
		setOtherGoal(null);
		clearTimeout(timer.current);
		void save(brief);
	};

	const chooseKind = (next: SourceKind) => {
		setKind(next);
		setValue("");
	};

	// The Brief takes new sources up to MAX_SOURCES (it can hold a few more after a save that raced the AI).
	const full = brief.sources.length >= MAX_SOURCES;
	const add = () => {
		if (!value.trim() || full) return;
		const source: BriefSource = { id: newSourceId(), kind, value: value.trim(), ...(note.trim() && { note: note.trim() }), by: "person", addedAt: "" };
		change({ ...brief, sources: [...brief.sources, source] });
		setValue("");
		setNote("");
		setShowRemark(false);
	};

	if (!projectId) return null;
	return (
		<div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
			<div className="flex flex-col gap-1">
				<label htmlFor="brief-goal" className="text-sm font-medium">{t("brief.goal")}</label>
				{/* Four rows, growing with the text (up to a point) so the sources stay in view. */}
				<Textarea
					id="brief-goal"
					value={brief.goal}
					placeholder={t("brief.goalPlaceholder")}
					rows={4}
					className="field-sizing-content max-h-72 min-h-24"
					disabled={!loaded}
					onChange={(event) => change({ ...brief, goal: event.target.value })}
				/>
				{otherGoal !== null ? (
					<div role="alert" className="flex flex-col gap-1.5 rounded-md border p-2 text-xs">
						<p>{t("brief.goalChanged")}</p>
						<p className="text-muted-foreground line-clamp-4 whitespace-pre-wrap">{otherGoal || t("brief.goalEmpty")}</p>
						<div className="flex flex-wrap gap-1.5">
							<Button type="button" size="sm" variant="outline" className="h-7" onClick={takeOtherGoal}>{t("brief.takeOtherGoal")}</Button>
							<Button type="button" size="sm" variant="outline" className="h-7" onClick={keepMyGoal}>{t("brief.keepMyGoal")}</Button>
						</div>
					</div>
				) : (
					<p role="status" className="text-muted-foreground text-xs">
						{status === "saving" ? t("brief.saving") : status === "saved" ? t("brief.saved") : status === "failed" ? t("brief.saveFailed") : t("brief.readByAi")}
					</p>
				)}
				{/* The handoff: paste this into the AI app (the Brief is saved when the window loses focus). */}
				<div className="flex flex-wrap gap-1.5 pt-1">
					<CopyButton text={startPrompt({ id: projectId, name: projectName })} label={t("brief.copyPrompt")} />
					{openNotes > 0 && <CopyButton text={notesPrompt({ id: projectId, name: projectName }, handOff.open, handOff.rejected)} label={t("brief.copyNotesPrompt", { count: openNotes })} />}
				</div>
			</div>
			<div className="flex flex-col gap-2">
				<h3 className="text-sm font-medium">{t("brief.sources")}</h3>
				{brief.sources.length === 0 && <p className="text-muted-foreground text-sm">{t("brief.noSources")}</p>}
				<ul className="flex flex-col gap-2" aria-label={t("brief.sources")}>
					{brief.sources.map((source, index) => (
						<li key={source.id || `new-${index}`} className="bg-muted/40 flex items-start gap-2 rounded border p-2 text-sm">
							<div className="flex min-w-0 flex-1 flex-col gap-0.5">
								<p className="text-muted-foreground text-xs">
									{t(KIND_LABELS[source.kind])}
									{source.by === "agent" && <span className="bg-primary/15 text-primary ml-2 rounded px-1">{t("brief.byAgent")}</span>}
								</p>
								{source.kind === "link" && /^https?:\/\//.test(source.value)
									? <a href={source.value} target="_blank" rel="noreferrer" className="text-primary truncate underline underline-offset-2">{source.value}</a>
									: <p className="line-clamp-4 whitespace-pre-wrap break-words">{source.value}</p>}
								{source.note && <p className="text-muted-foreground text-xs">{source.note}</p>}
							</div>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 shrink-0 px-2"
								aria-label={t("brief.remove")}
								onClick={() => change({ ...brief, sources: brief.sources.filter((_, i) => i !== index) })}
							>
								×
							</Button>
						</li>
					))}
				</ul>
				<div className="flex flex-col gap-2 rounded border p-2">
					<div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t("brief.addKind")}>
						{ADDABLE.map((entry) => (
							<Button key={entry} type="button" role="radio" aria-checked={kind === entry} variant={kind === entry ? "secondary" : "ghost"} size="sm" className="h-7" onClick={() => chooseKind(entry)}>
								{t(KIND_LABELS[entry])}
							</Button>
						))}
					</div>
					{/* The value and Add on one row; a remark only when asked for. */}
					<div className={cn("flex gap-2", kind === "document" ? "items-end" : "items-center")}>
						<div className="min-w-0 flex-1">
							{kind === "file"
								? media.length === 0
									? <p className="text-muted-foreground text-sm">{t("brief.noMedia")}</p>
									: (
										<select
											aria-label={t("brief.kindFile")}
											className="bg-background h-8 w-full rounded border px-2 text-sm"
											value={value}
											onChange={(event) => setValue(event.target.value)}
										>
											<option value="">{t("brief.chooseFile")}</option>
											{media.filter((asset, index, all) => all.findIndex((other) => other.name === asset.name) === index).map((asset) => (
												<option key={asset.id} value={asset.name}>{asset.name}</option>
											))}
										</select>
									)
								: kind === "document"
								? <Textarea value={value} rows={3} placeholder={t("brief.documentPlaceholder")} onChange={(event) => setValue(event.target.value)} aria-label={t("brief.kindDocument")} />
								: <Input value={value} placeholder={kind === "link" ? "https://…" : t("brief.notePlaceholder")} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(); }} aria-label={t(KIND_LABELS[kind])} />}
						</div>
						<Button type="button" size="sm" className="h-8 shrink-0" disabled={!value.trim() || full} onClick={add}>{t("brief.add")}</Button>
					</div>
					{full && <p className="text-muted-foreground text-xs" role="status">{t("brief.full")}</p>}
					{showRemark || note
						? <Input value={note} autoFocus={showRemark && !note} placeholder={t("brief.remarkPlaceholder")} onChange={(event) => setNote(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(); }} aria-label={t("brief.remark")} />
						: <Button type="button" variant="link" size="sm" className="text-muted-foreground h-6 self-start px-0 text-xs" onClick={() => setShowRemark(true)}>{t("brief.addRemark")}</Button>}
				</div>
			</div>
		</div>
	);
}
