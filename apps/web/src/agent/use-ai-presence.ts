"use client";

// The AI app connected over MCP and what it did last on this project, for the editor's indicator.
// Read when the editor opens and whenever the person comes back to it (people alt-tab between the
// editor and their AI app); with live sync on, the server also pushes each tool call as it happens.
import { useEffect, useState } from "react";

export type AiActivity = { client: { name: string; version?: string } | null; tool: string; at: number; outcome?: "applied" | "notApplied" };
export type AiPresence = { ai: { client: { name: string; version?: string } | null; lastAt: number } | null; project: AiActivity | null };

/** Window event the live sync stream raises for an AI tool call on the open project. */
export const AI_PRESENCE_EVENT = "bopcut:ai-presence";

export function useAiPresence(projectId: string | null): AiPresence | null {
	const [presence, setPresence] = useState<AiPresence | null>(null);
	useEffect(() => {
		if (!projectId) return;
		let alive = true;
		const load = () => {
			void fetch(`/api/agent/presence?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" })
				.then((response) => (response.ok ? response.json() : null))
				.then((next: AiPresence | null) => {
					if (alive && next) setPresence(next);
				}, () => {});
		};
		const onVisible = () => {
			if (document.visibilityState === "visible") load();
		};
		const onPush = (event: Event) => {
			const detail = (event as CustomEvent<{ projectId: string; activity: AiActivity }>).detail;
			if (detail?.projectId !== projectId) return;
			setPresence({ ai: { client: detail.activity.client, lastAt: detail.activity.at }, project: detail.activity });
		};
		load();
		window.addEventListener("focus", load);
		document.addEventListener("visibilitychange", onVisible);
		window.addEventListener(AI_PRESENCE_EVENT, onPush);
		return () => {
			alive = false;
			window.removeEventListener("focus", load);
			document.removeEventListener("visibilitychange", onVisible);
			window.removeEventListener(AI_PRESENCE_EVENT, onPush);
		};
	}, [projectId]);
	return presence;
}

/** How the indicator reads: working on this project in the last two minutes, connected, or not. */
export function presenceState(presence: AiPresence | null, now = Date.now()): "working" | "connected" | "none" {
	if (presence?.project && now - presence.project.at < 120_000) return "working";
	if (presence?.ai && now - presence.ai.lastAt < 30 * 60_000) return "connected";
	return "none";
}
