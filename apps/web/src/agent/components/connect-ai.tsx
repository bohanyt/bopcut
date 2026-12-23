"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey as MessageKey } from "@/i18n/translate";
import { cn } from "@/utils/ui";

/** One way to add the editor's MCP server to an AI app; `code` gets the MCP address, `file` is one to download and install there. */
type AppSetup = { id: string; name?: string; nameKey?: MessageKey; where: MessageKey; code?: (url: string) => string; file?: string; note?: MessageKey };

const json = (value: unknown) => JSON.stringify(value, null, 2);

// Checked against each app's MCP docs: they say where the server goes and which key holds the address.
export const AI_APPS: AppSetup[] = [
	{ id: "desktop", nameKey: "connectAi.desktop", where: "connectAi.desktopWhere", file: "/api/agent/extension", note: "connectAi.desktopNote" },
	{ id: "codex", name: "Codex", where: "connectAi.codexWhere", code: (url) => `codex mcp add bopcut --url ${url}`, note: "connectAi.codexNote" },
	{ id: "cursor", name: "Cursor", where: "connectAi.cursorWhere", code: (url) => json({ mcpServers: { bopcut: { url } } }) },
	{ id: "antigravity", name: "Antigravity", where: "connectAi.antigravityWhere", code: (url) => json({ mcpServers: { bopcut: { serverUrl: url } } }) },
	{ id: "gemini", name: "Gemini CLI", where: "connectAi.geminiWhere", code: (url) => json({ mcpServers: { bopcut: { httpUrl: url } } }), note: "connectAi.geminiNote" },
	{ id: "t3", name: "T3 Code", where: "connectAi.t3Where" },
	{ id: "cli", nameKey: "connectAi.otherCli", where: "connectAi.cliWhere", code: (url) => `<agent> mcp add --scope user --transport http bopcut ${url}`, note: "connectAi.cliNote" },
	{ id: "any", nameKey: "connectAi.anyApp", where: "connectAi.anyWhere", code: (url) => url },
];

/** A button that copies `text` and says "Copied" (or `copiedLabel`) for a moment. */
export function CopyButton({ text, label, copiedLabel, className }: { text: string; label?: string; copiedLabel?: string; className?: string }) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);
	// The "Copied" label goes back after a moment, but never on a closed dialog.
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	return (
		<Button
			variant="outline"
			size="sm"
			className={cn("h-7 shrink-0", className)}
			onClick={() => {
				void navigator.clipboard.writeText(text).then(() => {
					setCopied(true);
					clearTimeout(timer.current);
					timer.current = setTimeout(() => setCopied(false), copiedLabel ? 2500 : 1500);
				}, () => {});
			}}
		>
			{copied ? copiedLabel ?? t("setup.copied") : label ?? t("setup.copy")}
		</Button>
	);
}

export function CopyBlock({ text, multiline = false, wrap = false }: { text: string; multiline?: boolean; wrap?: boolean }) {
	return (
		<div className="flex items-start gap-2">
			<pre className={cn("bg-muted min-w-0 flex-1 overflow-x-auto rounded px-2 py-1.5 font-mono text-xs", wrap ? "whitespace-pre-wrap break-words" : multiline ? "whitespace-pre" : "whitespace-nowrap")}>{text}</pre>
			<CopyButton text={text} />
		</div>
	);
}

/** The prompt to paste into the AI app once it is connected: which project, and to start with the brief. */
export function startPrompt(project: { id: string; name: string } | null): string {
	return project
		? `Use the bopcut MCP server. Work on the project "${project.name}" (id ${project.id}): call get_brief first and follow it.`
		: "Use the bopcut MCP server: list the projects, then call get_brief for the one we work on and follow it.";
}

/** The prompt that asks the AI app for footage candidates per moment, learning from earlier choices. */
export function candidatesPrompt(project: { id: string; name: string }): string {
	return `Use the bopcut MCP server. On the project "${project.name}" (id ${project.id}), call get_brief, get_script and list_candidates (what I picked and rejected before). ` +
		"For each line or moment that needs footage, look in my folders with find_media or fetch fitting sections or images, and show me 2 or 3 with propose_candidates, each with why it fits.";
}

/** The prompt that hands the person's open notes to the AI app: do what each asks, and answer it. */
export function notesPrompt(project: { id: string; name: string }, open: number, rejected = 0): string {
	const start = `Use the bopcut MCP server. On the project "${project.name}" (id ${project.id}), call get_notes`;
	const notes = open ? ` and work through the ${open} open note${open === 1 ? "" : "s"}: make the change each one asks for in a draft, and answer each with a reply-note op.` : ".";
	const undo = rejected
		? ` The person rejected ${rejected === 1 ? "1 edit" : `${rejected} edits`} you staged for review (review:"rejected"). Those notes are not requests: undo each edit in a draft, then resolve its note with a resolve-note op.`
		: "";
	return start + notes + undo;
}

/** How to connect an AI app to this editor over MCP: one tab per app, and the prompt to start with. */
export function ConnectAi({ address, project = null }: { address: string; project?: { id: string; name: string } | null }) {
	const { t } = useI18n();
	const [selected, setSelected] = useState(AI_APPS[0].id);
	const app = AI_APPS.find((entry) => entry.id === selected) ?? AI_APPS[0];
	const code = app.code?.(address);
	return (
		<div className="flex min-w-0 flex-col gap-3">
			<p className="text-muted-foreground text-sm">{t("connectAi.intro")}</p>
			<div role="tablist" aria-label={t("connectAi.apps")} className="flex flex-wrap gap-1">
				{AI_APPS.map((entry) => (
					<button
						key={entry.id}
						type="button"
						role="tab"
						aria-selected={entry.id === selected}
						onClick={() => setSelected(entry.id)}
						className={cn("rounded px-2 py-1 text-xs", entry.id === selected ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/70")}
					>
						{entry.name ?? t(entry.nameKey!)}
					</button>
				))}
			</div>
			<div role="tabpanel" className="flex flex-col gap-2">
				<p className="text-sm">{t(app.where)}</p>
				{app.file && (
					<Button variant="outline" size="sm" className="h-8 self-start" asChild>
						<a href={app.file} download>{t("connectAi.download")}</a>
					</Button>
				)}
				{code && <CopyBlock text={code} multiline={code.includes("\n")} />}
				{app.note && <p className="text-muted-foreground text-xs">{t(app.note)}</p>}
			</div>
			<div className="flex flex-col gap-1 border-t pt-3">
				<p className="text-sm font-medium">{t("connectAi.promptTitle")}</p>
				<CopyBlock text={startPrompt(project)} wrap />
			</div>
		</div>
	);
}
