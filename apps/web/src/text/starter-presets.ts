// The caption and title styles a new workspace starts with (#1738). They are ordinary presets once written:
// renamed, changed or deleted like any other. None sets a font size, so text keeps fitting its frame; the
// fonts come with bopcut (script/ship-fonts.mjs), loaded when the styles are listed.
import type { TextStylePreset } from "./presets";

export const STARTER_PRESETS: readonly TextStylePreset[] = [
	{
		// Word by word: the word being spoken turns yellow and grows a little.
		name: "Bold",
		style: {
			fontFamily: "Montserrat",
			fontWeight: "bold",
			textCase: "upper",
			color: "#ffffff",
			"stroke.inner.color": "#000000",
			"stroke.inner.width": 0.12,
			"caption.activeEnabled": true,
			"caption.activeColor": "#ffd60a",
			"caption.activeScale": 1.1,
			// Room for the word that grows, so it does not touch its neighbours.
			"caption.wordSpacing": 0.15,
		},
	},
	{
		// White, a black ring, then a white one: reads on any picture.
		name: "Outline",
		style: {
			fontFamily: "Anton",
			textCase: "upper",
			color: "#ffffff",
			"stroke.inner.color": "#000000",
			"stroke.inner.width": 0.1,
			"stroke.outer.color": "#ffffff",
			"stroke.outer.width": 0.18,
		},
	},
	{
		// Dark text on a rounded white box per line.
		name: "Box",
		style: {
			fontFamily: "Poppins",
			fontWeight: "bold",
			color: "#111111",
			"background.enabled": true,
			"background.shape": "line",
			"background.color": "#ffffff",
			"background.cornerRadius": 24,
			"background.paddingX": 30,
			"background.paddingY": 18,
		},
	},
	{
		// Words marked as important (highlight) in green.
		name: "Keyword",
		style: {
			fontFamily: "Montserrat",
			fontWeight: "bold",
			color: "#ffffff",
			"stroke.inner.color": "#000000",
			"stroke.inner.width": 0.1,
			"caption.highlightColor": "#4ade80",
		},
	},
	{
		// Each word pops in as it is spoken.
		name: "Pop",
		style: {
			fontFamily: "Luckiest Guy",
			textCase: "upper",
			color: "#ffe14d",
			"stroke.inner.color": "#000000",
			"stroke.inner.width": 0.14,
			"caption.reveal": true,
			"caption.revealPop": 1.3,
		},
	},
	{
		// A title: tall letters with a soft shadow. No animation: picked for captions, every line would play it.
		name: "Title",
		style: {
			fontFamily: "Bebas Neue",
			color: "#ffffff",
			"shadow.color": "#000000",
			"shadow.opacity": 0.6,
			"shadow.blur": 12,
			"shadow.offsetY": 6,
		},
	},
];
