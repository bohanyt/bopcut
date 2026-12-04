"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { Button } from "@/components/ui/button";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";

/**
 * The editor's page for a project that is not there: deleted (also after Back, delete, Forward) or a
 * wrong link. It says so and opens or creates nothing by itself (#1169); a new project is one click.
 */
export function MissingProject() {
	const { t } = useI18n();
	const router = useRouter();
	const [creating, setCreating] = useState(false);

	const create = async () => {
		setCreating(true);
		try {
			const id = await EditorCore.getInstance().project.createNewProject({ name: t("editor.untitled") });
			router.replace(`/editor/${id}`);
		} catch (error) {
			toast.error(t("projects.createFailed"), {
				description: error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain"),
			});
			setCreating(false);
		}
	};

	return (
		<div className="bg-background flex h-screen w-screen items-center justify-center p-4">
			<div className="flex max-w-sm flex-col items-center gap-3 text-center">
				<h1 className="text-base font-medium">{t("projects.notFound")}</h1>
				<p className="text-muted-foreground text-sm">{t("projects.notFoundDetail")}</p>
				<div className="flex flex-wrap justify-center gap-2">
					{/* Replace: Back and Forward do not come back to the missing project's address. */}
					<Button variant="outline" onClick={() => router.replace("/")}>{t("projects.backToProjects")}</Button>
					<Button onClick={() => void create()} disabled={creating}>{t("projects.newProject")}</Button>
				</div>
			</div>
		</div>
	);
}
