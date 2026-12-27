"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import type { Locale } from "@/i18n/locale";
import { DeleteProjectDialog } from "@/project/components/delete-project-dialog";
import { projectList } from "@/project/project-list";
import type { SameMediaReport } from "@/services/storage/server/same-media";
import type { StorageUsage } from "@/services/storage/server/usage";
import { deleteProjects } from "./projects-tab";

const UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/** A size as Explorer and Finder's list show it: steps of 1024, one decimal from megabytes up. */
export function formatBytes(bytes: number, locale: Locale | string): string {
	let unit = 0;
	let value = bytes;
	while (value >= 1024 && unit < UNITS.length - 1) {
		value /= 1024;
		unit++;
	}
	return new Intl.NumberFormat(locale, { style: "unit", unit: UNITS[unit], unitDisplay: unit === 0 ? "long" : "short", maximumFractionDigits: unit >= 2 ? 1 : 0 }).format(value);
}

type Measured = StorageUsage & { browser: number | null };

/** How much this browser keeps for bopcut (old copies of projects from before they moved to the disk, caches). */
async function browserUsage(): Promise<number | null> {
	try {
		return (await navigator.storage?.estimate?.())?.usage ?? null;
	} catch {
		return null;
	}
}

/**
 * Storage on the Setup tab: each project's size, biggest first, and what bopcut makes again, with Clear.
 * Measured when the person asks, never before: walking every file takes a moment (#1995).
 */
export function StorageCard() {
	const { t, locale } = useI18n();
	const [usage, setUsage] = useState<Measured | null>(null);
	const [measuring, setMeasuring] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
	const size = (bytes: number) => formatBytes(bytes, locale);

	const measure = async () => {
		setMeasuring(true);
		try {
			const response = await fetch("/api/storage/usage", { cache: "no-store" });
			const data = await response.json().catch(() => null);
			if (!response.ok || !data) throw new Error(data?.error ?? `request failed (${response.status})`);
			setUsage({ ...(data as StorageUsage), browser: await browserUsage() });
		} catch (error) {
			toast.error(t("storageCard.failed"), { description: error instanceof Error ? localizeErrorDetail(error.message, t) : undefined });
		} finally {
			setMeasuring(false);
		}
	};
	const clear = async (what: "proxies" | "frames" | "trash", bytes: number) => {
		setBusy(what);
		try {
			const response = what === "proxies"
				? await fetch("/api/proxies", { method: "DELETE" })
				: await fetch("/api/storage/usage/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ what }) });
			// 409: another bopcut server on this computer makes the scrub copies; it clears them.
			if (!response.ok) throw new Error(response.status === 409 ? t("storageCard.otherServer") : `request failed (${response.status})`);
			const freed = what === "proxies" ? bytes : ((await response.json().catch(() => null))?.freed ?? 0);
			toast.success(t("storageCard.cleared", { size: size(freed) }));
			await measure();
		} catch (error) {
			toast.error(t("storageCard.clearFailed"), { description: error instanceof Error ? localizeErrorDetail(error.message, t) : undefined });
		} finally {
			setBusy(null);
		}
	};
	const merge = async () => {
		setBusy("same");
		try {
			const response = await fetch("/api/storage/usage/merge", { method: "POST" });
			const report = await response.json().catch(() => null) as SameMediaReport & { error?: string } | null;
			if (response.status === 409) throw new Error(t("storageCard.sameLater"));
			if (!response.ok || !report) throw new Error(report?.error ?? `request failed (${response.status})`);
			toast.success(report.files ? t("storageCard.cleared", { size: size(report.bytes) }) : t("storageCard.sameNone"), {
				description: report.open.length ? t("storageCard.sameOpen") : report.left ? t("storageCard.sameLeft") : undefined,
			});
			await measure();
		} catch (error) {
			toast.error(t("storageCard.sameFailed"), { description: error instanceof Error ? localizeErrorDetail(error.message, t) : undefined });
		} finally {
			setBusy(null);
		}
	};
	const remove = async (project: { id: string; name: string }) => {
		setDeleting(null);
		setBusy(project.id);
		try {
			await deleteProjects({ ids: [project.id] });
			void projectList.refresh();
			await measure();
		} finally {
			setBusy(null);
		}
	};

	const remakeable = usage && ([
		["proxies", t("storageCard.proxies"), t("storageCard.proxiesHint"), usage.proxies],
		["frames", t("storageCard.frames"), t("storageCard.framesHint"), usage.frames],
		["trash", t("storageCard.trash"), t("storageCard.trashHint"), usage.trash],
	] as const).filter(([what, , , bytes]) => bytes > 0 || what === "proxies");
	const total = usage ? usage.projects.reduce((sum, { bytes }) => sum + bytes, 0) + usage.proxies + usage.frames + usage.trash + usage.exports + (usage.app?.bytes ?? 0) - usage.shared : 0;

	return (
		<Card data-storage-card>
			<CardContent className="flex flex-col gap-3 p-4">
				<div className="flex flex-col gap-1">
					<h3 className="font-medium">{t("storageCard.title")}</h3>
					<p className="text-muted-foreground text-sm">
						{usage ? t(usage.whole ? "storageCard.total" : "storageCard.totalAtLeast", { size: size(total) }) : t("storageCard.hint")}
					</p>
				</div>
				{usage && (
					<>
						<section className="flex flex-col gap-1" aria-label={t("storageCard.projects")}>
							<h4 className="text-muted-foreground text-xs font-medium uppercase">{t("storageCard.projects")}</h4>
							{usage.projects.length === 0 && <p className="text-muted-foreground text-sm">{t("storageCard.noProjects")}</p>}
							{usage.projects.map((project) => (
								<div key={project.id} data-storage-project={project.id} className="flex items-center gap-2 text-sm">
									<span className="min-w-0 flex-1 truncate" title={project.name}>{project.name}</span>
									{project.versions > 0 && <span className="text-muted-foreground hidden text-xs sm:inline">{t("storageCard.versions", { size: size(project.versions) })}</span>}
									<span className="w-20 shrink-0 text-right tabular-nums">{size(project.bytes)}</span>
									<Button asChild variant="text" size="text" className="text-xs">
										<Link href={`/editor/${project.id}`}>{t("storageCard.open")}</Link>
									</Button>
									<Button variant="text" size="text" className="text-destructive text-xs" disabled={busy === project.id} onClick={() => setDeleting(project)}>
										{t("storageCard.delete")}
									</Button>
								</div>
							))}
						</section>
						{usage.same > 0 && (
							<div data-storage-part="same" className="flex items-center gap-2 text-sm">
								<span className="min-w-0 flex-1" title={t("storageCard.sameHint")}>{t("storageCard.same")}</span>
								<span className="shrink-0 text-right tabular-nums">{t("storageCard.upTo", { size: size(usage.same) })}</span>
								<Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void merge()} data-storage-merge>
									{t(busy === "same" ? "storageCard.merging" : "storageCard.merge")}
								</Button>
							</div>
						)}
						<section className="flex flex-col gap-1" aria-label={t("storageCard.remakeable")}>
							<h4 className="text-muted-foreground text-xs font-medium uppercase">{t("storageCard.remakeable")}</h4>
							{remakeable?.map(([what, label, hint, bytes]) => (
								<div key={what} data-storage-part={what} className="flex items-center gap-2 text-sm">
									<span className="min-w-0 flex-1" title={hint}>{label}</span>
									<span className="w-20 shrink-0 text-right tabular-nums">{size(bytes)}</span>
									<Button variant="outline" size="sm" disabled={bytes === 0 || busy !== null} onClick={() => void clear(what, bytes)} data-storage-clear={what}>
										{t("storageCard.clear")}
									</Button>
								</div>
							))}
						</section>
						<section className="flex flex-col gap-1" aria-label={t("storageCard.other")}>
							<h4 className="text-muted-foreground text-xs font-medium uppercase">{t("storageCard.other")}</h4>
							{([
								["exports", t("storageCard.exports"), usage.exports],
								...(usage.app ? [["app", t("storageCard.app"), usage.app.bytes] as const] : []),
								...(usage.browser !== null ? [["browser", t("storageCard.browser"), usage.browser] as const] : []),
							] as const).map(([what, label, bytes]) => (
								<div key={what} data-storage-part={what} className="flex items-center gap-2 text-sm">
									<span className="min-w-0 flex-1">{label}</span>
									<span className="w-20 shrink-0 text-right tabular-nums">{size(bytes)}</span>
								</div>
							))}
						</section>
					</>
				)}
				<div>
					<Button variant="outline" size="sm" disabled={measuring || busy !== null} onClick={() => void measure()} data-storage-measure>
						{t(measuring ? "storageCard.measuring" : usage ? "storageCard.measureAgain" : "storageCard.measure")}
					</Button>
				</div>
			</CardContent>
			<DeleteProjectDialog
				isOpen={deleting !== null}
				onOpenChange={(open) => { if (!open) setDeleting(null); }}
				onConfirm={() => { if (deleting) void remove(deleting); }}
				projectNames={deleting ? [deleting.name] : []}
			/>
		</Card>
	);
}
