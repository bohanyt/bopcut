"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { type Glossary, parseGlossary } from "@/transcription/glossary";
import { glossaryCaptionUpdates } from "../glossary-captions";

const glossaryUrl = (projectId: string) => `/api/agent/glossary?projectId=${encodeURIComponent(projectId)}`;
type Saved = { terms: number; fixes: number; keywords?: number; problems: { line: number }[] };

type GlossaryUse = Pick<Glossary, "fixes" | "keywords">;
const NO_GLOSSARY: GlossaryUse = { fixes: [], keywords: [] };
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

/**
 * The project's glossary in the Captions panel, read only when the person opens it: names and spellings
 * that captions and words got from now on use (see transcription/glossary.ts), and keywords (*gokil)
 * captions highlight. Its fixes and keywords can also be applied to the text already on the timeline,
 * as one Undo step.
 */
export function GlossaryField({ projectId }: { projectId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [text, setText] = useState<string | null>(null);
	const [state, setState] = useState<"idle" | "loading" | "saving" | "readFailed" | "saveFailed">("idle");
	const [saved, setSaved] = useState<Saved | null>(null);
	const [edited, setEdited] = useState(false);
	const [fixedCaptions, setFixedCaptions] = useState<number | null>(null);
	const { fixes, keywords } = useMemo(() => (text ? parseGlossary(text) : NO_GLOSSARY), [text]);

	const fixCaptions = () => {
		const updates = glossaryCaptionUpdates({ tracks: editor.scenes.getActiveScene().tracks, fixes, keywords });
		if (updates.length) editor.timeline.updateElements({ updates });
		setFixedCaptions(updates.length);
	};

	const load = async () => {
		if (text !== null || state === "loading") return;
		setState("loading");
		try {
			const response = await fetch(glossaryUrl(projectId), { cache: "no-store" });
			if (!response.ok) throw new Error(String(response.status));
			const answer = (await response.json()) as { text: string | null };
			setText(answer.text ?? "");
			setState("idle");
		} catch {
			setState("readFailed");
		}
	};

	const save = async () => {
		if (text === null) return;
		setState("saving");
		try {
			const response = await fetch(glossaryUrl(projectId), { method: "POST", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: text });
			if (!response.ok) throw new Error(String(response.status));
			setSaved((await response.json()) as Saved);
			setEdited(false);
			setState("idle");
		} catch {
			setState("saveFailed");
		}
	};

	const leftOut = saved?.problems.map(({ line }) => line) ?? [];
	return (
		<details className="text-sm" onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
			<summary className="cursor-pointer select-none font-medium">{t("captions.glossary")}</summary>
			<div className="mt-2 flex flex-col gap-2">
				<p className="text-muted-foreground text-xs">{t("captions.glossaryHint")}</p>
				{state === "readFailed" ? (
					<p role="alert" className="text-destructive text-xs">{t("captions.glossaryReadFailed")}</p>
				) : text === null ? (
					<p role="status" className="text-muted-foreground text-xs">{t("captions.glossaryLoading")}</p>
				) : (
					<>
						<textarea
							aria-label={t("captions.glossary")}
							className="bg-background border-input min-h-28 rounded-md border p-2 font-mono text-xs"
							placeholder={"Budi, GTA VI, *gokil\nbudi, bu di -> Budi"}
							spellCheck={false}
							value={text}
							onChange={(event) => { setText(event.target.value); setEdited(true); setFixedCaptions(null); }}
						/>
						<div className="flex flex-wrap items-center justify-end gap-2">
							<p role="status" className="text-muted-foreground mr-auto text-xs">
								{fixedCaptions !== null ? (fixedCaptions ? t("captions.glossaryFixedCaptions", { count: fixedCaptions }) : t("captions.glossaryNothingToFix"))
									: saved && !edited ? t(saved.keywords ? "captions.glossarySavedKeywords" : "captions.glossarySaved", { terms: saved.terms, fixes: saved.fixes, keywords: saved.keywords ?? 0 }) : ""}
							</p>
							{/* Fixes from the saved glossary: an edit is saved first, so the timeline and later words agree. */}
							<Button type="button" size="sm" variant="outline" disabled={edited || (!fixes.length && !keywords.length)} onClick={fixCaptions}>
								{t("captions.glossaryFixCaptions")}
							</Button>
							<Button type="button" size="sm" variant="outline" disabled={state === "saving" || !edited} onClick={() => void save()}>
								{t("captions.glossarySave")}
							</Button>
						</div>
						{state === "saveFailed" && <p role="alert" className="text-destructive text-xs">{t("captions.glossarySaveFailed")}</p>}
						{leftOut.length > 0 && !edited && <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">{t("captions.glossaryLeftOut", { lines: leftOut.join(", ") })}</p>}
					</>
				)}
			</div>
		</details>
	);
}
