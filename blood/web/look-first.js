// What `export.check` found before an export, and `Show.look` in the finished file, as rows in the export window: a press
// goes there. Their own lines are for an agent.
import { PLAIN } from "./fonts/fonts.js";
import { say } from "./words.js";

const KINDS = {
	offline: ["File is missing", "Filenya hilang"],
	font: ["Fonts are not here", "Ada font yang tidak ada"],
	light: ["Only a small copy is here yet", "Baru ada salinan kecil"],
	"empty-start": ["Nothing shows at the start", "Awalnya kosong"],
	"empty-end": ["Nothing shows at the end", "Akhirnya kosong"],
	"music-low": ["Music that is hardly heard", "Musik hampir tidak terdengar"],
	gap: ["Gap on the main track", "Celah di track utama"],
	hole: ["Nothing shows for a while", "Kosong sebentar"],
	flash: ["Flashes for a moment", "Berkedip sesaat"],
	"cut-word": ["A word is cut off", "Ada kata yang terpotong"],
	"no-captions": ["Nobody can read along: no captions", "Belum ada caption"],
	"large-icon": ["An icon covers the picture", "Ikon menutupi gambar"],
	covered: ["A video is hidden behind another", "Video tertutup video lain"],
	bars: ["Empty bars beside the picture", "Ada bagian kosong di samping gambar"],
	review: ["An edit waits for your answer", "Ada edit yang menunggu jawabanmu"],
	rejected: ["A rejected edit is still in it", "Edit yang ditolak masih ada"],
	"text-outside": ["Text outside the picture", "Teks keluar dari gambar"],
	"text-small": ["Text too small to read", "Teks terlalu kecil"],
	"text-at-edge": ["Text touches the edge", "Teks menempel ke tepi"],
	"captions-over": ["Captions on each other", "Caption saling menimpa"],
	"texts-over": ["Texts on each other", "Teks saling menimpa"],
	"picture-on-text": ["A picture on a text", "Gambar menimpa teks"],
	"text-under-buttons": ["Text under an app's buttons", "Teks tertutup tombol aplikasi"],
	black: ["Black, though something shows here", "Hitam, padahal ada gambarnya"],
	frozen: ["Stands still, though it moves here", "Diam, padahal bergerak"],
	silent: ["Silent, though something sounds here", "Tanpa suara, padahal ada suaranya"],
	dark: ["Black, as on the timeline", "Hitam, sama seperti di timeline"],
	quiet: ["No sound, as on the timeline", "Tanpa suara, sama seperti di timeline"],
	"no-sound": ["The file has no sound", "Filenya tidak ada suaranya"],
	"no-picture": ["The file has no picture", "Filenya tidak ada gambarnya"],
	first: ["The first picture is wrong", "Gambar pertama salah"],
	last: ["The last picture is wrong", "Gambar terakhir salah"],
	other: ["Another picture than here", "Gambarnya beda dari sini"],
	short: ["The file is too short", "Filenya terlalu pendek"],
	long: ["The file is too long", "Filenya terlalu panjang"],
	damaged: ["The file is damaged", "Filenya rusak"],
};
/** So many of one kind are one row, at the first of them. */
const MANY = 3;
/** Each of so many missing files has a row with its name. */
const NAMED = 8;

/** What to show of `[{ kind, from }]`, by time: `[{ kind, from, count, name }]`. Kinds nobody has words for are left out. `each`: every one has a row of its own. */
export function folded(list, each = false) {
	const kinds = new Set(list.map(({ kind }) => kind).filter((kind) => KINDS[kind]));
	return [...kinds]
		.flatMap((kind) => {
			const all = list.filter((one) => one.kind === kind);
			const count = all.length;
			return each || count < (kind === "offline" ? NAMED : MANY) ? all.map(({ from, name }) => ({ kind, from, count: 1, ...(name && { name }) })) : [{ kind, from: all[0].from, count }];
		})
		.sort((a, b) => a.from - b.from);
}

/** The first of the findings in a line. */
export function firstOf(list) {
	const [first] = folded(list);
	return first ? `${wordsOf(first)}, ${clock(first.from)}` : "";
}

/** What is said of one that has a name. */
const NAMES = {
	offline: (name) => say(`${name} is missing`, `${name} hilang`),
	font: (name) => say(`The font ${name} is not here: shown in ${PLAIN}`, `Font ${name} tidak ada: tampil dengan ${PLAIN}`),
};
const wordsOf = ({ kind, name }) => (name && NAMES[kind] ? NAMES[kind](name) : say(...KINDS[kind]));

/** The findings as rows under a heading. `from` is in seconds. `each` as in `folded`. */
export function findingRows(list, go, title = say("Worth a look", "Coba lihat dulu"), each = false) {
	const rows = folded(list, each);
	if (!rows.length) return [];
	const heading = document.createElement("h3");
	heading.textContent = title;
	return [heading, ...rows.map((row) => rowOf(row, go))];
}

/** As the clock beside the preview has it. */
const clock = (seconds) => `${Math.floor(seconds / 60)}:${(Math.floor((seconds % 60) * 10) / 10).toFixed(1).padStart(4, "0")}`;

function rowOf({ kind, from, count, name }, go) {
	const button = Object.assign(document.createElement("button"), { type: "button" });
	const time = document.createElement("time");
	time.textContent = clock(from);
	button.append(time, `${wordsOf({ kind, name })}${count > 1 ? ` (${count})` : ""}`);
	button.addEventListener("click", () => go(from));
	return button;
}
