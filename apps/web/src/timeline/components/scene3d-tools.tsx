"use client";

import { useCallback, useSyncExternalStore } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { AnchorPointIcon, BulbIcon, CameraVideoIcon, PerspectiveIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { Section, SectionContent, SectionField, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Button, TOUCH_HIT_AREA } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { CONTROLLER_ID } from "@/attach/controller";
import { CAMERA_3D_ID } from "@/space3d/camera";
import { LIGHT_PRESETS, type LightPreset } from "@/space3d/light-presets";
import { GROUND_3D_ID, LIGHT_3D_ID } from "@/space3d/lights";
import { sceneHasVisualContent } from "@/timeline/compound";
import { is3dScene, sceneClipsOf } from "@/timeline/scene3d";
import { addTo3dScene, type SceneHost, set3dScene, setLightLook } from "@/timeline/scene3d-actions";
import { cn } from "@/utils/ui";

/** The icon of a 3D scene's camera, lights and ground, and of a controller, which show no picture: on the timeline, in Properties and in the menus that add one. */
export const SCENE_CLIP_ICONS: Readonly<Record<string, IconSvgElement>> = {
	[CAMERA_3D_ID]: CameraVideoIcon,
	[LIGHT_3D_ID]: BulbIcon,
	[GROUND_3D_ID]: PerspectiveIcon,
	[CONTROLLER_ID]: AnchorPointIcon,
};

const ADDS: readonly { definitionId: string; labelKey: StaticMessageKey }[] = [
	{ definitionId: CAMERA_3D_ID, labelKey: "shapes.camera3d" },
	{ definitionId: LIGHT_3D_ID, labelKey: "shapes.light3d" },
	{ definitionId: GROUND_3D_ID, labelKey: "shapes.ground3d" },
];

/** Whether a scene is a 3D one: asked again only when the scenes change, as every compound clip on the timeline asks. */
export function useIs3dScene(sceneId: string): boolean {
	const { scenes } = useEditor();
	const subscribe = useCallback((listener: () => void) => scenes.subscribe(listener), [scenes]);
	const getSnapshot = useCallback(() => is3dScene(scenes.getScenes().find(({ id }) => id === sceneId)), [scenes, sceneId]);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** One ground shows at a time, so a scene that has one is not offered another. */
function useHasGround(sceneId: string): boolean {
	return useEditor((e) => {
		const scene = e.scenes.getScenes().find(({ id }) => id === sceneId);
		return !!scene && sceneClipsOf(scene, GROUND_3D_ID).length > 0;
	});
}

/** A preset's first two light colors. */
function LightSwatch({ preset }: { preset: LightPreset }) {
	const [first, second] = preset.lights.map(({ params }) => String(params.lightColor));
	return <span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border" style={{ backgroundImage: `linear-gradient(135deg, ${first} 35%, ${second} 65%)` }} />;
}

/** Inside a 3D scene, whatever is selected: add a camera, a light or the ground, and pick the lighting. */
export function Scene3dMenu({ sceneId }: { sceneId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const hasGround = useHasGround(sceneId);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="outline" size="sm" data-scene3d-menu className={cn("ml-auto h-6 shrink-0 gap-1 px-2 text-xs pointer-coarse:h-6", TOUCH_HIT_AREA)}>
					<HugeiconsIcon icon={PlusSignIcon} className="size-3!" />
					{t("scene3d.add")}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-52">
				{ADDS.map(({ definitionId, labelKey }) => (
					<DropdownMenuItem key={definitionId} disabled={definitionId === GROUND_3D_ID && hasGround} onSelect={() => addTo3dScene(editor, { sceneId, definitionId })}>
						<HugeiconsIcon icon={SCENE_CLIP_ICONS[definitionId]} />
						{t(labelKey)}
					</DropdownMenuItem>
				))}
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("scene3d.lighting")}</DropdownMenuLabel>
				{LIGHT_PRESETS.map((preset) => (
					<DropdownMenuItem key={preset.id} onSelect={() => setLightLook(editor, { sceneId, preset })}>
						<LightSwatch preset={preset} />
						{t(preset.labelKey)}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * The same in Properties: for the open 3D scene while nothing is selected, and for a compound clip (`host`),
 * which also turns its content into a 3D scene and back.
 */
export function Scene3dSection({ sceneId, host }: { sceneId: string; host?: SceneHost }) {
	const { t } = useI18n();
	const editor = useEditor();
	const on = useIs3dScene(sceneId);
	const hasGround = useHasGround(sceneId);
	const hasPicture = useEditor((e) => sceneHasVisualContent({ scenes: e.scenes.getScenes(), sceneId }));
	if (!on && (!host || !hasPicture)) return null;
	return (
		<Section sectionKey={`${host?.element.id ?? sceneId}:scene3d`}>
			<SectionHeader
				trailing={host && (
					<Switch
						aria-label={t("scene3d.title")}
						checked={on}
						onCheckedChange={(checked) => set3dScene(editor, { sceneId, on: checked })}
					/>
				)}
			>
				<SectionTitle>{t("scene3d.title")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<p className="text-muted-foreground text-xs">{t("scene3d.hint")}</p>
					{on && (
						<>
							<SectionField label={t("scene3d.add")}>
								<div className="flex flex-wrap gap-2">
									{ADDS.map(({ definitionId, labelKey }) => (
										<Button
											key={definitionId}
											variant="outline"
											size="sm"
											data-scene3d-add={definitionId}
											disabled={definitionId === GROUND_3D_ID && hasGround}
											onClick={() => addTo3dScene(editor, { sceneId, definitionId, host })}
										>
											<HugeiconsIcon icon={SCENE_CLIP_ICONS[definitionId]} className="size-4" />
											{t(labelKey)}
										</Button>
									))}
								</div>
							</SectionField>
							<SectionField label={t("scene3d.lighting")}>
								<div className="flex flex-wrap gap-2">
									{LIGHT_PRESETS.map((preset) => (
										<Button key={preset.id} variant="outline" size="sm" data-light-preset={preset.id} onClick={() => setLightLook(editor, { sceneId, preset })}>
											<LightSwatch preset={preset} />
											{t(preset.labelKey)}
										</Button>
									))}
								</div>
								<p className="text-muted-foreground text-xs">{t("scene3d.lightingHint")}</p>
							</SectionField>
						</>
					)}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
