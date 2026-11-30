"use client";

import { useState } from "react";
import type { SetupStatus } from "@/setup/setup-server";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/utils/ui";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConnectAi } from "@/agent/components/connect-ai";

/** How to install a tool on this computer's system; the editor is restarted afterwards so it finds it. */
const INSTALL: Record<"ffmpeg" | "ytdlp", Record<string, string>> = {
	ffmpeg: { win32: "winget install Gyan.FFmpeg", darwin: "brew install ffmpeg", linux: "sudo apt install ffmpeg" },
	ytdlp: { win32: "winget install yt-dlp.yt-dlp", darwin: "brew install yt-dlp", linux: "pipx install yt-dlp" },
};

type State = "ok" | "missing" | "optional";

function Row({ state, title, detail, children }: { state: State; title: string; detail: string; children?: React.ReactNode }) {
	const { t } = useI18n();
	const label = state === "ok" ? t("setup.stateOk") : state === "missing" ? t("setup.stateMissing") : t("setup.stateOptional");
	return (
		<li className="flex gap-3 py-3">
			<span
				aria-hidden="true"
				className={cn(
					"mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold",
					state === "ok" && "bg-green-600 text-white",
					state === "missing" && "bg-destructive text-white",
					state === "optional" && "bg-muted text-muted-foreground",
				)}
			>
				{state === "ok" ? "✓" : state === "missing" ? "!" : "–"}
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<p className="font-medium">
					{title} <span className="sr-only">({label})</span>
				</p>
				<p className="text-muted-foreground break-words text-sm">{detail}</p>
				{children}
			</div>
		</li>
	);
}

function Command({ text }: { text: string }) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);
	return (
		<div className="flex items-center gap-2">
			<code className="bg-muted min-w-0 flex-1 overflow-x-auto rounded px-2 py-1 font-mono text-xs whitespace-nowrap">{text}</code>
			<Button
				variant="outline"
				size="sm"
				className="h-7 shrink-0"
				onClick={() => {
					void navigator.clipboard.writeText(text).then(() => {
						setCopied(true);
						setTimeout(() => setCopied(false), 1500);
					}, () => {});
				}}
			>
				{copied ? t("setup.copied") : t("setup.copy")}
			</Button>
		</div>
	);
}

export function agoSeconds(lastAt: number | null, now = Date.now()): number | null {
	return lastAt === null ? null : Math.max(0, Math.round((now - lastAt) / 1000));
}

/** What bopcut needs on this computer: one row each, with how to fix what is missing. */
export function SetupChecklist({ status, onRecheck, checking, onSkip }: {
	status: SetupStatus;
	onRecheck: () => void;
	checking: boolean;
	/** Shown while required items are missing: carry on to the projects anyway. */
	onSkip?: () => void;
}) {
	const { t, locale } = useI18n();
	const [connecting, setConnecting] = useState(false);
	const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	const tool = (key: "ffmpeg" | "ytdlp", name: string, env: string) => {
		const check = status[key];
		return (
			<Row
				state={check.found ? "ok" : "missing"}
				title={name}
				detail={check.found
					? t("setup.toolFound", { version: check.version ?? "?" })
					: t(key === "ffmpeg" ? "setup.ffmpegMissing" : "setup.ytdlpMissing")}
			>
				{!check.found && (
					<>
						<Command text={INSTALL[key][status.platform] ?? INSTALL[key].linux} />
						<p className="text-muted-foreground text-xs">{t("setup.toolAfterInstall", { env })}</p>
					</>
				)}
			</Row>
		);
	};
	const ago = agoSeconds(status.ai.lastAt);
	const aiDetail = status.ai.connected && ago !== null
		? t("setup.aiConnected", { client: status.ai.client?.name ?? t("setup.aiUnnamed"), ago: relative.format(-(ago < 90 ? ago : Math.round(ago / 60)), ago < 90 ? "second" : "minute") })
		: t("setup.aiMissing");

	return (
		<Card>
			<CardContent className="flex flex-col gap-2 p-4">
				<div className="flex flex-wrap items-start justify-between gap-2">
					<div className="flex flex-col gap-1">
						<h2 className="text-lg font-medium">{t("setup.title")}</h2>
						<p className="text-muted-foreground text-sm">{status.ready ? t("setup.ready") : t("setup.notReady")}</p>
					</div>
					<div className="flex gap-2">
						{!status.ready && onSkip && <Button variant="ghost" className="h-9" onClick={onSkip}>{t("setup.skip")}</Button>}
						<Button variant="outline" className="h-9" disabled={checking} onClick={onRecheck}>
							{checking ? t("setup.checking") : t("setup.recheck")}
						</Button>
					</div>
				</div>
				<ul className="divide-y" aria-label={t("setup.title")}>
					{tool("ffmpeg", "ffmpeg", "BOPENCUT_FFMPEG")}
					{tool("ytdlp", "yt-dlp", "BOPENCUT_YTDLP")}
					<Row
						state={status.cookies.browser ? "ok" : "optional"}
						title={t("setup.cookies")}
						detail={status.cookies.browser ? t("setup.cookiesChosen", { browser: status.cookies.browser }) : t("setup.cookiesNone")}
					/>
					<Row state={status.ai.connected ? "ok" : "optional"} title={t("setup.ai")} detail={aiDetail}>
						{!status.ai.connected && (
							<>
								<p className="text-muted-foreground text-xs">{t("setup.aiAddress")}</p>
								<Command text={status.ai.address} />
							</>
						)}
						<Button variant="outline" size="sm" className="h-8 self-start" onClick={() => setConnecting(true)}>{t("setup.connectAi")}</Button>
					</Row>
					<Row
						state={status.words.available ? "ok" : "optional"}
						title={t("setup.words")}
						detail={status.words.available ? t("setup.wordsOn") : t("setup.wordsOff")}
					/>
				</ul>
				<Dialog open={connecting} onOpenChange={setConnecting}>
					<DialogContent className="max-w-xl">
						<DialogHeader>
							<DialogTitle>{t("setup.connectAi")}</DialogTitle>
						</DialogHeader>
						<DialogBody className="min-w-0">
							<ConnectAi address={status.ai.address} />
						</DialogBody>
					</DialogContent>
				</Dialog>
			</CardContent>
		</Card>
	);
}
