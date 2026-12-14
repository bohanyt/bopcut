"use client";

import { GithubIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { MessageSquareText } from "lucide-react";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { useI18n } from "@/i18n/provider";
import { FEEDBACK_ORIGIN, feedbackEmbedUrl, feedbackUrl } from "@/site/brand";
import { cn } from "@/utils/ui";
import { Button } from "./ui/button";
import { IconTooltip } from "./ui/icon-tooltip";
import { SOCIAL_LINKS } from "@/site/social";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Spinner } from "./ui/spinner";

/** How long the form may take to say it is ready before the dialog offers the page in a new tab instead. */
export const FEEDBACK_LOAD_TIMEOUT_MS = 15_000;

/** What the feedback form in the dialog says (see the feedback site's README for the whole exchange). */
export type FormMessage = { type: "ready" } | { type: "size"; height: number } | { type: "preview-request" } | { type: "sent"; id: number };

/** A message from the feedback form in `frame`, or null for anything else: another window, another site, another shape. */
export function readFormMessage({ event, frame }: { event: Pick<MessageEvent, "origin" | "source" | "data">; frame: Window | null | undefined }): FormMessage | null {
	if (!frame || event.source !== frame || event.origin !== FEEDBACK_ORIGIN) return null;
	const data: unknown = event.data;
	if (typeof data !== "object" || data === null || !("bopcutFeedback" in data) || data.bopcutFeedback !== 1 || !("type" in data)) return null;
	switch (data.type) {
		case "ready":
		case "preview-request":
			return { type: data.type };
		case "size":
			return "height" in data && typeof data.height === "number" && Number.isFinite(data.height) && data.height > 0 ? { type: "size", height: data.height } : null;
		case "sent":
			return "id" in data && typeof data.id === "number" && Number.isInteger(data.id) ? { type: "sent", id: data.id } : null;
		default:
			return null;
	}
}

/**
 * The preview at the playhead as a picture for the form, or why there is none. Taken only when the
 * person presses "use the preview picture" in the form, which shows it before anything is sent.
 */
export async function previewPicture(editor: Pick<EditorCore, "project" | "timeline" | "renderer"> = EditorCore.getInstance()): Promise<{ image: Blob } | { error: "empty" | "failed" }> {
	try {
		if (!editor.project.getActiveOrNull() || editor.timeline.getTotalDuration() === 0) return { error: "empty" };
		const snapshot = await editor.renderer.createSnapshot();
		return snapshot.success ? { image: snapshot.blob } : { error: "failed" };
	} catch {
		return { error: "failed" };
	}
}

/**
 * The header's Feedback button: the feedback form opens in a dialog inside the editor. The form is the
 * feedback site's own page in an iframe, so its spam check (Turnstile) works wherever bopcut runs. It
 * gets the build, the language and the theme; nothing from the project goes along unless the person
 * attaches the preview picture.
 */
export function FeedbackButton({ loadTimeoutMs = FEEDBACK_LOAD_TIMEOUT_MS }: { loadTimeoutMs?: number } = {}) {
	const { t } = useI18n();
	const [open, setOpen] = useState(false);
	const onSent = useCallback(
		(id: number) => {
			setOpen(false);
			toast.success(t("feedbackForm.sent", { id: String(id) }));
		},
		[t],
	);
	return (
		<>
			<IconTooltip label={t("editor.sendFeedback")}>
				<Button
					variant="ghost"
					size="icon"
					className="size-8"
					data-feedback-button
					aria-label={t("editor.sendFeedback")}
					aria-haspopup="dialog"
					onClick={() => setOpen(true)}
				>
					<MessageSquareText className="size-4" aria-hidden />
				</Button>
			</IconTooltip>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent
					className="max-h-[calc(100dvh-2rem)] max-w-xl gap-0 overflow-y-auto"
					// A click beside the dialog does not throw away what was typed: Escape and × still close it.
					onInteractOutside={(event) => event.preventDefault()}
				>
					<DialogHeader className="pr-14">
						<DialogTitle>{t("feedbackForm.title")}</DialogTitle>
						<DialogDescription>{t("feedbackForm.description")}</DialogDescription>
					</DialogHeader>
					<FeedbackFrame onSent={onSent} loadTimeoutMs={loadTimeoutMs} />
					{/* A bug can also be reported in public, where others see it and can add to it. */}
					<p className="text-muted-foreground border-t px-6 py-3 text-xs">
						<a
							href={`${SOCIAL_LINKS.github}/issues`}
							target="_blank"
							rel="noopener noreferrer"
							data-report-problem
							className="inline-flex items-center gap-1.5 underline-offset-2 hover:underline"
						>
							<HugeiconsIcon icon={GithubIcon} className="size-3.5" aria-hidden />
							{t("feedbackForm.reportOnGithub")}
						</a>
					</p>
				</DialogContent>
			</Dialog>
		</>
	);
}

/** The form itself, mounted only while the dialog is open: no request and no listener before that. */
function FeedbackFrame({ onSent, loadTimeoutMs }: { onSent: (id: number) => void; loadTimeoutMs: number }) {
	const { t, locale } = useI18n();
	const { resolvedTheme } = useTheme();
	const frame = useRef<HTMLIFrameElement>(null);
	// Fixed while the dialog is open: switching theme or language does not reload the form and lose what was typed.
	const [src] = useState(() => feedbackEmbedUrl({ locale, theme: resolvedTheme === "dark" ? "dark" : "light" }));
	const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
	const [height, setHeight] = useState<number | null>(null);

	const onMessage = useEffectEvent((event: MessageEvent) => {
		const target = frame.current?.contentWindow;
		const message = readFormMessage({ event, frame: target });
		if (!target || !message) return;
		const reply = (data: object) => target.postMessage({ bopcutFeedback: 1, ...data }, FEEDBACK_ORIGIN);
		if (message.type === "ready") {
			setState("ready");
			reply({ type: "hello", canAttachPreview: true });
		} else if (message.type === "size") {
			setHeight(message.height);
		} else if (message.type === "preview-request") {
			void previewPicture().then((picture) => reply({ type: "preview", ...picture }));
		} else {
			onSent(message.id);
		}
	});

	useEffect(() => {
		const listener = (event: MessageEvent) => onMessage(event);
		window.addEventListener("message", listener);
		const timer = window.setTimeout(() => setState((current) => (current === "loading" ? "failed" : current)), loadTimeoutMs);
		return () => {
			window.removeEventListener("message", listener);
			window.clearTimeout(timer);
		};
	}, [loadTimeoutMs]);

	if (state === "failed") {
		return (
			<div className="flex flex-col items-start gap-3 p-6 text-sm">
				<p>{t("feedbackForm.unavailable")}</p>
				<Button asChild variant="outline" size="sm">
					<a href={feedbackUrl({ locale })} target="_blank" rel="noopener noreferrer">
						{t("feedbackForm.openInTab")}
					</a>
				</Button>
			</div>
		);
	}
	return (
		<div className="relative">
			{state === "loading" && (
				<div className="text-muted-foreground absolute inset-0 flex items-center justify-center gap-2 text-sm">
					<Spinner />
					{t("feedbackForm.loading")}
				</div>
			)}
			<iframe
				ref={frame}
				src={src}
				title={t("feedbackForm.frameTitle")}
				// The form needs its scripts, its own site's requests and the spam check's pop-ups; it may not move the editor's page.
				sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
				referrerPolicy="no-referrer"
				className={cn("block max-h-[70dvh] w-full border-0", state === "loading" && "opacity-0")}
				style={{ height: height ?? 560 }}
			/>
		</div>
	);
}
