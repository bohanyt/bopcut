"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { ChevronDown, ChevronUp, Minus, Pause, Play, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { scriptLines, type ScriptLine } from "@/agent/script-lines";
import { cn } from "@/utils/ui";

/** Whether the Script panel is open, the line being read and how it scrolls; kept across projects. */
export const useScriptPanel = create<{ open: boolean; current: number; speed: number; size: number }>(() => ({
	open: false, current: 0, speed: 40, size: 28,
}));

/** How often an open panel asks for a changed script (ms): the server answers 304 when nothing changed. */
export const SCRIPT_REFRESH_MS = 1000;

const scriptUrl = (projectId: string) => `/api/agent/script?projectId=${encodeURIComponent(projectId)}`;

/** The project's script while `enabled`, read again every second (cheap: unchanged answers are empty). */
export function useProjectScript(projectId: string | null, enabled: boolean) {
	const [state, setState] = useState<{ text: string | null; loaded: boolean; failed: boolean }>({ text: null, loaded: false, failed: false });
	const etag = useRef<string | null>(null);
	useEffect(() => {
		etag.current = null;
		setState({ text: null, loaded: false, failed: false });
		if (!projectId || !enabled) return;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const read = async () => {
			try {
				const response = await fetch(scriptUrl(projectId), {
					signal: controller.signal, cache: "no-store",
					headers: etag.current ? { "If-None-Match": etag.current } : {},
				});
				if (response.status !== 304) {
					if (!response.ok) throw new Error(String(response.status));
					const { text } = (await response.json()) as { text: string | null };
					etag.current = response.headers.get("etag");
					setState({ text, loaded: true, failed: false });
				}
			} catch {
				if (controller.signal.aborted) return;
				setState((previous) => ({ ...previous, loaded: true, failed: true }));
			}
			if (!controller.signal.aborted) timer = setTimeout(read, SCRIPT_REFRESH_MS);
		};
		void read();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [projectId, enabled]);
	const save = useCallback(async (text: string) => {
		if (!projectId) return false;
		const response = await fetch(scriptUrl(projectId), { method: "POST", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: text }).catch(() => null);
		if (!response?.ok) return false;
		etag.current = response.headers.get("etag");
		setState({ text, loaded: true, failed: false });
		return true;
	}, [projectId]);
	return { ...state, save };
}

/** The Script panel, shown over the editor while it is open. Mounted once in the editor. */
export function ScriptPanelHost() {
	const open = useScriptPanel((state) => state.open);
	const projectId = useEditor((editor) => editor.project.getActiveOrNull()?.metadata.id ?? null);
	if (!open || !projectId) return null;
	return createPortal(<ScriptPanel projectId={projectId} />, document.body);
}

export function ScriptPanel({ projectId }: { projectId: string }) {
	const { t } = useI18n();
	const { text, loaded, failed, save } = useProjectScript(projectId, true);
	const { current, speed, size } = useScriptPanel();
	const lines = useMemo(() => (text ? scriptLines(text) : []), [text]);
	const [editing, setEditing] = useState<string | null>(null);
	const [scrolling, setScrolling] = useState(false);
	const [saveFailed, setSaveFailed] = useState(false);
	const list = useRef<HTMLOListElement>(null);
	const line = Math.min(current, Math.max(0, lines.length - 1));
	const go = useCallback((index: number) => useScriptPanel.setState({ current: Math.max(0, Math.min(lines.length - 1, index)) }), [lines.length]);

	// The line being read stays in the middle while the person steps through the script.
	useEffect(() => {
		if (scrolling) return;
		list.current?.querySelector<HTMLElement>(`[data-line="${line}"]`)?.scrollIntoView?.({ block: "center" });
	}, [line, scrolling, lines]);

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
			className="bg-popover text-popover-foreground fixed top-16 left-1/2 z-40 flex max-h-[45vh] w-[min(46rem,calc(100vw-2rem))] -translate-x-1/2 flex-col rounded-md border shadow-lg"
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
			<header className="flex items-center gap-1 border-b px-2 py-1.5">
				<h2 className="mr-auto px-1 text-sm font-medium">
					{t("script.title")}
					{lines.length > 0 && editing === null && <span className="text-muted-foreground ml-2 font-normal">{position}</span>}
				</h2>
				{lines.length > 0 && editing === null && (
					<>
						<Button size="icon" variant="text" aria-label={t("script.previous")} title={t("script.previous")} onClick={() => { setScrolling(false); go(line - 1); }}><ChevronUp /></Button>
						<Button size="icon" variant="text" aria-label={t("script.next")} title={t("script.next")} onClick={() => { setScrolling(false); go(line + 1); }}><ChevronDown /></Button>
						<Button size="icon" variant="text" aria-label={t("script.autoScroll")} title={t("script.autoScroll")} aria-pressed={scrolling} onClick={() => setScrolling((value) => !value)}>
							{scrolling ? <Pause /> : <Play />}
						</Button>
						<Button size="icon" variant="text" aria-label={t("script.slower")} title={t("script.slower")} onClick={() => useScriptPanel.setState({ speed: Math.max(10, speed - 10) })}><Minus /></Button>
						<Button size="icon" variant="text" aria-label={t("script.faster")} title={t("script.faster")} onClick={() => useScriptPanel.setState({ speed: Math.min(200, speed + 10) })}><Plus /></Button>
						<Button size="sm" variant="text" aria-label={t("script.smaller")} title={t("script.smaller")} onClick={() => useScriptPanel.setState({ size: Math.max(16, size - 4) })}>A−</Button>
						<Button size="sm" variant="text" aria-label={t("script.larger")} title={t("script.larger")} onClick={() => useScriptPanel.setState({ size: Math.min(56, size + 4) })}>A+</Button>
						<Button size="sm" variant="text" onClick={() => setEditing(text ?? "")}>{t("script.edit")}</Button>
					</>
				)}
				<Button size="icon" variant="text" aria-label={t("script.close")} title={t("script.close")} onClick={close}><X /></Button>
			</header>
			{editing !== null || (loaded && !failed && !lines.length) ? (
				<form
					className="flex min-h-0 flex-col gap-2 p-3"
					onSubmit={async (event) => {
						event.preventDefault();
						const saved = await save(editing ?? "");
						setSaveFailed(!saved);
						if (saved) setEditing(null);
					}}
				>
					{editing === null && <p className="text-muted-foreground text-sm">{t("script.empty", { file: `scripts/${projectId}.txt` })}</p>}
					<textarea
						aria-label={t("script.title")}
						className="bg-background border-input min-h-40 flex-1 rounded-md border p-2 text-sm"
						placeholder={t("script.placeholder")}
						value={editing ?? ""}
						onChange={(event) => setEditing(event.target.value)}
						onFocus={() => { if (editing === null) setEditing(""); }}
					/>
					{saveFailed && <p role="alert" className="text-destructive text-sm">{t("script.saveFailed")}</p>}
					<div className="flex justify-end gap-2">
						{editing !== null && lines.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>{t("common.cancel")}</Button>}
						<Button type="submit" size="sm" disabled={!(editing ?? "").trim()}>{t("script.save")}</Button>
					</div>
				</form>
			) : (
				<>
					<p role="status" className="sr-only">{!loaded ? t("script.loading") : failed ? t("script.failed") : ""}</p>
					{failed && <p role="alert" className="text-destructive px-3 py-2 text-sm">{t("script.failed")}</p>}
					<ol ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 py-[18vh]" style={{ fontSize: size, lineHeight: 1.35 }}>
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
					</ol>
				</>
			)}
		</section>
	);
}
