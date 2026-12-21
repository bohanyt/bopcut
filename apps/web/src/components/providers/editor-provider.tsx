"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Loader2 } from "lucide-react";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useKeybindingsListener } from "@/actions/use-keybindings";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { useRippleMode } from "@/timeline/ripple-mode";
import { useEditorActions } from "@/actions/use-editor-actions";
import { rendererDevice } from "@/services/renderer/renderer-device";
import { useProjectSync } from "@/sync/use-project-sync";
import { useProjectLayout } from "@/editor/project-layout";
import { MissingProject } from "@/project/components/missing-project";
import { ProjectNotFoundError } from "@/project/not-found";
import { watchHiddenExport } from "@/agent/preview-use";
import { onTabStreamMessage, readProjectStreamEvent } from "@/agent/tab-stream";
import { showStoredWords } from "@/recording/take-words";
import { startBlenderSaves } from "@/editing/open-in-blender";
import { startFullVersions } from "@/media/full-versions";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SOCIAL_LINKS } from "@/site/social";
import { releaseTextScratch } from "@/text/draw-styled";

interface EditorProviderProps {
	projectId: string;
	children: React.ReactNode;
}

export function EditorProvider({ projectId, children }: EditorProviderProps) {
	const { t } = useI18n();
	const activeProject = useEditor((e) => e.project.getActiveOrNull());
	const [isLoading, setIsLoading] = useState(true);
	const [error, setError] = useState<{ key: "projects.loadFailed"; detail?: string } | null>(null);
	// Not there (deleted, or a wrong link): the page says so instead of making a new project in its place.
	const [missing, setMissing] = useState(false);
	// Raised by Retry after a failed load: the project loads again.
	const [attempt, setAttempt] = useState(0);
	const setLoadingProject = useKeybindingsStore((state) => state.setLoadingProject);

	useEffect(() => {
		setLoadingProject(isLoading);
	}, [isLoading, setLoadingProject]);

	// Files gone from the project folder (or put back) show when the tab comes back into view, as a
	// video editor marks media offline: one look at the folder each time, never on a timer.
	useEffect(() => {
		const media = EditorCore.getInstance().media;
		const check = () => {
			if (document.visibilityState === "visible") void media.checkStoredMedia({ projectId });
			// A hidden tab draws nothing: shadowed text's scratch surfaces are let go until it shows again.
			else releaseTextScratch();
		};
		window.addEventListener("focus", check);
		document.addEventListener("visibilitychange", check);
		return () => {
			window.removeEventListener("focus", check);
			document.removeEventListener("visibilitychange", check);
		};
	}, [projectId]);

	// A rename or delete of this project made elsewhere (another tab or device, the project list, an
	// agent) comes on the stream the tab already holds: the name changes here, and a deleted project
	// shows as missing, as after a reload, instead of a timeline that can no longer be saved.
	useEffect(
		() =>
			onTabStreamMessage((id, event, data) => {
				if (id !== projectId) return;
				if (event === "words") {
					void showStoredWords(EditorCore.getInstance(), projectId, data).catch((error) => console.error("Words an agent got could not be read:", error));
					return;
				}
				if (event !== "project") return;
				const change = readProjectStreamEvent(data);
				const { project } = EditorCore.getInstance();
				if (!change) return;
				if ("deleted" in change) {
					const { playback } = EditorCore.getInstance();
					if (playback.getIsPlaying()) playback.pause();
					if (project.deletedElsewhere(projectId)) setMissing(true);
				} else project.renamedElsewhere({ id: projectId, ...change });
			}),
		[projectId],
	);

	useEffect(() => watchHiddenExport(), []);

	// The full quality of online videos edited as a light version, in the background. A hidden page is closed too soon for it.
	useEffect(() => {
		const editor = EditorCore.getInstance();
		return editor.renderOnly ? undefined : startFullVersions({ editor, projectId });
	}, [projectId]);

	// A model saved in Blender (Open in Blender on a 3D clip) comes on the same stream.
	useEffect(() => startBlenderSaves({ editor: EditorCore.getInstance(), projectId }), [projectId]);

	useEffect(() => {
		let cancelled = false;
		const editor = EditorCore.getInstance();

		const loadProject = async () => {
			try {
				setIsLoading(true);
				setMissing(false);
				setError(null);
				void rendererDevice.start();
				await editor.project.loadProject({ id: projectId });

				if (cancelled) return;

				setIsLoading(false);
			} catch (err) {
				if (cancelled) return;

				if (err instanceof ProjectNotFoundError) {
					// The project open before (a move inside the app) does not stay behind this page, where an
					// agent could still edit it; its unsaved edits are written as on Exit.
					if (editor.project.getActiveOrNull()) editor.project.closeProject();
					setMissing(true);
					setIsLoading(false);
				} else {
					const wasmPanic = (window as Window & { __wasmPanic?: string })
						.__wasmPanic;
					if (wasmPanic) {
						delete (window as Window & { __wasmPanic?: string }).__wasmPanic;
						setError({ key: "projects.loadFailed", detail: wasmPanic });
					} else {
						setError({ key: "projects.loadFailed", detail: err instanceof Error ? err.message : undefined });
					}
					setIsLoading(false);
				}
			}
		};

		loadProject();

		return () => {
			cancelled = true;
			if (editor.project.getActiveOrNull()?.metadata.id === projectId) {
				void editor.voiceOver.finishForNavigation();
			}
			if (editor.playback.getIsPlaying()) editor.playback.pause();
		};
	}, [projectId, attempt]);

	if (error) {
		return <ProjectLoadFailed message={t(error.key)} detail={error.detail && localizeErrorDetail(error.detail, t)} onRetry={() => setAttempt((count) => count + 1)} />;
	}

	if (missing) return <MissingProject />;

	if (isLoading) {
		return (
			<div className="bg-background flex h-dvh w-screen items-center justify-center">
				<div className="flex flex-col items-center gap-4">
					<Loader2 className="text-muted-foreground size-8 animate-spin" />
					<p className="text-muted-foreground text-sm">{t("editor.loadingProject")}</p>
				</div>
			</div>
		);
	}

	if (!activeProject) {
		return (
			<div className="bg-background flex h-dvh w-screen items-center justify-center">
				<div className="flex flex-col items-center gap-4">
					<Loader2 className="text-muted-foreground size-8 animate-spin" />
					<p className="text-muted-foreground text-sm">{t("editor.exitingProject")}</p>
				</div>
			</div>
		);
	}

	return (
		<>
			<EditorRuntimeBindings />
			{children}
		</>
	);
}

function EditorRuntimeBindings() {
	const editor = useEditor();
	// Other tabs' changes to this project, live (when the server syncs).
	useProjectSync();
	// Each project opens where it was left, or where its pipeline starts.
	useProjectLayout();
	const thumbnailSession = useEditor((e) => e.project.getIsLoading() ? null : e.project.getSession());
	const graphics = useSyncExternalStore(rendererDevice.subscribe, rendererDevice.getSnapshot, rendererDevice.getSnapshot);
	const { scope: rippleScope } = useRippleMode();

	useEffect(() => {
		editor.command.rippleScope = rippleScope;
	}, [editor, rippleScope]);

	useEffect(() => {
		if (thumbnailSession !== null && graphics.state === "ready") {
			void editor.project.ensureThumbnail({ session: thumbnailSession });
		}
	}, [editor, thumbnailSession, graphics.state]);

	// Leaving the page with unsaved changes is guarded by the save manager itself (also after the editor
	// page is gone, while a closed project's last changes are written).

	useEditorActions();
	useKeybindingsListener();
	return null;
}

/**
 * A project that could not be opened: what went wrong, and a way on from here (load it again, go back
 * to the projects, or report it) instead of a dead end.
 */
export function ProjectLoadFailed({ message, detail, onRetry }: { message: string; detail?: string; onRetry: () => void }) {
	const { t } = useI18n();
	const router = useRouter();
	const back = () => {
		// A load can fail after the project became the open one: it does not stay open (saving, editable by an
		// agent) behind the project list, as on Exit.
		const { project } = EditorCore.getInstance();
		if (project.getActiveOrNull()) project.closeProject();
		router.replace("/");
	};
	return (
		<div className="bg-background flex h-dvh w-screen items-center justify-center p-4">
			<div role="alert" className="flex max-w-md flex-col items-center gap-3 text-center">
				<p className="text-destructive text-sm font-medium">{message}</p>
				{detail && <p className="text-muted-foreground text-sm break-words">{detail}</p>}
				<div className="flex flex-wrap justify-center gap-2 pt-1">
					<Button onClick={onRetry}>{t("common.retry")}</Button>
					{/* Replace: Back does not come back to the project that failed. */}
					<Button variant="outline" onClick={back}>{t("projects.backToProjects")}</Button>
					<Button variant="ghost" asChild>
						<a href={`${SOCIAL_LINKS.github}/issues`} target="_blank" rel="noopener noreferrer">{t("editor.reportProblem")}</a>
					</Button>
				</div>
			</div>
		</div>
	);
}
