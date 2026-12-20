import { type Glossary, parseGlossary } from "@/transcription/glossary";

export const glossaryUrl = (projectId: string) => `/api/agent/glossary?projectId=${encodeURIComponent(projectId)}`;

export type GlossaryUse = Pick<Glossary, "fixes" | "keywords">;
export const NO_GLOSSARY: GlossaryUse = { fixes: [], keywords: [] };
const GLOSSARY_WAIT_MS = 5000;

/** The project's glossary fixes and keywords, or none when it has no glossary or it cannot be read (captions are made anyway). */
export async function loadGlossary(projectId: string | null): Promise<GlossaryUse> {
	if (!projectId) return NO_GLOSSARY;
	try {
		// Captions are made without it rather than wait on a server that does not answer.
		const response = await fetch(glossaryUrl(projectId), { cache: "no-store", signal: AbortSignal.timeout(GLOSSARY_WAIT_MS) });
		if (!response.ok) return NO_GLOSSARY;
		const { text } = (await response.json()) as { text?: unknown };
		if (typeof text !== "string") return NO_GLOSSARY;
		const { fixes, keywords } = parseGlossary(text);
		return { fixes, keywords };
	} catch {
		return NO_GLOSSARY;
	}
}
