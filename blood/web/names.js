// The names an editor style has for the settings in the panels, as its tools and tabs have their own (shell/words.blood).
// By the key of a part, or by its feature and key where two features mean different things. Programs whose users know
// the English names keep them in Indonesian: then there is one name. In the CapCut style the second is the Indonesian
// one, and "" is what the panel says itself.
const PLACE = { x: ["Position X"], y: ["Position Y"], z: ["Position Z"], turnX: ["Rotation X"], turnY: ["Rotation Y"], opacity: ["Opacity"] };
const ADOBE = { ...PLACE, scale: ["Scale"], scaleX: ["Scale Width"], scaleY: ["Scale Height"], turn: ["Rotation"], outline: ["Stroke"], spacing: ["Tracking"], lineHeight: ["Leading"], "text size": ["Font Size"], "text font": ["Font"] };

const NAMES = {
	"premiere-pro": { ...ADOBE, blend: ["Blend Mode"], volume: ["Level"], ramp: ["Time Remapping"], clean: ["Enhance Speech"] },
	"after-effects": { ...ADOBE, blend: ["Mode"], volume: ["Audio Levels"], ramp: ["Time Remapping"] },
	"davinci-resolve": {
		...PLACE,
		scale: ["Zoom"],
		scaleX: ["Zoom X"],
		scaleY: ["Zoom Y"],
		turn: ["Rotation Angle"],
		turnX: ["Pitch"],
		turnY: ["Yaw"],
		blend: ["Composite Mode"],
		volume: ["Volume"],
		ramp: ["Retime Curve"],
		clean: ["Voice Isolation"],
		outline: ["Stroke"],
		spacing: ["Tracking"],
		lineHeight: ["Line Spacing"],
	},
	filmora: { ...PLACE, scale: ["Scale"], scaleX: ["Scale X"], scaleY: ["Scale Y"], turn: ["Rotate"], blend: ["Blend Mode"], volume: ["Volume"], ramp: ["Speed Ramping"] },
	capcut: {
		scale: ["Scale", "Skala"],
		scaleX: ["Scale width", "Skala lebar"],
		scaleY: ["Scale height", "Skala tinggi"],
		x: ["Position X", "Posisi X"],
		y: ["Position Y", "Posisi Y"],
		z: ["Position Z", "Posisi Z"],
		turn: ["Rotate", "Putar"],
		turnX: ["Rotate X", "Putar X"],
		turnY: ["Rotate Y", "Putar Y"],
		opacity: ["Opacity", "Opasitas"],
		volume: ["Volume", "Volume"],
		ramp: ["Curve", "Kurva"],
		clean: ["Enhance voice", ""],
		"text size": ["Font size", "Ukuran font"],
		"text font": ["Font", "Font"],
		outline: ["Stroke", ""],
		background: ["Background", "Latar belakang"],
		align: ["Alignment", "Perataan"],
	},
};

/** The parts of a panel, with the names of this style. */
export function inStyle(style, lang, feature, parts) {
	const names = NAMES[style];
	if (!names) return parts;
	return parts.map((part) => {
		const own = part.kind === "text" ? null : (names[`${feature} ${part.key}`] ?? names[part.key]);
		const label = own && (lang === "id" ? (own[1] ?? own[0]) : own[0]);
		return label ? { ...part, label } : part;
	});
}
