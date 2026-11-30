"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey as MessageKey } from "@/i18n/translate";
import { cn } from "@/utils/ui";
import { presenceState, useAiPresence } from "../use-ai-presence";
import { ConnectAi } from "./connect-ai";

/** What an AI's last tool call means to the person; other tools show their own name. */
const TOOL_LABELS: Record<string, MessageKey> = {
	get_brief: "aiTool.brief",
	get_status: "aiTool.timeline",
	read_timeline: "aiTool.timeline",
	read_changes: "aiTool.timeline",
	read_transcript: "aiTool.transcript",
	get_notes: "aiTool.notes",
	submit_draft: "aiTool.editing",
	apply_ops: "aiTool.editing",
	get_frames: "aiTool.frames",
	export_video: "aiTool.export",
	make_voice: "aiTool.voice",
};

/**
 * The editor's view of the person's AI app: not connected (a button that shows how to connect it),
 * connected, or working on this video right now, with what it did last.
 */
export function AiIndicator() {
	const { t, locale } = useI18n();
	const project = useEditor((e) => e.project.getActiveOrNull());
	const presence = useAiPresence(project?.metadata.id ?? null);
	const [open, setOpen] = useState(false);
	// Only the "seconds ago" text moves; nothing is asked of the server.
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 15_000);
		return () => clearInterval(timer);
	}, []);
	useEffect(() => setNow(Date.now()), [presence]);

	const state = presenceState(presence, now);
	const name = presence?.project?.client?.name ?? presence?.ai?.client?.name ?? t("setup.aiUnnamed");
	const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	const ago = (at: number) => {
		const seconds = Math.max(0, Math.round((now - at) / 1000));
		return seconds < 90 ? relative.format(-seconds, "second") : relative.format(-Math.round(seconds / 60), "minute");
	};
	const label = state === "working" ? t("aiIndicator.working", { client: name })
		: state === "connected" ? t("aiIndicator.connected", { client: name })
		: t("aiIndicator.connect");
	const activity = presence?.project;
	const detail = state === "working" && activity
		? t("aiIndicator.workingDetail", { client: name, action: TOOL_LABELS[activity.tool] ? t(TOOL_LABELS[activity.tool]) : activity.tool, ago: ago(activity.at) })
		: state === "connected" && presence?.ai
			? t("aiIndicator.connectedDetail", { client: name, ago: ago(presence.ai.lastAt) })
			: t("aiIndicator.noneDetail");

	return (
		<>
			<Button variant="ghost" size="sm" className="h-8 max-w-56 gap-1.5 px-2" onClick={() => setOpen(true)} aria-label={`${label}. ${detail}`}>
				<span
					aria-hidden="true"
					className={cn("size-2 shrink-0 rounded-full", state === "working" ? "animate-pulse bg-green-500" : state === "connected" ? "bg-sky-500" : "bg-muted-foreground/40")}
				/>
				<span className="truncate text-xs">{label}</span>
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent className="max-w-xl">
					<DialogHeader>
						<DialogTitle>{t("aiIndicator.title")}</DialogTitle>
						<DialogDescription>{detail}</DialogDescription>
					</DialogHeader>
					<DialogBody className="min-w-0">
						<ConnectAi
							address={typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`}
							project={project ? { id: project.metadata.id, name: project.metadata.name } : null}
						/>
					</DialogBody>
				</DialogContent>
			</Dialog>
		</>
	);
}
