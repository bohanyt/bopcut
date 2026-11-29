"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";

// Open /agent to load an agent draft (AGENT_WORKSPACE/bundle) as a new OpenCut project.
import { useBundleImport } from "@/agent/use-bundle-import";

export default function AgentImport() {
	const { t } = useI18n();
	const { run, status, errorDetail, busy } = useBundleImport();
	return (
		<main className="bg-background flex h-screen w-screen flex-col items-center justify-center gap-4">
			<h1 className="text-2xl font-semibold">{t("agentImport.title")}</h1>
			<p className="text-muted-foreground max-w-md text-center text-sm">
				{t("agentImport.intro")}
			</p>
			<button type="button" disabled={busy} onClick={run} className="bg-primary text-primary-foreground rounded-md px-5 py-2 font-medium disabled:opacity-50">
				{busy ? t("agentImport.busy") : t("agentImport.action")}
			</button>
			<p className="text-muted-foreground text-sm" role="status">
				{errorDetail === null ? status : null}
			</p>
			{/* A failure is announced with its reason, which is shown, not folded away. */}
			{errorDetail !== null && (
				<div role="alert" className="text-muted-foreground max-w-md break-words text-center text-sm">
					<p>{t("agentImport.failed")}</p>
					<p>{localizeErrorDetail(errorDetail, t)}</p>
				</div>
			)}
		</main>
	);
}
