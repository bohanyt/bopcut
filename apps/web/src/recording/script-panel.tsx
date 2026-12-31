"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Copy, Minus, Pause, Play, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { DockPlace } from "@/components/editor/dock";
import { usePanelStore } from "@/editor/panel-store";
import { panelsIn } from "@/editor/panel-tree";
import { useEditor } from "@/editor/use-editor";
import { useResizeObserver } from "@/hooks/use-resize-observer";
import { useI18n } from "@/i18n/provider";
import { duplicateCodes, scriptLines, type ScriptLine } from "@/agent/script-lines";
import { startPrompt } from "@/agent/components/connect-ai";
import { AI_PRESENCE_EVENT, type AiActivity } from "@/agent/use-ai-presence";
import { usePreviewSize } from "@/preview/components/render-tree-controller";
import { ScriptRecordControls } from "./voice-over-control";
import { offerNewVoice } from "@/revoice/new-voice";
import { cn } from "@/utils/ui";
import { scriptGoesBeside, SCRIPT_SHARE } from "./script-place";
import { setScriptEdit, useScriptEdits, useScriptPanel } from "./script-store";

export { useScriptPanel };

const scriptUrl = (projectId: string) => `/api/agent/script?projectId=${encodeURIComponent(projectId)}`;

/**
 * The project's script while `enabled`: read when the panel opens, when the window gets focus again
 * (the person comes back from their AI app, which may have rewritten it), when live sync says the AI
 * saved it (MCP set_script), and on `refresh`. No timer: an open panel asks nothing while nobody
 * switches windows. Unchanged answers are empty (ETag).
 */
export function useProjectScript(projectId: string | null, enabled: boolean) {
	// `version` is the ETag of `text`: an edit started from it is saved only while it is still current.
	const [state, setState] = useState<{ text: string | null; version: string | null; loaded: boolean; failed: boolean }>({ text: null, version: null, loaded: false, failed: false });
	const etag = useRef<string | null>(null);
	const reader = useRef<(() => Promise<void>) | null>(null);
	useEffect(() => {
		etag.current = null;
		setState({ text: null, version: null, loaded: false, failed: false });
		if (!projectId || !enabled) return;
		const controller = new AbortController();
		let reading: Promise<void> | null = null;
		const read = () => reading ??= (async () => {
			try {
				const response = await fetch(scriptUrl(projectId), {
					signal: controller.signal, cache: "no-store",
					headers: etag.current ? { "If-None-Match": etag.current } : {},
				});
				if (response.status === 304) setState((previous) => (previous.failed ? { ...previous, failed: false } : previous));
				else {
					if (!response.ok) throw new Error(String(response.status));
					const { text } = (await response.json()) as { text: string | null };
					etag.current = response.headers.get("etag");
					setState({ text, version: etag.current, loaded: true, failed: false });
				}
			} catch {
				if (controller.signal.aborted) return;
				setState((previous) => ({ ...previous, loaded: true, failed: true }));
			} finally {
				reading = null;
			}
		})();
		reader.current = read;
		const onFocus = () => void read();
		const onVisible = () => { if (document.visibilityState === "visible") void read(); };
		// Pushed after the script is written, so the editor beside the AI app shows it at once.
		const onAiSaved = (event: Event) => {
			const detail = (event as CustomEvent<{ projectId: string; activity: AiActivity }>).detail;
			if (detail?.projectId === projectId && detail.activity?.tool === "set_script" && detail.activity.outcome === "applied") void read();
		};
		void read();
		window.addEventListener("focus", onFocus);
		document.addEventListener("visibilitychange", onVisible);
		window.addEventListener(AI_PRESENCE_EVENT, onAiSaved);
		return () => {
			controller.abort();
			reader.current = null;
			window.removeEventListener("focus", onFocus);
			document.removeEventListener("visibilitychange", onVisible);
			window.removeEventListener(AI_PRESENCE_EVENT, onAiSaved);
		};
	}, [projectId, enabled]);
	const refresh = useCallback(async () => { await reader.current?.(); }, []);
	/**
	 * Saves `text`. With `base` (the version the edit started from), a script the AI changed since then
	 * is kept: "conflict", and the panel shows the new one.
	 */
	const save = useCallback(async (text: string, base: string | null = null): Promise<"saved" | "conflict" | "failed"> => {
		if (!projectId) return "failed";
		const headers: Record<string, string> = { "Content-Type": "text/plain; charset=utf-8" };
		if (base) headers["If-Match"] = base;
		const response = await fetch(scriptUrl(projectId), { method: "POST", headers, body: text }).catch(() => null);
		if (response?.status === 412) {
			const current = (await response.json().catch(() => null)) as { text?: string | null } | null;
			if (current && current.text !== undefined) {
				etag.current = response.headers.get("etag");
				setState({ text: current.text, version: etag.current, loaded: true, failed: false });
				return "conflict";
			}
		}
		if (!response?.ok) return "failed";
		etag.current = response.headers.get("etag");
		setState({ text, version: etag.current, loaded: true, failed: false });
		return "saved";
	}, [projectId]);
	return { ...state, save, refresh };
}

/** The project whose script is open, or null while the Script panel is closed. */
export function useOpenScript(): string | null {
	const open = useScriptPanel((state) => state.open);
	const projectId = useEditor((editor) => editor.project.getActiveOrNull()?.metadata.id ?? null);
	return open ? projectId : null;
}

/**
 * The preview, with the Script panel docked above or beside it while it is open (whichever leaves the
 * picture larger), so the person reads the line and sees the picture at once. The preview stays
 * mounted when the panel opens, closes or changes sides. With `isMovable` both have a grip, and once
 * the Script panel has a place of its own in the editor it is drawn there instead.
 */
export function PreviewWithScript({ preview, scriptShare = SCRIPT_SHARE, isMovable = false }: { preview: ReactNode; scriptShare?: number; isMovable?: boolean }) {
	const { t } = useI18n();
	const projectId = useOpenScript();
	const isApart = usePanelStore(({ dock }) => dock !== null && panelsIn(dock).includes("script")) && isMovable;
	const shown = projectId !== null && !isApart;
	const script = shown && <ScriptPanel projectId={projectId} />;
	const area = useRef<HTMLDivElement>(null);
	const { width, height } = usePreviewSize();
	const [beside, setBeside] = useState(false);
	const place = useCallback(({ contentRect }: Pick<ResizeObserverEntry, "contentRect">) => {
		setBeside(scriptGoesBeside({ area: contentRect, canvas: { width, height }, scriptShare }));
	}, [width, height, scriptShare]);
	useResizeObserver({ ref: area, onResize: place });
	return (
		<div ref={area} className="size-full">
			<ResizablePanelGroup direction={beside ? "horizontal" : "vertical"} className="gap-[0.18rem]">
				{shown && (
					<ResizablePanel id="script" order={1} defaultSize={scriptShare} minSize={20} maxSize={70} className="min-h-0 min-w-0">
						{isMovable ? <DockPlace panel="script">{script}</DockPlace> : script}
					</ResizablePanel>
				)}
				{shown && <ResizableHandle withHandle aria-label={t("script.resize")} />}
				<ResizablePanel id="preview" order={2} defaultSize={shown ? 100 - scriptShare : 100} minSize={30} className="min-h-0 min-w-0">
					{isMovable ? <DockPlace panel="preview">{preview}</DockPlace> : preview}
				</ResizablePanel>
			</ResizablePanelGroup>
		</div>
	);
}

/** Scrolls the list so that a line is in its middle, or starts at the top when it is taller than the list. */
function centerLine(list: HTMLElement, line: number) {
	const item = list.querySelector<HTMLElement>(`[data-line="${line}"]`);
	if (!item) return;
	const box = list.getBoundingClientRect();
	const at = item.getBoundingClientRect();
	list.scrollTop += at.top - box.top - Math.max(0, list.clientHeight - at.height) / 2;
}

export function ScriptPanel({ projectId }: { projectId: string }) {
	const { t } = useI18n();
	const projectName = useEditor((editor) => editor.project.getActiveOrNull()?.metadata.name ?? "");
	const { text, version, loaded, failed, save, refresh } = useProjectScript(projectId, true);
	const [copied, setCopied] = useState(false);
	const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(copiedTimer.current), []);
	const { current, speed, size, shows } = useScriptPanel();
	const lines = useMemo(() => (text ? scriptLines(text) : []), [text]);
	const edit = useScriptEdits((edits) => edits[projectId]);
	const editing = edit?.text ?? null;
	const stopEditing = () => setScriptEdit(projectId, null);
	// The script version the edit started from. When the AI saves another one meanwhile (seen on
	// returning to the window, or when Save is refused), the panel says so before anything is lost.
	const editBase = edit?.base ?? null;
	const startEditing = (value: string) => setScriptEdit(projectId, { text: value, from: value, base: version });
	const changedMeanwhile = editing !== null && editBase !== null && version !== null && version !== editBase;
	// Takes and assemble go by the codes: a code used twice is shown (in the stored script) and not saved (in an edit).
	const repeated = useMemo(() => duplicateCodes(lines), [lines]);
	const editRepeated = useMemo(() => (editing ? duplicateCodes(scriptLines(editing)) : []), [editing]);
	const [scrolling, setScrolling] = useState(false);
	const [saveFailed, setSaveFailed] = useState(false);
	const list = useRef<HTMLOListElement>(null);
	const line = Math.min(current, Math.max(0, lines.length - 1));
	const go = useCallback((index: number) => useScriptPanel.setState({ current: Math.max(0, Math.min(lines.length - 1, index)) }), [lines.length]);

	// The code of the line on screen names a take recorded now (see voice-over.ts).
	useEffect(() => {
		useScriptPanel.setState({ currentCode: lines[line]?.code ?? null });
	}, [line, lines]);

	// Once the whole script is read, what was made before the voice can follow it.
	const editor = useEditor();
	const last = line === lines.length - 1;
	useEffect(() => {
		const { voiceOver } = editor;
		let was = voiceOver.getSnapshot().phase;
		const off = voiceOver.subscribe(() => {
			const { phase } = voiceOver.getSnapshot();
			if (was === "review" && phase === "idle") offerNewVoice({ editor, script: lines, last, t });
			was = phase;
		});
		return () => { off(); };
	}, [editor, last, lines, t]);

	// The line being read stays in the middle while the person steps through the script, or starts at
	// the top when it is taller than the list. Only the list scrolls (scrollIntoView would also scroll
	// the docked panel and hide its header).
	useEffect(() => {
		const element = list.current;
		if (scrolling || !element) return;
		const center = () => centerLine(element, line);
		center();
		// Also when the panel gets another size: its lines break elsewhere, and the one being read would be gone.
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(center);
		observer.observe(element);
		return () => observer.disconnect();
	// biome-ignore lint/correctness/useExhaustiveDependencies: larger letters move the lines, and after an edit the list is a new one
	}, [line, scrolling, lines, size, editing === null]);

	// A take started over begins at its first line again, also while the text scrolls by itself.
	useEffect(() => {
		if (shows && list.current) centerLine(list.current, useScriptPanel.getState().current);
	}, [shows]);

	// Scrolling by itself: the text moves up at `speed` pixels a second, and the line at the middle is the current one.
	useEffect(() => {
		if (!scrolling) return;
		let frame = 0;
		let last = performance.now();
		const step = (now: number) => {
			const element = list.current;
			if (element) {
				element.scrollTop += (speed * (now - last)) / 1000;
				const middle = element.getBoundingClientRect().top + element.clientHeight / 2;
				const items = [...element.querySelectorAll<HTMLElement>("[data-line]")];
				const at = items.findIndex((item) => item.getBoundingClientRect().bottom >= middle);
				if (at >= 0 && at !== useScriptPanel.getState().current) useScriptPanel.setState({ current: at });
				if (element.scrollTop + element.clientHeight >= element.scrollHeight - 1) setScrolling(false);
			}
			last = now;
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
	}, [scrolling, speed]);

	const close = () => useScriptPanel.setState({ open: false });
	const position = lines[line]?.code
		? t("script.position", { code: lines[line].code ?? "", number: line + 1, count: lines.length })
		: t("script.positionPlain", { number: line + 1, count: lines.length });

	return (
		<section
			role="region"
			aria-label={t("script.title")}
			tabIndex={-1}
			data-script-panel
			className="panel bg-background flex size-full min-h-0 flex-col overflow-hidden rounded-sm border"
			onKeyDown={(event) => {
				if (editing !== null || event.target instanceof HTMLTextAreaElement) return;
				const moves: Record<string, number> = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 };
				if (event.key in moves) {
					event.preventDefault();
					event.stopPropagation();
					setScrolling(false);
					go(line + moves[event.key]);
				} else if (event.key === "Escape") {
					event.stopPropagation();
					close();
				}
			}}
		>
			<header className="@container border-b px-2 py-1.5">
				<div className="flex flex-wrap items-center gap-x-1">
					<h2 className="min-w-0 grow basis-24 truncate px-1 text-sm font-medium">
						{t("script.title")}
						{lines.length > 0 && editing === null && <span className="text-muted-foreground ml-2 font-normal">{position}</span>}
					</h2>
					{lines.length > 0 && editing === null && (
						// In a narrow panel, a row of their own below the title.
						<div className="order-last flex basis-full flex-wrap items-center @xl:order-none @xl:basis-auto @xl:gap-x-1">
							<ScriptRecordControls onNext={() => { setScrolling(false); go(line + 1); }} />
							<Button size="icon" variant="text" aria-label={t("script.previous")} title={t("script.previous")} onClick={() => { setScrolling(false); go(line - 1); }}><ChevronUp /></Button>
							<Button size="icon" variant="text" aria-label={t("script.next")} title={t("script.next")} onClick={() => { setScrolling(false); go(line + 1); }}><ChevronDown /></Button>
							<Button size="icon" variant="text" aria-label={t("script.autoScroll")} title={t("script.autoScroll")} aria-pressed={scrolling} onClick={() => setScrolling((value) => !value)}>
								{scrolling ? <Pause /> : <Play />}
							</Button>
							{scrolling && (
								<>
									<Button size="icon" variant="text" aria-label={t("script.slower")} title={t("script.slower")} onClick={() => useScriptPanel.setState({ speed: Math.max(10, speed - 10) })}><Minus /></Button>
									<Button size="icon" variant="text" aria-label={t("script.faster")} title={t("script.faster")} onClick={() => useScriptPanel.setState({ speed: Math.min(200, speed + 10) })}><Plus /></Button>
								</>
							)}
							<Button size="sm" variant="text" className="px-1.5" aria-label={t("script.smaller")} title={t("script.smaller")} onClick={() => useScriptPanel.setState({ size: Math.max(16, size - 4) })}>A−</Button>
							<Button size="sm" variant="text" className="px-1.5" aria-label={t("script.larger")} title={t("script.larger")} onClick={() => useScriptPanel.setState({ size: Math.min(56, size + 4) })}>A+</Button>
						</div>
					)}
					{lines.length > 0 && editing === null && <Button size="sm" variant="text" onClick={() => startEditing(text ?? "")}>{t("script.edit")}</Button>}
					<Button size="icon" variant="text" aria-label={t("script.refresh")} title={t("script.refresh")} onClick={() => void refresh()}><RefreshCw /></Button>
					<Button size="icon" variant="text" aria-label={t("script.close")} title={t("script.close")} onClick={close}><X /></Button>
				</div>
			</header>
			{editing !== null || (loaded && !failed && !lines.length) ? (
				<form
					className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3"
					onSubmit={async (event) => {
						event.preventDefault();
						// After the person saw the AI's change, Save keeps their text on purpose.
						const result = await save(editing ?? "", changedMeanwhile ? null : editBase);
						setSaveFailed(result === "failed");
						if (result === "saved") stopEditing();
					}}
				>
					{editing === null && (
						<div className="flex flex-col gap-2">
							<p className="text-muted-foreground text-sm">{t("script.empty")}</p>
							<div className="flex flex-wrap items-center gap-2">
								<Button
									type="button"
									size="sm"
									variant="outline"
									className="gap-1.5"
									onClick={() => {
										void navigator.clipboard.writeText(startPrompt({ id: projectId, name: projectName })).then(() => {
											setCopied(true);
											clearTimeout(copiedTimer.current);
											copiedTimer.current = setTimeout(() => setCopied(false), 1500);
										}, () => {});
									}}
								>
									<Copy className="size-3.5" />
									{copied ? t("setup.copied") : t("script.copyRequest")}
								</Button>
							</div>
							<details className="text-muted-foreground text-xs">
								<summary className="cursor-pointer">{t("script.fileDetails")}</summary>
								<p className="mt-1">{t("script.fileWhere", { file: `scripts/${projectId}.txt` })}</p>
							</details>
						</div>
					)}
					<textarea
						aria-label={t("script.title")}
						className="bg-background border-input min-h-40 flex-1 rounded-md border p-2 text-sm"
						placeholder={t("script.placeholder")}
						value={editing ?? ""}
						onChange={(event) => setScriptEdit(projectId, { ...(edit ?? { from: "", base: version }), text: event.target.value })}
						onFocus={() => { if (editing === null) startEditing(""); }}
					/>
					{saveFailed && <p role="alert" className="text-destructive text-sm">{t("script.saveFailed")}</p>}
					{changedMeanwhile && <p role="alert" className="text-sm">{t("script.changedMeanwhile")}</p>}
					{editRepeated.length > 0 && <p role="alert" className="text-destructive text-sm">{t("script.duplicateCodes", { codes: editRepeated.join(", ") })}</p>}
					{/* In a low panel the rest scrolls below it: Save is always in reach. */}
					<div className="bg-background sticky bottom-0 flex flex-wrap justify-end gap-2">
						{changedMeanwhile && <Button type="button" size="sm" variant="outline" onClick={() => startEditing(text ?? "")}>{t("script.openNew")}</Button>}
						{editing !== null && lines.length > 0 && <Button type="button" size="sm" variant="outline" onClick={stopEditing}>{t("common.cancel")}</Button>}
						<Button type="submit" size="sm" disabled={!(editing ?? "").trim() || editRepeated.length > 0}>{changedMeanwhile ? t("script.saveMine") : t("script.save")}</Button>
					</div>
				</form>
			) : (
				<>
					<p role="status" className="sr-only">{!loaded ? t("script.loading") : failed ? t("script.failed") : ""}</p>
					{failed && <p role="alert" className="text-destructive px-3 py-2 text-sm">{t("script.failed")}</p>}
					{repeated.length > 0 && <p role="alert" className="text-destructive px-3 py-2 text-sm">{t("script.duplicateCodes", { codes: repeated.join(", ") })}</p>}
					<ol ref={list} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4" style={{ fontSize: size, lineHeight: 1.35 }}>
						{/* Room above the first line and below the last, so either can sit in the middle. */}
						<li aria-hidden="true" className="h-[45%] shrink-0" />
						{lines.map((entry: ScriptLine, index) => (
							<li key={`${index}:${entry.code ?? ""}`} data-line={index} aria-current={index === line ? "true" : undefined}>
								<button
									type="button"
									className={cn("w-full rounded px-2 py-1 text-left", index === line ? "bg-accent text-foreground" : "text-muted-foreground")}
									onClick={() => { setScrolling(false); go(index); }}
								>
									{entry.code && <span className="mr-3 font-mono text-[0.55em] align-middle opacity-70">{entry.code}</span>}
									{entry.text}
								</button>
							</li>
						))}
						<li aria-hidden="true" className="h-[45%] shrink-0" />
					</ol>
				</>
			)}
		</section>
	);
}
