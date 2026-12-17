"use client";

import { lazy, Suspense } from "react";
import { create } from "zustand";
import type { EditorCore } from "@/core";
import type { createTranslator } from "@/i18n/translate";
import type { ElementRef } from "@/timeline";
import type { SaveDraft } from "../save-draft";

/** What is being saved as a template, or null. */
export const useSaveTemplateRequest = create<{ draft: SaveDraft | null }>(() => ({ draft: null }));

const load = () => import("./save-template-dialog");
const Dialog = lazy(() => load().then(({ SaveTemplateDialog }) => ({ default: SaveTemplateDialog })));

/** Opens the dialog for these clips, or says what keeps them from being a template. */
export const saveAsTemplate = (request: { editor: EditorCore; clips: ElementRef[]; t: ReturnType<typeof createTranslator> }): void =>
	void load().then(({ requestSaveTemplate }) => requestSaveTemplate(request)).catch((error: unknown) => console.error("Could not open Save as template:", error));

/** Mounted once in the editor. */
export function SaveTemplateHost() {
	const draft = useSaveTemplateRequest((state) => state.draft);
	if (!draft) return null;
	return (
		<Suspense fallback={null}>
			<Dialog key={draft.clips.map(({ elementId }) => elementId).join()} draft={draft} onClose={() => useSaveTemplateRequest.setState({ draft: null })} />
		</Suspense>
	);
}
