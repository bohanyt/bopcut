import { useEffect } from "react";
import { invokeAction } from "@/actions";
import { useEditor } from "@/editor/use-editor";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { chooseAngleWithKey } from "@/multicam/choose-angle";
import { nudgeFineTrimWithKey } from "@/timeline/fine-trim-nudge";
import { EDITOR_UNDO_FIELD, followFocusOrigin, isKeyForFocusedControl, isTypableDOMElement } from "@/utils/browser";

/**
 * Edits and switches that run once per key press: a held key's repeats would repeat the edit, or flip the
 * switch back and forth (each flip of a bookmark, mute or hide is also an Undo step).
 */
const ONE_SHOT_ACTIONS: ReadonlySet<string> = new Set([
	"record-voice-over", "split", "split-selected", "split-left", "split-left-close", "split-right", "freeze-frame", "make-cover", "add-transition", "slow-down-here", "close-gap", "delete-selected",
	"ripple-trim-left", "ripple-trim-right", "ripple-delete-selected",
	"duplicate-selected", "paste-copied", "paste-attributes", "cut-selected", "shuttle-forward", "shuttle-backward", "create-compound", "break-apart-compound",
	"group-selected", "ungroup-selected", "attach-selected", "detach-selected",
	// Space held would start and stop playback on every repeat; N, U and a tool's key would flip back and forth.
	"toggle-play", "toggle-snapping", "toggle-keyframe-lanes", "roll-tool", "slip-tool", "slide-tool", "pointer-tool",
	// After the cut the marks are cleared: a repeat would say to mark In and Out first.
	"cut-marked-range",
	// During playback a held I or O would keep moving its mark, and a later In drops the Out before it.
	"mark-in", "mark-out",
	// A repeat reads the selection the press just made: an empty one would pick on every track.
	"select-left-on-selected-tracks", "select-right-on-selected-tracks",
	// Esc with nothing to cancel leaves a compound clip: a held Esc would leave every level up to the top.
	"cancel-interaction",
	// A held M would add the marker and take it off again.
	"toggle-bookmark",
	// No key in bopcut's own style (some editor styles give one), or a person gives them one in Shortcuts.
	"toggle-elements-muted-selected", "toggle-elements-visibility-selected", "toggle-source-audio", "toggle-ripple-editing",
	"exit-compound", "put-in-3d-scene", "scene3d-free-view",
]);

/**
 * Undo and Redo still work while a popover or menu is open, as the toolbar's buttons do. Other
 * shortcuts stay off there, and every shortcut stays off under a modal dialog or sheet.
 */
const UNDER_POPOVER_ACTIONS: ReadonlySet<string> = new Set(["undo", "redo"]);
/**
 * Keys the browser would take for itself (Ctrl+G is its find-next): outside text fields they never
 * reach it, also when the editor does nothing with them (under a menu, while a project loads).
 */
const KEPT_FROM_BROWSER_ACTIONS: ReadonlySet<string> = new Set(["group-selected", "ungroup-selected"]);
const isModalOpen = () => document.querySelector("[data-modal-overlay][data-state='open']") !== null;

/**
 * a composable that hooks to the caller component's
 * lifecycle and hooks to the keyboard events to fire
 * the appropriate actions based on keybindings
 */

export function useKeybindingsListener() {
	const editor = useEditor();
	const {
		keybindings,
		getKeybindingString,
		overlayDepth,
		isLoadingProject,
		isRecording,
	} = useKeybindingsStore();

	useEffect(() => {
		// Whether the focused control was reached with a key, for keys it takes over (see isKeyForFocusedControl).
		followFocusOrigin(document);
		const eventOptions: AddEventListenerOptions = { capture: true };
		const handleKeyDown = (ev: KeyboardEvent) => {
			if (ev.isComposing) return;
			const normalizedKey = (ev.key ?? "").toLowerCase();
			const binding = getKeybindingString(ev);
			const boundAction = binding ? keybindings.get(binding) : undefined;
			const activeElement = document.activeElement;
			const isTextInput =
				activeElement instanceof HTMLElement &&
				isTypableDOMElement({ element: activeElement });
			if (boundAction && KEPT_FROM_BROWSER_ACTIONS.has(boundAction) && !isTextInput) ev.preventDefault();

			if (isLoadingProject || isRecording) {
				return;
			}
			if (overlayDepth > 0 && !(boundAction && UNDER_POPOVER_ACTIONS.has(boundAction) && !isModalOpen())) {
				return;
			}
			if ((editor.voiceOver.isCapturing() || editor.voiceOver.isOpening()) && (
				normalizedKey === "escape" && editor.voiceOver.getSnapshot().phase !== "recording" ||
				// On the button that starts the take over, Space presses that.
				!isTextInput && binding === "space" && !activeElement?.matches("[data-start-over]")
			)) {
				ev.preventDefault();
				if (!ev.repeat) void editor.voiceOver.stop();
				return;
			}

			if (normalizedKey === "escape" && isTextInput) {
				return;
			}

			if (!binding) return;
			// With Roll, Slip or Slide on, or a cut picked, the arrows move that instead of the playhead.
			// With the angles of a multicam clip open, 1 to 9 choose one.
			if (!isTextInput && !(activeElement && isKeyForFocusedControl({ element: activeElement, key: binding })) &&
				[nudgeFineTrimWithKey, chooseAngleWithKey].some((takes) => takes({ editor, key: binding, repeat: ev.repeat }))) {
				ev.preventDefault();
				return;
			}
			if (!boundAction) return;

			// A field whose every change is already an Undo step: Undo and Redo are the editor's.
			const canUndoFieldEdit =
				activeElement instanceof HTMLElement &&
				activeElement.hasAttribute(EDITOR_UNDO_FIELD) &&
				(boundAction === "undo" || boundAction === "redo");
			if (isTextInput && !canUndoFieldEdit) return;
			if (activeElement && isKeyForFocusedControl({ element: activeElement, key: binding })) return;
			// Copy and Cut with nothing in the editor to take: the key stays the browser's, which copies the
			// page's selected text (an error message, a prompt, a link).
			// Copy reads the selected clips and keyframes (a selected mask point still leaves its clip to copy).
			const nothingToCopy = editor.selection.getSelectedElements().length === 0 && editor.selection.getSelectedKeyframes().length === 0;
			if (boundAction === "copy-selected" && nothingToCopy) return;
			if (boundAction === "cut-selected" && editor.selection.getActiveSelectionKind() !== "elements") return;
			if (boundAction === "paste-copied") {
				if (!editor.clipboard.hasEntry()) return;
				// The browser's own paste key: its paste event knows whether an image, a link or a file was copied
				// after these clips, and pastes the clips when not (usePasteMedia).
				if (binding === "ctrl+v" && !ev.repeat && editor.clipboard.isMarked()) return;
				ev.preventDefault();
				// Once per press, as the other one-shot edits below.
				if (!ev.repeat) invokeAction("paste-copied", undefined, "keypress");
				return;
			}

			ev.preventDefault();

			switch (boundAction) {
				case "seek-forward":
					invokeAction("seek-forward", { seconds: 1 }, "keypress");
					break;
				case "seek-backward":
					invokeAction("seek-backward", { seconds: 1 }, "keypress");
					break;
				case "jump-forward":
					invokeAction("jump-forward", { seconds: 5 }, "keypress");
					break;
				case "jump-backward":
					invokeAction("jump-backward", { seconds: 5 }, "keypress");
					break;
				default:
					// A held key repeats: one-shot edits run once per press (playback moves the playhead between repeats).
					if (ev.repeat && ONE_SHOT_ACTIONS.has(boundAction)) break;
					invokeAction(boundAction, undefined, "keypress");
			}
		};

		// Let the focused field handle Escape before falling back to blur.
		const handleEscape = (ev: KeyboardEvent) => {
			if (
				(ev.key ?? "").toLowerCase() !== "escape" ||
				ev.isComposing ||
				ev.defaultPrevented ||
				overlayDepth > 0 ||
				isLoadingProject ||
				isRecording
			) {
				return;
			}

			const focused = document.activeElement;
			if (
				focused instanceof HTMLElement &&
				ev.target instanceof Node &&
				focused.contains(ev.target) &&
				isTypableDOMElement({ element: focused })
			) {
				focused.blur();
			}
		};

		document.addEventListener("keydown", handleKeyDown, eventOptions);
		document.addEventListener("keydown", handleEscape);

		return () => {
			document.removeEventListener("keydown", handleKeyDown, eventOptions);
			document.removeEventListener("keydown", handleEscape);
		};
	}, [
		keybindings,
		getKeybindingString,
		overlayDepth,
		isLoadingProject,
		isRecording,
		editor,
	]);
}
