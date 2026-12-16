import { useEffect, useState } from "react";
import { loadFonts } from "@/fonts/google-fonts";
import { type ListedTextPreset, loadTextPresets, onTextPresetsChanged, presetFonts } from "./presets";

/**
 * The saved text presets, for cards that show each one in its own look: read as the component mounts and
 * again after one is saved or deleted on this page, with the faces they draw loaded. Empty until read, and
 * after a failed read. Nothing is written.
 */
export function useTextPresets(): ListedTextPreset[] {
	const [presets, setPresets] = useState<ListedTextPreset[]>([]);
	useEffect(() => {
		let current = true;
		const read = () =>
			loadTextPresets()
				.then((list) => {
					if (!current) return;
					setPresets(list);
					const fonts = list.flatMap(({ style }) => presetFonts(style));
					if (fonts.length) loadFonts({ fonts }).catch(() => {});
				})
				.catch((error) => console.error("Failed to load text presets:", error));
		void read();
		// A style saved in Properties gets its card (or its new look) while the panel is open; a deleted one loses it.
		const off = onTextPresetsChanged(() => void read());
		return () => {
			current = false;
			off();
		};
	}, []);
	return presets;
}
