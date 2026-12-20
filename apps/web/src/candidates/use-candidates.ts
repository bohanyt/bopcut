import { useCallback, useEffect, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { type Candidates, emptyCandidates } from "./candidates";
import { candidatesListOpened, noteCandidates, onCandidates } from "./waiting";

/**
 * The open project's candidates and moments, while a list of them is on screen: read as it opens, when the window
 * gets focus again and when the server says there are new ones. `send` records what the person did with one.
 */
export function useCandidates(): { projectId: string | null; candidates: Candidates; loaded: boolean; send: (decision: object) => Promise<boolean> } {
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const [candidates, setCandidates] = useState<Candidates>(emptyCandidates);
	const [loaded, setLoaded] = useState(false);
	// The list last read: the badge counts only what was read for the project open now.
	const [readFrom, setReadFrom] = useState<string | null>(null);
	const url = projectId && `/api/agent/candidates?projectId=${encodeURIComponent(projectId)}`;

	/** The project shown now, and how many decisions were saved: an answer from before either is not shown. */
	const shown = useRef(url);
	shown.current = url;
	const saves = useRef(0);

	const load = useCallback(async (live: () => boolean) => {
		if (!url) return;
		const before = saves.current;
		const response = await fetch(url, { cache: "no-store" }).catch(() => null);
		const read = response?.ok ? await response.json().catch(() => null) as Candidates | null : null;
		if (!live() || !read) return;
		// Read before a decision that was saved meanwhile: read again.
		if (before !== saves.current) return load(live);
		setCandidates({ ...emptyCandidates(), ...read });
		setReadFrom(url);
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
		const stop = projectId ? onCandidates(projectId, again) : () => {};
		return () => {
			live = false;
			closed();
			window.removeEventListener("focus", again);
			stop();
		};
	}, [load, projectId]);
	// The rail's badge counts what this list shows.
	useEffect(() => {
		if (projectId && url && readFrom === url) noteCandidates(projectId, candidates);
	}, [projectId, url, readFrom, candidates]);

	const send = useCallback(async (decision: object) => {
		if (!url) return false;
		const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(decision) }).catch(() => null);
		const saved = response?.ok ? await response.json().catch(() => null) as Candidates | null : null;
		if (!saved) return false;
		if (shown.current === url) {
			saves.current++;
			setCandidates({ ...emptyCandidates(), ...saved });
		}
		return true;
	}, [url]);

	return { projectId, candidates, loaded, send };
}
