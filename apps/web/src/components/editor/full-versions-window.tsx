"use client";

import { Cancel01Icon, Download04Icon, MinusSignIcon, RotateClockwiseIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { fetchStatus, needsSetup } from "@/media/fetch-status";
import { type FullVersion, getFullVersion, stopFullVersion, useFullVersions } from "@/media/full-versions";

/** What one download is doing, in words. */
export function fullVersionStatus(t: ReturnType<typeof useI18n>["t"], { state, progress, error }: Pick<FullVersion, "state" | "progress" | "error">): string {
	switch (state) {
		case "waiting": return t("fullVersion.waiting");
		case "fetching": return progress ? fetchStatus(t, progress) : t("fullVersion.starting");
		case "placing": return t("fullVersion.placing");
		case "done": return t("fullVersion.done");
		case "failed": return error ? localizeErrorDetail(error, t) : t("fullVersion.failed");
	}
}

/**
 * The full quality of dropped online videos on its way, in a small window over the corner of the editor, so the
 * person sees how far it is and goes on working. It opens by itself, folds into a pill, and is gone when nothing
 * is left to say.
 */
export function FullVersionsWindow() {
	const { t } = useI18n();
	const { items, minimized } = useFullVersions();
	if (!items.length) return null;
	const running = items.find(({ state }) => state === "fetching") ?? items[0];
	const left = items.filter(({ state }) => state !== "done").length;

	if (minimized) {
		const percent = running.progress?.fraction;
		return (
			<button
				type="button"
				data-full-versions="minimized"
				aria-label={t("fullVersion.show")}
				onClick={() => useFullVersions.setState({ minimized: false })}
				className="fixed bottom-5 left-5 z-50 flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs shadow-lg"
			>
				<HugeiconsIcon icon={running.state === "done" ? Tick02Icon : Download04Icon} className="size-3.5" />
				<span className="tabular-nums">{percent != null && running.state === "fetching" ? t("fullVersion.pill", { percent: Math.floor(percent * 100) }) : t("fullVersion.title")}</span>
			</button>
		);
	}
	return (
		<section
			aria-label={t("fullVersion.title")}
			data-full-versions="open"
			className="fixed bottom-5 left-5 z-50 flex w-80 max-w-[calc(100vw-2.5rem)] flex-col rounded-xl border bg-card shadow-lg"
		>
			<header className="flex items-center gap-2 border-b py-1.5 pr-1.5 pl-3">
				<HugeiconsIcon icon={Download04Icon} className="size-4 shrink-0" />
				<h2 className="min-w-0 flex-1 truncate text-sm font-medium">{t("fullVersion.title")}</h2>
				{left > 1 && <span className="text-muted-foreground text-xs tabular-nums">{left}</span>}
				<Button type="button" variant="ghost" size="icon" className="size-7" aria-label={t("fullVersion.minimize")} onClick={() => useFullVersions.setState({ minimized: true })}>
					<HugeiconsIcon icon={MinusSignIcon} className="size-4" />
				</Button>
			</header>
			<ul className="flex max-h-60 flex-col overflow-y-auto">
				{items.map((item) => <FullVersionRow key={item.mediaId} item={item} />)}
			</ul>
			{items.some(({ state }) => state === "fetching" || state === "waiting") && (
				<p className="text-muted-foreground border-t px-3 py-2 text-xs">{t("fullVersion.hint")}</p>
			)}
		</section>
	);
}

function FullVersionRow({ item }: { item: FullVersion }) {
	const { t } = useI18n();
	const { mediaId, name, thumbnailUrl, state, progress, error } = item;
	const status = fullVersionStatus(t, item);
	const busy = state === "fetching" || state === "placing";
	return (
		<li className="flex items-center gap-2.5 px-3 py-2.5" data-full-version={state}>
			{thumbnailUrl
				? <img src={thumbnailUrl} alt="" className="aspect-video w-14 shrink-0 rounded-sm bg-black object-contain" />
				: <span className="bg-accent aspect-video w-14 shrink-0 rounded-sm" />}
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<span className="truncate text-xs font-medium" title={name}>{name}</span>
				{busy && <Progress className="h-1.5" aria-label={name} value={progress?.fraction != null ? progress.fraction * 100 : null} />}
				<span className={state === "failed" ? "text-destructive line-clamp-3 text-xs" : "text-muted-foreground truncate text-xs tabular-nums"}>{status}</span>
				{state === "failed" && error && needsSetup(error) && (
					<a href="/?tab=setup" target="_blank" rel="noreferrer" className="text-primary text-xs underline underline-offset-2">{t("setup.open")}</a>
				)}
			</div>
			{state === "failed" && (
				<Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t("fullVersion.again", { name })} title={t("common.retry")} onClick={() => getFullVersion(mediaId)}>
					<HugeiconsIcon icon={RotateClockwiseIcon} className="size-4" />
				</Button>
			)}
			{(state === "fetching" || state === "waiting" || state === "failed") && (
				<Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t("fullVersion.stop", { name })} title={t("fullVersion.stopShort")} onClick={() => stopFullVersion(mediaId)}>
					<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
				</Button>
			)}
		</li>
	);
}
