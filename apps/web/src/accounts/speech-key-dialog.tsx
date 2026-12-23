"use client";

import { useEffect, useRef, useState } from "react";
import { onTabStreamMessage } from "@/agent/tab-stream";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { SPEECH_SERVICE_INFO } from "@/transcription/speech-services";
import { accountsRequest } from "./client";
import type { AccountsStatus, SpeechCheck } from "./types";

/**
 * Asks for the speech-to-text key at the moment an AI needs it to hear a recording of the open project (the server says
 * so on the tab's stream). Closed by the person, it stays away until the project is opened again: the AI has the link.
 */
export function SpeechKeyRequest({ projectId }: { projectId: string }) {
	const [asked, setAsked] = useState<{ refused: boolean } | null>(null);
	const closed = useRef(false);
	useEffect(() => {
		closed.current = false;
		setAsked(null);
		return onTabStreamMessage((id, event, data) => {
			if (id !== projectId || event !== "speech-key" || closed.current) return;
			setAsked({ refused: (data as { refused?: unknown } | null)?.refused === true });
		});
	}, [projectId]);
	return (
		<Dialog open={asked !== null} onOpenChange={(open) => {
			if (open) return;
			closed.current = true;
			setAsked(null);
		}}>
			<DialogContent className="max-w-md">
				{asked && <SpeechKeyForm refused={asked.refused} onClose={() => setAsked(null)} />}
			</DialogContent>
		</Dialog>
	);
}

export function SpeechKeyForm({ refused, onClose }: { refused: boolean; onClose: () => void }) {
	const { t } = useI18n();
	const [key, setKey] = useState("");
	const [state, setState] = useState<"asking" | "saving" | "works">("asking");
	const [failed, setFailed] = useState<string | null>(null);
	const save = async () => {
		setState("saving");
		setFailed(null);
		try {
			await accountsRequest<AccountsStatus>("/api/agent/accounts", { speechKey: key.trim() });
			const check = await accountsRequest<SpeechCheck>("/api/agent/accounts/test-speech", {});
			if (!check.ok) throw new Error(check.error);
			setState("works");
		} catch (error) {
			setFailed(error instanceof Error ? error.message : String(error));
			setState("asking");
		}
	};
	return (
		<>
			<DialogHeader>
				<DialogTitle>{t(state === "works" ? "speechKey.works" : "speechKey.title")}</DialogTitle>
				<DialogDescription>{t(state === "works" ? "speechKey.tellAi" : refused ? "speechKey.refused" : "speechKey.why")}</DialogDescription>
			</DialogHeader>
			<DialogBody className="flex min-w-0 flex-col gap-4">
				{state === "works" ? <Button className="self-end" autoFocus onClick={onClose}>{t("speechKey.done")}</Button> : (
					<form className="flex flex-col gap-4" onSubmit={(event) => {
						event.preventDefault();
						if (key.trim() && state === "asking") void save();
					}}>
						<div className="flex flex-col gap-2">
							<p className="text-sm">{t("speechKey.make")}</p>
							<div className="flex flex-wrap gap-2">
								{([["google", "Google AI Studio"], ["groq", "Groq"]] as const).map(([service, name]) => (
									<Button key={service} variant="outline" size="sm" className="h-9" asChild>
										<a href={SPEECH_SERVICE_INFO[service].keys} target="_blank" rel="noreferrer noopener">{name}</a>
									</Button>
								))}
							</div>
						</div>
						<div className="flex gap-2">
							<input
								type="password"
								autoComplete="off"
								spellCheck={false}
								aria-label={t("accounts.speechKey")}
								placeholder={t("accounts.speechKeyPlaceholder")}
								className="bg-background h-9 min-w-0 flex-1 rounded border px-2 text-sm"
								value={key}
								disabled={state === "saving"}
								onChange={(event) => setKey(event.target.value)}
							/>
							<Button type="submit" className="h-9" disabled={state === "saving" || !key.trim()}>{t(state === "saving" ? "accounts.testing" : "accounts.speechSave")}</Button>
						</div>
						{failed !== null && <p role="alert" className="text-destructive break-words text-sm">{t("accounts.speechFailed")}: {localizeErrorDetail(failed, t)}</p>}
					</form>
				)}
			</DialogBody>
		</>
	);
}
