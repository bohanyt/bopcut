"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/provider";
import { closeAngles } from "../angles-store";
import { useNotLinedUp } from "../create-selected";

const close = () => useNotLinedUp.setState({ question: null });

/** Asks before a multicam clip is made of recordings that could not all be lined up. */
export function NotLinedUpHost() {
	const { t } = useI18n();
	const question = useNotLinedUp((state) => state.question);
	// It is about the clips of the project that is open, as the angles beside the preview are.
	useEffect(() => () => { close(); closeAngles(); }, []);
	if (!question) return null;
	return (
		<Dialog open onOpenChange={(open) => { if (!open) close(); }}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t("multicam.notLinedUp")}</DialogTitle>
					<DialogDescription>{t("multicam.notLinedUpHint")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm">
						{question.notes.map((note, index) => <li key={index}>{note}</li>)}
					</ul>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={close}>{t("common.cancel")}</Button>
					<Button onClick={() => { close(); question.goOn(); }}>{t("multicam.createAnyway")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
