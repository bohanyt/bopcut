"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { type Bundle, createProjectFromBundle } from "@/agent/importer";

let started = false;

/**
 * The hidden browser's import of a bundle an agent sent (#1158): it reads the bundle waiting under its
 * key, makes it a project as the home page's button does, and reports its progress and the project's ID.
 */
async function importBundle(key: string) {
	const endpoint = `/api/agent/import/${encodeURIComponent(key)}`;
	const send = (body: object) => fetch(endpoint, {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
	});
	const report = (body: object) => send(body).then(() => {}, () => {});
	try {
		const response = await fetch(endpoint, { cache: "no-store" });
		const bundle = await response.json() as Bundle & { error?: string };
		if (!response.ok) throw new Error(bundle?.error ?? `HTTP ${response.status}`);
		const projectId = await createProjectFromBundle({
			bundle, onStatus: (stage) => void report({ stage }),
			// The server learns the ID first, so it can delete what was saved if the import is stopped halfway.
			onCreate: async (id) => {
				const answer = await send({ creating: id });
				if (!answer.ok) throw new Error(((await answer.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${answer.status}`);
			},
		});
		await report({ projectId, name: bundle.name });
	} catch (error) {
		await report({ error: error instanceof Error ? error.message : String(error) });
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
