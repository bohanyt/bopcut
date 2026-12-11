import type { EditorStyle } from "@/editor/editor-style";
import type { Locale } from "./locale";
import type { MessageKey } from "./translate";

type Terms = Partial<Record<MessageKey, string>>;

/**
 * Each editor style's own names for bopcut's tools, over bopcut's text. Only names the style's app
 * uses for the same tool; everything else stays bopcut's.
 *
 * Premiere Pro, After Effects and Filmora keep their English names in Indonesian too, as their
 * users know them. CapCut's names are from its English and Indonesian apps.
 */
export const STYLE_TERMS: Record<Exclude<EditorStyle, "bopcut">, Record<Locale, Terms>> = {
	premiere: sameInBoth(
		{
			"timeline.splitElement": "Add Edit",
			"timeline.split": "Add Edit",
			"timeline.splitLeft": "Trim Previous Edit to Playhead",
			"timeline.splitRight": "Trim Next Edit to Playhead",
			"timeline.freezeFrame": "Insert Frame Hold Segment",
			"timeline.addBookmark": "Add Marker",
			"timeline.snapping": "Snap in Timeline",
			"timeline.createCompound": "Nest",
			"properties.compound": "Nested Sequence",
			"timeline.markInHere": "Mark In",
			"timeline.markOutHere": "Mark Out",
			"timeline.scenes": "Sequences",
			"shortcuts.action.split": "Add Edit to All Tracks",
			"shortcuts.action.split-selected": "Add Edit",
			"shortcuts.action.split-left": "Trim Previous Edit to Playhead",
			"shortcuts.action.split-right": "Trim Next Edit to Playhead",
			"shortcuts.action.create-compound": "Nest",
			"shortcuts.action.freeze-frame": "Insert Frame Hold Segment",
			"shortcuts.action.toggle-snapping": "Snap in Timeline",
			"shortcuts.action.mark-in": "Mark In",
			"shortcuts.action.mark-out": "Mark Out",
			"shortcuts.action.cut-marked-range": "Extract",
			"shortcuts.action.ripple-trim-left": "Ripple Trim Previous Edit to Playhead",
			"shortcuts.action.ripple-trim-right": "Ripple Trim Next Edit to Playhead",
			"shortcuts.action.ripple-delete-selected": "Ripple Delete",
			"history.split": "Add Edit",
			"history.createCompound": "Nest",
			"history.rippleTrim": "Ripple Trim",
			"history.rippleDelete": "Ripple Delete",
			"history.cutRange": "Extract",
		},
		{
			en: {
				"timeline.removeBookmark": "Clear Current Marker",
				"timeline.openCompound": "Open nested sequence",
				"timeline.noScene": "No Sequence",
				"timeline.deleteScenes": "Delete Sequences",
				"timeline.selectScenes": "Select sequences ({count})",
				"timeline.selectScenesToDelete": "Select sequences to delete",
				"properties.compoundName": "Nested sequence name",
				"preview.compound": "Editing inside a nested sequence",
				"timeline.compoundPath": "Nested sequence path",
				"shortcuts.action.break-apart-compound": "Break apart nested sequence",
				"shortcuts.action.exit-compound": "Leave nested sequence (back to parent)",
				"shortcuts.action.toggle-bookmark": "Toggle marker at playhead",
			},
			id: {
				"timeline.removeBookmark": "Clear Current Marker",
				"timeline.openCompound": "Buka nested sequence",
				"timeline.noScene": "Tidak ada sequence",
				"timeline.deleteScenes": "Hapus sequence",
				"timeline.selectScenes": "Pilih sequence ({count})",
				"timeline.selectScenesToDelete": "Pilih sequence yang akan dihapus",
				"properties.compoundName": "Nama nested sequence",
				"preview.compound": "Sedang mengedit di dalam nested sequence",
				"timeline.compoundPath": "Jalur nested sequence",
				"shortcuts.action.break-apart-compound": "Pisahkan nested sequence",
				"shortcuts.action.exit-compound": "Keluar dari nested sequence",
				"shortcuts.action.toggle-bookmark": "Tambah atau hapus marker di playhead",
			},
		},
	),
	"after-effects": sameInBoth(
		{
			"timeline.splitElement": "Split Layer",
			"timeline.split": "Split Layer",
			"timeline.splitLeft": "Trim In Point to Current Time",
			"timeline.splitRight": "Trim Out Point to Current Time",
			"timeline.freezeFrame": "Freeze Frame",
			"timeline.addBookmark": "Add Marker",
			"timeline.snapping": "Snapping",
			"timeline.createCompound": "Pre-compose",
			"properties.compound": "Pre-comp",
			"timeline.scenes": "Compositions",
			"shortcuts.action.split-selected": "Split Layer",
			"shortcuts.action.split-left": "Trim In Point to Current Time",
			"shortcuts.action.split-right": "Trim Out Point to Current Time",
			"shortcuts.action.create-compound": "Pre-compose",
			"shortcuts.action.freeze-frame": "Freeze Frame",
			"shortcuts.action.toggle-snapping": "Snapping",
			"history.split": "Split Layer",
			"history.createCompound": "Pre-compose",
		},
		{
			en: {
				"timeline.removeBookmark": "Remove marker",
				"timeline.openCompound": "Open pre-comp",
				"timeline.noScene": "No Composition",
				"timeline.deleteScenes": "Delete Compositions",
				"timeline.selectScenes": "Select compositions ({count})",
				"timeline.selectScenesToDelete": "Select compositions to delete",
				"properties.compoundName": "Pre-comp name",
				"preview.compound": "Editing inside a pre-comp",
				"timeline.compoundPath": "Pre-comp path",
				"shortcuts.action.split": "Split Layer (all layers at the playhead)",
				"shortcuts.action.break-apart-compound": "Break apart pre-comp",
				"shortcuts.action.exit-compound": "Leave pre-comp (back to parent)",
				"shortcuts.action.toggle-bookmark": "Toggle marker at playhead",
			},
			id: {
				"timeline.removeBookmark": "Hapus marker",
				"timeline.openCompound": "Buka pre-comp",
				"timeline.noScene": "Tidak ada composition",
				"timeline.deleteScenes": "Hapus composition",
				"timeline.selectScenes": "Pilih composition ({count})",
				"timeline.selectScenesToDelete": "Pilih composition yang akan dihapus",
				"properties.compoundName": "Nama pre-comp",
				"preview.compound": "Sedang mengedit di dalam pre-comp",
				"timeline.compoundPath": "Jalur pre-comp",
				"shortcuts.action.split": "Split Layer (semua layer di playhead)",
				"shortcuts.action.break-apart-compound": "Pisahkan pre-comp",
				"shortcuts.action.exit-compound": "Keluar dari pre-comp",
				"shortcuts.action.toggle-bookmark": "Tambah atau hapus marker di playhead",
			},
		},
	),
	filmora: sameInBoth(
		{
			"timeline.splitElement": "Split",
			"timeline.split": "Split",
			"timeline.splitLeft": "Trim Start to Playhead",
			"timeline.splitRight": "Trim End to Playhead",
			"timeline.freezeFrame": "Add Freeze Frame",
			"timeline.addBookmark": "Add Marker",
			"timeline.removeBookmark": "Delete Marker",
			"timeline.createCompound": "Create Compound Clip",
			"properties.compound": "Compound Clip",
			"timeline.markInHere": "Set In point",
			"timeline.markOutHere": "Set Out point",
			"shortcuts.action.split-selected": "Split",
			"shortcuts.action.split-left": "Trim Start to Playhead",
			"shortcuts.action.split-right": "Trim End to Playhead",
			"shortcuts.action.create-compound": "Create Compound Clip",
			"shortcuts.action.freeze-frame": "Add Freeze Frame",
			"shortcuts.action.mark-in": "Set In point",
			"shortcuts.action.mark-out": "Set Out point",
		},
		{
			en: {
				"shortcuts.action.toggle-bookmark": "Toggle marker at playhead",
			},
			id: {
				"shortcuts.action.toggle-bookmark": "Tambah atau hapus marker di playhead",
			},
		},
	),
	capcut: {
		en: {
			"timeline.splitElement": "Split",
			"timeline.splitLeft": "Delete left",
			"timeline.splitRight": "Delete right",
			"timeline.freezeFrame": "Freeze",
			"timeline.addBookmark": "Add marker",
			"timeline.removeBookmark": "Delete marker",
			"timeline.breakApart": "Undo compound clip",
			"timeline.markInHere": "In point",
			"timeline.markOutHere": "Out point",
			"shortcuts.action.split": "Split all",
			"shortcuts.action.split-selected": "Split",
			"shortcuts.action.split-left": "Delete left",
			"shortcuts.action.split-right": "Delete right",
			"shortcuts.action.break-apart-compound": "Undo compound clip",
			"shortcuts.action.freeze-frame": "Freeze",
			"shortcuts.action.toggle-bookmark": "Toggle marker at playhead",
			// Delete left and Delete right.
			"history.trim": "Delete",
			"shortcuts.action.mark-in": "In point",
			"shortcuts.action.mark-out": "Out point",
		},
		id: {
			"timeline.splitElement": "Bagi",
			"timeline.splitLeft": "Hapus kiri",
			"timeline.splitRight": "Hapus kanan",
			"timeline.freezeFrame": "Beku",
			"timeline.snapping": "Auto snapping",
			"timeline.breakApart": "Urungkan klip gabungan",
			"timeline.markInHere": "Poin masuk",
			"timeline.markOutHere": "Poin keluar",
			"shortcuts.action.split": "Pisahkan semua",
			"shortcuts.action.split-selected": "Bagi",
			"shortcuts.action.split-left": "Hapus kiri",
			"shortcuts.action.split-right": "Hapus kanan",
			"shortcuts.action.break-apart-compound": "Urungkan klip gabungan",
			"shortcuts.action.freeze-frame": "Beku",
			"shortcuts.action.undo": "Urungkan",
			"shortcuts.action.redo": "Ulangi",
			"history.undoNamed": "Urungkan {step}",
			"history.redoNamed": "Ulangi {step}",
			// Hapus kiri and Hapus kanan.
			"history.trim": "Hapus",
			"shortcuts.action.mark-in": "Poin masuk",
			"shortcuts.action.mark-out": "Poin keluar",
		},
	},
};

type Phrases = ReadonlyArray<readonly [bopcut: string, style: string]>;

/**
 * The style's words for bopcut's in all other text, such as messages and notes: each phrase, as whole
 * words (or with a plural s) and in any case, becomes the style's word, capitalized or in capitals
 * where bopcut's was. The names in STYLE_TERMS come first. Every phrase here means only that tool
 * wherever bopcut uses it. A longer phrase goes before a shorter one inside it ("compound scene" before
 * "scene"). Placeholders such as {scene} stay, and so do the names put in them.
 */
export const STYLE_PHRASES: Record<Exclude<EditorStyle, "bopcut">, Record<Locale, Phrases>> = {
	premiere: {
		en: [
			["nested compound clip", "nested sequence"],
			["compound clip", "nested sequence"],
			["compound scene", "nested sequence"],
			["bookmark", "marker"],
			["scene", "sequence"],
		],
		id: [
			["scene klip gabungan", "nested sequence"],
			["klip gabungan", "nested sequence"],
			["penanda", "marker"],
			["scene", "sequence"],
			["adegan", "sequence"],
		],
	},
	"after-effects": {
		en: [
			["compound clip", "pre-comp"],
			["compound scene", "pre-comp"],
			["bookmark", "marker"],
			["scene", "composition"],
		],
		id: [
			["scene klip gabungan", "pre-comp"],
			["klip gabungan", "pre-comp"],
			["penanda", "marker"],
			["scene", "composition"],
			["adegan", "composition"],
		],
	},
	filmora: {
		en: [["bookmark", "marker"]],
		id: [["klip gabungan", "compound clip"], ["penanda", "marker"]],
	},
	// CapCut's Indonesian app says "klip gabungan" and "penanda" too ("Buat klip gabungan", "Tambah penanda").
	capcut: { en: [["bookmark", "marker"]], id: [] },
};

/** Text with the style's words for bopcut's (see STYLE_PHRASES). */
export function withStylePhrases(text: string, phrases: Phrases): string {
	let result = text;
	for (const [from, to] of phrases) {
		const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		result = result.replace(new RegExp(`\\{[^{}]+\\}|\\b${escaped}(?=s?\\b)`, "gi"), (match) => {
			if (match[0] === "{") return match;
			if (match.length > 1 && match === match.toUpperCase()) return to.toUpperCase();
			return match[0] === match[0].toLowerCase() ? to : to[0].toUpperCase() + to.slice(1);
		});
	}
	return result;
}

/** App names that read the same in both languages, plus the sentences around them in each. */
function sameInBoth(names: Terms, sentences: Record<Locale, Terms>): Record<Locale, Terms> {
	return { en: { ...names, ...sentences.en }, id: { ...names, ...sentences.id } };
}
