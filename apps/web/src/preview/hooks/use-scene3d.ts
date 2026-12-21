import { useEffect, useReducer, useState, useSyncExternalStore } from "react";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { loadModelTools } from "@/model3d/graphics";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { Scene3dController, type Scene3dDeps } from "@/preview/controllers/scene3d-controller";
import { useFreeView } from "@/preview/free-view-store";
import { type OpenScene3d, readScene3d } from "@/preview/scene3d-reader";
import { useSceneTools } from "@/preview/scene3d-tools-store";

/** The open 3D scene at the playhead; null while it plays, when nothing is drawn over the picture. */
export function useOpenScene3d(): OpenScene3d | null {
	// The free view is not the editor's: a new one is read here.
	useFreeView((state) => state.view);
	return useEditor((e) => (e.playback.getIsPlaying() ? null : readScene3d(e)));
}

/** Models not read yet have a guessed box: shows again once their file is. */
export function useReadModels(scene: OpenScene3d | null): void {
	const [, again] = useReducer((n: number) => n + 1, 0);
	const unread = scene?.unread ?? [];
	const unreadRef = useCommittedRef(unread);
	const ids = unread.map(({ id }) => id).join();
	useEffect(() => {
		if (!ids) return;
		let live = true;
		// The same reading as drawing them: the one that comes second gets the first one's model.
		void loadModelTools()
			.then(({ modelPartNames }) => Promise.allSettled(unreadRef.current.map(({ id, file }) => modelPartNames(id, file))))
			.then(() => { if (live) again(); }, () => undefined);
		return () => { live = false; };
	}, [ids, unreadRef]);
}

/** The handles and the pointer in the open 3D scene. `ringSize`: how far the rings are from the middle, in screen pixels. */
export function useScene3dController({ ringSize, editText, isEditingText }: { ringSize: number } & Pick<Scene3dDeps, "editText" | "isEditingText">) {
	const editor = useEditor();
	const viewport = usePreviewViewport();
	const open = () => {
		const scene = readScene3d(editor);
		if (!scene) throw new Error("No 3D scene is open");
		return scene;
	};
	const depsRef = useCommittedRef<Scene3dDeps>({
		viewport,
		scene: {
			isOpen: () => readScene3d(editor) !== null,
			getSight: () => open().sight,
			getObjects: () => open().objects,
			getTracks: () => open().tracks,
			getTime: () => open().time,
			hitModel: (object, ray) => open().models.hitModel(object, ray),
			getMediaAssets: () => open().models.mediaAssets,
		},
		freeView: {
			isOn: () => open().isFree,
			look: (camera) => useFreeView.getState().lookFrom({ sceneId: open().sceneId, camera }),
		},
		handles: {
			getRingSize: () => ringSize / viewport.getDisplayScale().x,
			getAiming: () => useSceneTools.getState().aiming,
			aim: (elementId) => useSceneTools.getState().aim(elementId),
		},
		selection: {
			get: () => editor.selection.getSelectedElements(),
			set: (elements) => editor.selection.setSelectedElements({ elements: [...elements] }),
			clear: () => editor.selection.clearSelection(),
		},
		timeline: {
			previewElements: (updates, options) => editor.timeline.previewElements({ updates, ...options }),
			commitPreview: () => editor.timeline.commitPreview(),
			beginPreviewGesture: editor.timeline.beginPreviewGesture,
		},
		editText,
		isEditingText,
	});
	const [controller] = useState(() => new Scene3dController(depsRef));
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") controller.cancel(); };
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			controller.cancel();
		};
	}, [controller]);
	const drag = useSyncExternalStore(controller.subscribe, controller.getDrag, controller.getDrag);
	return { controller, drag };
}
