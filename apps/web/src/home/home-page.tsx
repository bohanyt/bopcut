"use client";

import { useCallback, useEffect, useState } from "react";
import type { Inbox } from "@/agent/inbox-types";
import { ChangelogNotification } from "@/changelog/components/changelog-notification";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LanguageSwitch } from "@/i18n/language-switch";
import { useI18n } from "@/i18n/provider";
import { projectList } from "@/project/project-list";
import { AccountsTab } from "./accounts-tab";
import { AgentTab } from "./agent-tab";
import { NewProjectButton, OpenProjectFileButton, ProjectsSearchBar, ProjectsTab, ProjectsViewModes } from "./projects-tab";

const TABS = ["projects", "agent", "setup"] as const;
export type HomeTab = (typeof TABS)[number];
/** Remembered once the person carried on to the projects with Setup not complete. */
export const SETUP_SKIPPED_KEY = "bopcut.setupSkipped";

/** The tab a link asks for (`/?tab=agent`); Projects otherwise. The old `?tab=accounts` is Setup. */
export const tabFromSearch = (search: string): HomeTab => {
	const tab = new URLSearchParams(search).get("tab");
	if (tab === "accounts") return "setup";
	return TABS.find((name) => name === tab) ?? "projects";
};

function setupSkipped(): boolean {
	try {
		return localStorage.getItem(SETUP_SKIPPED_KEY) === "1";
	} catch {
		return false;
	}
}

/** The agent's inbox, read when the page opens and when it is shown again (no polling). */
function useInbox() {
	const [inbox, setInbox] = useState<Inbox | null>(null);
	const [failed, setFailed] = useState<string | null>(null);
	const refresh = useCallback(async () => {
		try {
			const response = await fetch("/api/agent/inbox", { cache: "no-store" });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			setInbox(await response.json());
			setFailed(null);
		} catch (error) {
			setFailed(error instanceof Error ? error.message : String(error));
		}
	}, []);
	useEffect(() => {
		void refresh();
		const onVisible = () => {
			if (document.visibilityState === "visible") void refresh();
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	}, [refresh]);
	return { inbox, failed, refresh };
}

/** The first page: the person's projects, and what an agent made for them. */
export function HomePage() {
	const { t } = useI18n();
	const [tab, setTab] = useState<HomeTab>("projects");
	const { inbox, failed, refresh } = useInbox();

	useEffect(() => {
		const asked = new URLSearchParams(window.location.search).has("tab");
		setTab(tabFromSearch(window.location.search));
		// Until what bopcut needs is there, the home page opens on Setup (unless the person skipped it).
		if (asked || setupSkipped()) return;
		void fetch("/api/agent/setup", { cache: "no-store" })
			.then((response) => (response.ok ? response.json() : null))
			.then((status: { ready?: boolean } | null) => {
				if (status && status.ready === false) setTab((current) => (current === "projects" ? "setup" : current));
			}, () => {});
	}, []);
	// Both tabs show projects: the agent's drafts are named after theirs. The editor keeps the list current
	// in this tab, also while the person is in a project; another tab, window, the agent or the CLI can
	// make, rename or delete projects too, so the list is read again when the person comes back to this
	// tab or window (#1164), and each time this page opens again (from a project, say). Leaving (the tab
	// hidden or the window blurred) arms one read; coming back (shown or focused, which a tab switch fires
	// both of) takes it. Never on a timer.
	useEffect(() => {
		// After this task, so React's second run in development (right after cleaning up the first) reads once.
		let opened = true;
		queueMicrotask(() => {
			if (opened) void (projectList.isListed() ? projectList.refresh() : projectList.load());
		});
		// Opened in a window that is not focused: focusing it is a return too.
		let away = document.visibilityState !== "visible" || !document.hasFocus();
		const leave = () => { away = true; };
		const back = () => {
			if (!away || document.visibilityState !== "visible") return;
			away = false;
			void projectList.refresh();
		};
		const shown = () => (document.visibilityState === "visible" ? back() : leave());
		document.addEventListener("visibilitychange", shown);
		window.addEventListener("blur", leave);
		window.addEventListener("focus", back);
		return () => {
			opened = false;
			document.removeEventListener("visibilitychange", shown);
			window.removeEventListener("blur", leave);
			window.removeEventListener("focus", back);
		};
	}, []);

	const select = (value: string) => {
		const next = tabFromSearch(`tab=${value}`);
		setTab(next);
		const url = new URL(window.location.href);
		if (next === "projects") url.searchParams.delete("tab");
		else url.searchParams.set("tab", next);
		window.history.replaceState(null, "", url);
	};
	const waiting = inbox ? Number(inbox.bundle !== null) + Number(inbox.draft !== null) : 0;
	const projects = tab === "projects";

	return (
		<div className="bg-background min-h-screen">
			<ChangelogNotification />
			<Tabs value={tab} onValueChange={select}>
				<header className="sticky top-0 z-20 px-4 sm:px-8 bg-background flex flex-col gap-2">
					{/* Too narrow for the tabs and the buttons side by side: the buttons wrap to a row below. */}
					<div className="flex min-h-16 flex-wrap items-center justify-between gap-2 pt-2 sm:gap-3">
						<div className="flex max-w-full items-center gap-3 md:gap-5">
							<TabsList aria-label={t("home.tabs")} className="min-w-0 overflow-x-auto">
								<TabsTrigger value="projects" className="h-9 px-2.5 sm:px-3">{t("home.projectsTab")}</TabsTrigger>
								<TabsTrigger
									value="agent"
									className="h-9 gap-1.5 px-2.5 sm:px-3"
									aria-label={waiting ? t("home.agentTabWaiting", { count: waiting }) : undefined}
								>
									{t("home.agentTab")}
									{waiting > 0 && (
										<span aria-hidden="true" className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs leading-5">
											{waiting}
										</span>
									)}
								</TabsTrigger>
								<TabsTrigger value="setup" className="h-9 px-2.5 sm:px-3">{t("home.setupTab")}</TabsTrigger>
							</TabsList>
							{projects && <ProjectsViewModes />}
						</div>
						<div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3 md:gap-4">
							{projects && <ProjectsSearchBar className="hidden md:block" />}
							<LanguageSwitch />
							{projects && <OpenProjectFileButton />}
							{projects && <NewProjectButton />}
						</div>
					</div>
					{projects && <ProjectsSearchBar className="block md:hidden mb-4" />}
				</header>
				{/* Both stay mounted: switching tabs keeps the list's scroll, selection and thumbnails. */}
				<TabsContent forceMount value="projects" hidden={tab !== "projects"}>
					<ProjectsTab />
				</TabsContent>
				<TabsContent forceMount value="agent" hidden={tab !== "agent"}>
					<AgentTab inbox={inbox} failed={failed} onRetry={() => void refresh()} />
				</TabsContent>
				<TabsContent forceMount value="setup" hidden={tab !== "setup"}>
					<AccountsTab
						active={tab === "setup"}
						onSkip={() => {
							try {
								localStorage.setItem(SETUP_SKIPPED_KEY, "1");
							} catch {
								// Private window: it asks again next time.
							}
							select("projects");
						}}
					/>
				</TabsContent>
			</Tabs>
		</div>
	);
}
