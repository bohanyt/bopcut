"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { type Bundle, createProjectFromBundle } from "@/agent/importer";

let started = false;

/**
 * The hidden browser's import of a bundle an agent sent (#1158): it reads the bundle waiting under its
 * key, makes it a project under the ID the server chose, as the home page's button does, and reports its
 * progress and when it is done. Reports stay small: the server reads at most 64 KB of each.
 */
async function importBundle(key: string) {
	const endpoint = `/api/agent/import/${encodeURIComponent(key)}`;
	const report = (body: object) => fetch(endpoint, {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
	}).then(() => {}, () => {});
	try {
		const response = await fetch(endpoint, { cache: "no-store" });
		const answer = await response.json() as { bundle: Bundle; projectId: string; error?: string };
		if (!response.ok) throw new Error(answer?.error ?? `HTTP ${response.status}`);
		const projectId = await createProjectFromBundle({
			bundle: answer.bundle, projectId: answer.projectId, onStatus: (stage) => void report({ stage: stage.slice(0, 200) }),
		});
		await report({ projectId });
	} catch (error) {
		await report({ error: (error instanceof Error ? error.message : String(error)).slice(0, 2000) });
	}
}

export default function ImportPage() {
	const { key } = useParams<{ key: string }>();
	useEffect(() => {
		if (started || !key) return;
		started = true;
		void importBundle(key);
	}, [key]);
	return null;
}
