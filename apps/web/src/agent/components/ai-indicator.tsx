"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey as MessageKey } from "@/i18n/translate";
import { Check } from "lucide-react";
import { SpeechKeyRequest } from "@/accounts/speech-key-dialog";
import { cn } from "@/utils/ui";
import { type AiActivity, presenceState, useAiPresence } from "../use-ai-presence";
import { ConnectAi } from "./connect-ai";
import { SessionDrafts } from "./session-drafts";

/** What an AI's last tool call means to the person; other tools show their own name. */
const TOOL_LABELS: Record<string, MessageKey> = {
	get_brief: "aiTool.brief",
	propose_candidates: "aiTool.candidates",
	list_candidates: "aiTool.candidatesRead",
	find_media: "aiTool.mediaSearch",
	look_at_media: "aiTool.mediaLook",
	get_status: "aiTool.timeline",
	read_timeline: "aiTool.timeline",
	read_changes: "aiTool.timeline",
	read_transcript: "aiTool.transcript",
	get_words: "aiTool.words",
	get_notes: "aiTool.notes",
	get_script: "aiTool.scriptRead",
	set_script: "aiTool.script",
	get_glossary: "aiTool.glossaryRead",
	set_glossary: "aiTool.glossary",
	submit_draft: "aiTool.draftSent",
	get_draft_result: "aiTool.draftChecking",
	apply_ops: "aiTool.editing",
	get_frames: "aiTool.frames",
	export_video: "aiTool.export",
	make_voice: "aiTool.voice",
};

/**
 * What the AI's last activity reads as. A change says it applied only when its answer confirmed it
 * (a draft the editor answered, ops that went in); null for a tool without a label (its name shows).
 */
export function activityKey(activity: Pick<AiActivity, "tool" | "outcome">): MessageKey | null {
	if (activity.tool === "set_script" && activity.outcome === "applied") return "aiTool.scriptSaved";
	if (activity.outcome) {
		const ops = activity.tool === "apply_ops";
		if (activity.outcome === "applied") return ops ? "aiTool.opsApplied" : "aiTool.draftApplied";
		return ops ? "aiTool.opsRefused" : "aiTool.draftNotApplied";
	}
	return TOOL_LABELS[activity.tool] ?? null;
}

/** How many times the dot pulses after an AI's call (2 s each): it then rests until the next call. */
export const AI_PULSES = 8;

/**
 * How the dot reads: a finished change (a draft or ops the editor answered) is done, a check when it went
 * in and a still dot when it did not; another call pulses a few times and then rests, so an AI gone quiet
 * does not look busy for the two minutes it still counts as working.
 */
export function aiDot(state: "working" | "connected" | "none", activity: Pick<AiActivity, "outcome"> | null | undefined): "applied" | "notApplied" | "busy" | "connected" | "none" {
	if (state !== "working") return state;
	return activity?.outcome ?? "busy";
}

/**
 * What the indicator's dialog shows first (#1731): how to connect an AI while none is, else this
 * session's drafts (with Connection settings a click away).
 */
export function aiDialogView(state: "working" | "connected" | "none"): "connect" | "drafts" {
	return state === "none" ? "connect" : "drafts";
}

/**
 * The editor's view of the person's AI app: not connected (a button that shows how to connect it),
 * connected, or working on this video right now, with what it did last. Clicked when one is connected,
 * it lists this session's drafts.
 */
export function AiIndicator() {
	const { t, locale } = useI18n();
	const project = useEditor((e) => e.project.getActiveOrNull());
	const presence = useAiPresence(project?.metadata.id ?? null);
	const [open, setOpen] = useState(false);
	// Connection settings, asked for from the drafts' view.
	const [settings, setSettings] = useState(false);
	// Switching views takes away the button that was pressed: focus goes to the one that switches back.
	const switched = useRef(false);
	const toSettings = useRef<HTMLButtonElement>(null);
	const toDrafts = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!switched.current) return;
		switched.current = false;
		(settings ? toDrafts : toSettings).current?.focus();
	}, [settings]);
	const switchView = (next: boolean) => {
		switched.current = true;
		setSettings(next);
	};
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
	const activity = presence?.project;
	const dot = aiDot(state, activity);
	const actionKey = activity ? activityKey(activity) : null;
	const action = activity ? (actionKey ? t(actionKey) : activity.tool) : "";
	// Working: the action inline ("Codex · editing the timeline"), the rest in the tooltip.
	const label = state === "working" && activity ? t("aiIndicator.activity", { client: name, action })
		: state === "connected" ? t("aiIndicator.connected", { client: name })
		: t("aiIndicator.connect");
	const detail = state === "working" && activity
		? t("aiIndicator.workingDetail", { client: name, action, ago: ago(activity.at) })
		: state === "connected" && presence?.ai
			? t("aiIndicator.connectedDetail", { client: name, ago: ago(presence.ai.lastAt) })
			: t("aiIndicator.noneDetail");
	const view = aiDialogView(state) === "drafts" && !settings ? "drafts" : "connect";
	// The drafts' view has no prompt to paste: it says only who is connected.
	const description = view === "drafts" && state === "connected" && presence?.ai
		? t("aiIndicator.connectedNow", { client: name, ago: ago(presence.ai.lastAt) })
		: detail;

	return (
		<>
			<Tooltip delayDuration={300}>
				<TooltipTrigger asChild>
					<Button variant="ghost" size="sm" className="h-8 max-w-64 gap-1.5 px-2" onClick={() => { setSettings(false); setOpen(true); }} aria-label={`${label}. ${detail}`} data-ai-state={state}>
						{/* One fixed box for the dot and the check, so the label does not move between them. */}
						<span aria-hidden="true" className="flex size-3 shrink-0 items-center justify-center">
							{dot === "applied" ? (
								<Check data-ai-dot={dot} className="size-3 text-green-500" strokeWidth={3} />
							) : (
								<span
									// A new call starts the pulses again.
									key={dot === "busy" ? activity?.at : dot}
									data-ai-dot={dot}
									className={cn(
										"size-2 rounded-full",
										dot === "busy" ? "animate-pulse bg-green-500" : dot === "notApplied" ? "bg-amber-500" : dot === "connected" ? "bg-sky-500" : "bg-muted-foreground/40",
									)}
									style={dot === "busy" ? { animationIterationCount: AI_PULSES } : undefined}
								/>
							)}
						</span>
						{/* On a phone the dot says it (the label stays its name and the tooltip): the project name keeps its room. */}
						<span className="truncate text-xs max-sm:sr-only">{label}</span>
					</Button>
				</TooltipTrigger>
				<TooltipContent className="max-w-72">{detail}</TooltipContent>
			</Tooltip>
			{project && <SpeechKeyRequest projectId={project.metadata.id} />}
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent className="max-w-xl">
					<DialogHeader>
						<DialogTitle>{t("aiIndicator.title")}</DialogTitle>
						<DialogDescription>{description}</DialogDescription>
					</DialogHeader>
					<DialogBody className="max-h-[70dvh] min-w-0 overflow-y-auto">
						{view === "drafts" ? (
							<div className="flex min-w-0 flex-col gap-3">
								{/* A change chosen in the list is shown on the timeline: the dialog gives way to it. */}
								<SessionDrafts projectId={project?.metadata.id ?? null} onChoose={() => setOpen(false)} />
								<Button type="button" variant="link" className="h-auto self-start p-0" ref={toSettings} onClick={() => switchView(true)} data-ai-connection-settings="">
									{t("aiIndicator.connectionSettings")}
								</Button>
							</div>
						) : (
							<div className="flex min-w-0 flex-col gap-3">
								{aiDialogView(state) === "drafts" && (
									<Button type="button" variant="link" className="h-auto self-start p-0" ref={toDrafts} onClick={() => switchView(false)} data-ai-back-to-drafts="">
										{t("aiIndicator.backToDrafts")}
									</Button>
								)}
								<ConnectAi
									address={typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`}
									project={project ? { id: project.metadata.id, name: project.metadata.name } : null}
								/>
							</div>
						)}
					</DialogBody>
				</DialogContent>
			</Dialog>
		</>
	);
}
