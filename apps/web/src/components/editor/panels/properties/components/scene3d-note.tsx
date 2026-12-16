import { useI18n } from "@/i18n/provider";

/** One line over a clip's settings: whose camera and lights a 3D model uses in a 3D scene, or that a camera, light or ground does nothing outside one. */
export function Scene3dNote({ id, oneLight = false }: { id: "modelNote" | "onlyInside"; oneLight?: boolean }) {
	const { t } = useI18n();
	return (
		<p role="note" data-scene3d-note={id} className="text-muted-foreground px-4 pt-4 text-xs">
			{t(`scene3d.${id}`)}
			{oneLight && ` ${t("scene3d.oneLight")}`}
		</p>
	);
}
