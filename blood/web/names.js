// The names an editor style has for the settings in the panels, as its tools and tabs have their own (shell/words.blood).
// By the key of a part, or by its feature and key where two features mean different things; "*" is one piece of a key,
// and an item of a list is KEY:ITEM. Programs whose users know the English names keep them in Indonesian: then there is
// one name. In the CapCut style the second is the Indonesian one, and "" is what the panel says itself.
const PLACE = { scale: ["Scale"], scaleX: ["Scale X"], scaleY: ["Scale Y"], x: ["Position X"], y: ["Position Y"], z: ["Position Z"], turn: ["Rotation"], turnX: ["Rotation X"], turnY: ["Rotation Y"], opacity: ["Opacity"] };
const LETTERS = { outline: ["Stroke"], spacing: ["Tracking"], lineHeight: ["Leading"], "text size": ["Font Size"], "text font": ["Font"] };
const MASK = { "masks.*.feather": ["Mask Feather"] };
const DISSOLVE = { "cut:crossfade": ["Cross Dissolve"] };

const NAMES = {
	"premiere-pro": {
		...PLACE,
		...LETTERS,
		...MASK,
		...DISSOLVE,
		scaleX: ["Scale Width"],
		scaleY: ["Scale Height"],
		"place mirror": ["Horizontal Flip"],
		"place flip": ["Vertical Flip"],
		"place backwards": ["Reverse Speed"],
		"place pitch": ["Maintain Audio Pitch"],
		"place ramp": ["Time Remapping"],
		"animation curve": ["Temporal Interpolation"],
		"looks is:curves": ["RGB Curves"],
		"looks blend": ["Blend Mode"],
		"sound volume": ["Level"],
		"sound clean": ["Enhance Speech"],
	},
	"after-effects": {
		...PLACE,
		...LETTERS,
		...MASK,
		x: ["X Position"],
		y: ["Y Position"],
		z: ["Z Position"],
		turnX: ["X Rotation"],
		turnY: ["Y Rotation"],
		"place fit": ["Fit to Comp"],
		"place mirror": ["Flip Horizontal"],
		"place flip": ["Flip Vertical"],
		"place layer:front": ["Bring Layer to Front"],
		"place layer:forward": ["Bring Layer Forward"],
		"place layer:backward": ["Send Layer Backward"],
		"place layer:back": ["Send Layer to Back"],
		"place backwards": ["Time-Reverse Layer"],
		"place ramp": ["Time Remapping"],
		"animation follow": ["Parent"],
		"animation curve": ["Keyframe Interpolation"],
		"looks blend": ["Blending Mode"],
		"sound volume": ["Audio Levels"],
	},
	"davinci-resolve": {
		...PLACE,
		...LETTERS,
		...DISSOLVE,
		scale: ["Zoom"],
		scaleX: ["Zoom X"],
		scaleY: ["Zoom Y"],
		turn: ["Rotation Angle"],
		turnX: ["Pitch"],
		turnY: ["Yaw"],
		lineHeight: ["Line Spacing"],
		"place mirrors": ["Flip"],
		"place placeMore": ["Cropping"],
		"place pace": ["Speed Change"],
		"place pitch": ["Pitch Correction"],
		"place ramp": ["Retime Curve"],
		"looks blend": ["Composite Mode"],
		"sound volume": ["Volume"],
		"sound clean": ["Voice Isolation"],
	},
	filmora: {
		...PLACE,
		turn: ["Rotate"],
		"place mirrors": ["Flip"],
		"place mirror": ["Horizontal Flip"],
		"place flip": ["Vertical Flip"],
		"place speed": ["Uniform Speed"],
		"place ramp": ["Speed Ramping"],
		"place pitch": ["Maintain Audio Pitch"],
		"looks is:green-screen": ["Chroma Key"],
		"looks has:green-screen": ["Chroma Key"],
		"looks blend": ["Blend Mode"],
		"sound volume": ["Volume"],
	},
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
		"place ramp": ["Curve", "Kurva"],
		"looks is:color-adjust": ["Adjustment", "Penyesuaian"],
		"looks is:green-screen": ["Chroma key", "Chroma key"],
		"looks has:green-screen": ["Chroma key", "Chroma key"],
		"looks mask": ["Mask", "Masker"],
		"sound volume": ["Volume", "Volume"],
		"sound clean": ["Enhance voice", ""],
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
	const said = (key) => {
		const any = key.replace(/\.[^.]+\./, ".*.");
		const own = names[`${feature} ${key}`] ?? names[key] ?? names[any];
		return own && (lang === "id" ? (own[1] ?? own[0]) : own[0]);
	};
	return parts.map((part) => {
		// A line of words is no name; a heading is.
		const label = (part.kind !== "text" || part.side === "title") && said(part.key);
		const items = part.items?.map((item) => ({ ...item, label: said(`${part.key}:${item.key}`) || item.label }));
		return { ...part, label: label || part.label, ...(items && { items }) };
	});
}
