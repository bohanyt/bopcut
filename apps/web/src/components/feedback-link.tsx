"use client";

import { MessageSquareText } from "lucide-react";
import { useI18n } from "@/i18n/provider";
import { feedbackUrl } from "@/site/brand";
import { Button } from "./ui/button";

/**
 * Opens the feedback page in a new tab. The page gets the build and the language, nothing from the
 * project: what to send is up to the user there.
 */
export function FeedbackLink() {
	const { t, locale } = useI18n();
	return (
		<Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 px-2">
			<a
				href={feedbackUrl({ locale })}
				target="_blank"
				rel="noopener noreferrer"
				aria-label={t("editor.sendFeedback")}
				title={t("editor.sendFeedback")}
			>
				<MessageSquareText className="size-4" aria-hidden />
				{/* On a phone the header keeps only the icon. */}
				<span className="hidden sm:inline">{t("editor.feedback")}</span>
			</a>
		</Button>
	);
}
