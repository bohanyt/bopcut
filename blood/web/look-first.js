// What `export.check` found, as rows in the export window: a press goes there. Its own lines are for an agent.
import { say } from "./words.js";

const KINDS = {
	offline: ["File is missing", "Filenya hilang"],
	light: ["Only a small copy is here yet", "Baru ada salinan kecil"],
	"empty-start": ["Nothing shows at the start", "Awalnya kosong"],
	"empty-end": ["Nothing shows at the end", "Akhirnya kosong"],
	gap: ["Gap on the main track", "Celah di track utama"],
	flash: ["Flashes for a moment", "Berkedip sesaat"],
	"cut-word": ["A word is cut off", "Ada kata yang terpotong"],
	"no-captions": ["Nobody can read along: no captions", "Belum ada caption"],
	"large-icon": ["An icon covers the picture", "Ikon menutupi gambar"],
	bars: ["Empty bars beside the picture", "Ada bagian kosong di samping gambar"],
	review: ["An edit waits for your answer", "Ada edit yang menunggu jawabanmu"],
	rejected: ["A rejected edit is still in it", "Edit yang ditolak masih ada"],
	"text-outside": ["Text outside the picture", "Teks keluar dari gambar"],
	"text-at-edge": ["Text touches the edge", "Teks menempel ke tepi"],
	"text-under-buttons": ["Text under an app's buttons", "Teks tertutup tombol aplikasi"],
};
/** So many of one kind are one row, at the first of them. */
const MANY = 3;

/** What to show of `[{ kind, from }]`, by time: `[{ kind, from, count }]`. Kinds nobody has words for are left out. */
export function folded(list) {
	const kinds = new Set(list.map(({ kind }) => kind).filter((kind) => KINDS[kind]));
	return [...kinds]
		.flatMap((kind) => {
			const all = list.filter((one) => one.kind === kind);
			const count = all.length;
			return count < MANY ? all.map(({ from }) => ({ kind, from, count: 1 })) : [{ kind, from: all[0].from, count }];
		})
		.sort((a, b) => a.from - b.from);
}

/** The findings as rows under a heading. `from` is in seconds. */
export function findingRows(list, go) {
	const rows = folded(list);
	if (!rows.length) return [];
	const heading = document.createElement("h3");
	heading.textContent = say("Worth a look", "Coba lihat dulu");
	return [heading, ...rows.map((row) => rowOf(row, go))];
}

/** As the clock beside the preview has it. */
const clock = (seconds) => `${Math.floor(seconds / 60)}:${(Math.floor((seconds % 60) * 10) / 10).toFixed(1).padStart(4, "0")}`;

function rowOf({ kind, from, count }, go) {
	const button = Object.assign(document.createElement("button"), { type: "button" });
	const time = document.createElement("time");
	time.textContent = clock(from);
	button.append(time, `${say(...KINDS[kind])}${count > 1 ? ` (${count})` : ""}`);
	button.addEventListener("click", () => go(from));
	return button;
}
