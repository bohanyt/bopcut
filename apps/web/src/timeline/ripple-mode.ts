// Whether edits close the gap they leave. A new Editing project starts with that on for Main (#1722) and is marked
// so (TProjectSettings.ripplesMain): there the toolbar's button switches Main's. In every other project it switches
// ripple editing on any track, off until the person turns it on. Both choices are remembered on this device.
import { useEditor } from "@/editor/use-editor";
import type { RippleScope } from "@/ripple";
import { useTimelineStore } from "./timeline-store";

export function useRippleMode(): { scope: RippleScope; onMain: boolean; toggle: () => void } {
	const onMain = useEditor((editor) => editor.project.getActiveOrNull()?.settings.ripplesMain === true);
	const any = useTimelineStore((state) => state.rippleEditingEnabled), main = useTimelineStore((state) => state.mainRippleEnabled);
	const toggleAny = useTimelineStore((state) => state.toggleRippleEditing), toggleMain = useTimelineStore((state) => state.toggleMainRipple);
	return onMain ? { scope: main ? "main" : "off", onMain, toggle: toggleMain } : { scope: any ? "all" : "off", onMain, toggle: toggleAny };
}
