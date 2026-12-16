"use client";

import { useI18n } from "@/i18n/provider";
import { Fragment, useMemo } from "react";
import { useEditor } from "@/editor/use-editor";
import { cn } from "@/utils/ui";
import { Button } from "@/components/ui/button";
import {
	Breadcrumb,
	BreadcrumbItem,
	BreadcrumbLink,
	BreadcrumbList,
	BreadcrumbPage,
	BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { ArrowLeft01Icon, Layers01Icon, ThreeDViewIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { is3dScene } from "@/timeline/scene3d";
import { Scene3dMenu } from "./scene3d-tools";
import { TIMELINE_COMPOUND_THEME } from "./theme";

/** Shown while a compound clip is open: Main › Compound clip 2 › …, ancestors clickable; in a 3D scene also what can be added to it. */
export function CompoundBreadcrumb() {
	const { t } = useI18n();
	const editor = useEditor();
	const scenes = useEditor((e) => e.scenes.getScenes());
	const activeScene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const path = useMemo(
		() => (scenes && activeScene ? editor.scenes.getCompoundPath() : []),
		[editor, scenes, activeScene],
	);

	if (path.length < 2) return null;
	const space3d = is3dScene(activeScene);

	return (
		<div className="flex h-8 shrink-0 items-center gap-1 border-b px-2">
			<Button
				variant="text"
				size="icon"
				className="size-6"
				aria-label={t("timeline.backToParent")}
				title={t("timeline.backToParent")}
				onClick={() => editor.scenes.exitCompound()}
			>
				<HugeiconsIcon icon={ArrowLeft01Icon} size={14} />
			</Button>
			<Breadcrumb aria-label={t("timeline.compoundPath")} className={space3d ? "min-w-0 overflow-hidden" : undefined}>
				<BreadcrumbList className={cn("gap-1 text-xs sm:gap-1.5", space3d && "flex-nowrap whitespace-nowrap")}>
					{path.map((crumb, index) => (
						<Fragment key={crumb.sceneId}>
							{index > 0 && <BreadcrumbSeparator />}
							<BreadcrumbItem>
								{index === path.length - 1 ? (
									<BreadcrumbPage className="flex items-center gap-1 font-medium">
										<HugeiconsIcon
											icon={space3d ? ThreeDViewIcon : Layers01Icon}
											size={12}
											style={{ color: TIMELINE_COMPOUND_THEME.accentColor }}
										/>
										{crumb.name}
									</BreadcrumbPage>
								) : (
									<BreadcrumbLink asChild>
										<button
											type="button"
											className="cursor-pointer"
											onClick={() =>
												void editor.scenes.switchToScene({ sceneId: crumb.sceneId })
											}
										>
											{crumb.name}
										</button>
									</BreadcrumbLink>
								)}
							</BreadcrumbItem>
						</Fragment>
					))}
				</BreadcrumbList>
			</Breadcrumb>
			{space3d && activeScene && <Scene3dMenu sceneId={activeScene.id} />}
		</div>
	);
}
