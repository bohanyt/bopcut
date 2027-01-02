// Finds a thing that is called by two names on the page, in English or in Indonesian:
//   node blood/check/one-name.mjs          fails when there is one
//   node blood/check/one-name.mjs list     every text with its Indonesian one and where it stands
//
// It reads the sources: `say("English", "Indonesia")` and the tables of the page, those of the packages, the window,
// the installer and web/refusals.js. NAMES says what something is called and what it is not called.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** In Indonesian: what it is called, and the words that are not used for it. */
const INDONESIAN = {
	"kamu": /\b(anda|kalian|kau)\b/,
	"track": /\btrek(nya)?\b/,
	"caption": /\btakarir|\bteks otomatis\b/,
	"preview": /\b(pratinjau|pemutar video)/,
	"link": /\btautan/,
	"file": /\bberkas/,
	"scene 3D": /\badegan/,
	"noise": /\b(derau|bising)/,
	"export": /ekspor/,
	"import": /\b(meng|di)?impor\b/,
	"download": /unduh/,
	"opacity": /\bopasitas|\bkeburaman\b/,
	"cuma": /\bhanya\b/,
	"layer": /\b(lapisan|selapis)/,
	"frame": /\bbingkai/,
	"pengaturan": /\bsetelan\b/,
	"muka": /\bwajah/,
	"shortcut": /\bpintasan/,
	"live": /\bsiaran/,
	"latar": /\blatar belakang\b/,
	"garis tepi": /\bgaris luar\b/,
	"glow": /\bpendar/,
	"blur": /\b(buram|diburamkan)\b/,
	"duplikat": /\bgandakan/,
	"update": /\b(perbarui|memperbarui|diperbarui)\b/,
	"tarik": /\bseret/,
	"beat": /\bketukan/,
	"undo": /\b(di)?urungkan\b|\bbatalkan (perubahan|satu|semua|keduanya)\b/,
	"lantai": /\btanah\b/,
	"stop": /\bhentikan\b/,
	"API key": /\bkunci (google|groq|openrouter|untuk|ini|kamu)|\bkuncimu\b/,
	"bopcut": /\b(server|editor|proyek)(nya)?( sedang)? (tidak|belum) (menjawab|bisa dihubungi)/,
	"koleksi": /\b(per)?pustaka/,
	"detail": /\brincian/,
	"naskah": /\b(script-nya|skrip)\b/,
	"video (film is a movie)": /(?<!bar )\bfilm(nya)?\b(?! (terbakar|lawas)|$)/,
	"filenya, linknya": /\b(file|link)-(nya|mu)\b/,
};

/** The same in English. */
const ENGLISH = {
	"picture": /(?<!google )\bimages?\b/,
	"video (film is another thing)": /\b(the|this|your) films?\b/,
	"AI": /(?<!\/)\bagents?\b/,
	"Media": /\bbin\b/,
	"caption": /\bsubtitles? of\b/,
	"bopcut": /\bthe (editor's )?server (can't be reached|is away|doesn't answer|does not answer)|\bthe editor does(n't| not) answer|\bthe project can't be reached/,
	"you": /\bthe person\b/,
};

/**
 * Where one English text is two things, and so has two texts in Indonesian: the English one, and all its Indonesian ones.
 * A new line here needs a reason.
 */
const TWO_THINGS = {
	// How a clip comes and goes; the ends of a part of a recording.
	In: ["Masuk", "Awal"],
	Out: ["Keluar", "Akhir"],
	// A stretch of the timeline goes away; the background of a picture does.
	"Cut out": ["Buang bagian", "Potong latar"],
	// The tool of the phone for a clip; the effect.
	Adjust: ["Atur", "Penyesuaian"],
	// A transition; the timeline.
	"Zoom in": ["Zoom masuk", "Perbesar"],
	"Zoom out": ["Zoom keluar", "Perkecil"],
	// A round area; a round line.
	Circle: ["Lingkaran", "Lingkaran garis"],
	Box: ["Kotak", "Kotak garis"],
	// How thick letters are; how deep the spikes of a star go.
	Depth: ["Ketebalan", "Kedalaman"],
	// Something that was hidden; a place to look at.
	Show: ["Tampilkan", "Lihat"],
	// A character waves; a sound as a wave.
	Wave: ["Melambai", "Gelombang"],
	// A lamp; the lightest of three.
	Light: ["Lampu", "Ringan"],
	// A side; the way something moves.
	Right: ["Kanan", "Ke kanan"],
	// A head turns; a thing is turned.
	Turn: ["Toleh", "Putar"],
	// Eyes that are open, or wide open; a file that is opened, and a wide frame.
	Open: ["Terbuka", "Buka"],
	Wide: ["Terbelalak", "Lebar"],
	// Between top and bottom, beside "Center" in one row; the middle of three places.
	Middle: ["Tengah vertikal", "Tengah"],
	// A clip in the frame; the film in the preview.
	Fit: ["Pas di frame", "Paskan"],
	// A corner; a clip.
	Cut: ["Terpotong", "Potong"],
	// Another file for a clip; over a template that has this name.
	Replace: ["Ganti file", "Timpa"],
	// An edit of an AI; a take or a curve.
	Keep: ["Pakai", "Simpan"],
	// Further down a list; not now.
	Later: ["Lebih akhir", "Nanti"],
	// What was recorded, and what such a file is called; who speaks.
	Voice: ["Rekaman suara", "Rekaman", "Suara"],
	// A mask beside another; the blend mode, by the name it has in every program.
	Add: ["Tambah", "Add"],
	// Before it is done; when it is.
	"{} {} the new voice": ["{} baris memakai suara baru", "{} baris akan memakai suara baru"],
};

/** What a pair stands in: a call that says something, or a row of a table. */
const SAYS = /\b(?:Say|say|Unheard|Uncut|title|hint|button|toggle|field|fold|choice|color|number|curve|easing|shared|setting|item|stop|told|tell|line|share|degrees|tint_line|word|sign_tile|one_of|slider_part|made_slider)\([^"`()]*$|\w"?: \[$|^: \[$|= \[\s*$|(?:=> |= |\[\s*|, |\{ |^\s*)\($/;
/** These have tables of other things. */
const ELSE = /^(app\/(?!window|setup)|server|feature|core|corecheck|agent|contracts|picture|project|timeline|reel|story)\/|^web\/(space|sources|gpu|host|frame|fonts|player|sound|draw|measure|ui|letters|stickers)\/|^web\/alone\/(store|bundle)\.js|^sound\/(kinds|loudness)\.blood|^editor\/clip_menu\.blood|^shapes\/signs\.blood|^model\/(pose|made|move)\.blood|^app\/tray\.js/;

const LITERAL = /"(?:[^"\\$]|\\.|\$\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}|\$)*"|`(?:[^`\\$]|\\.|\$\{(?:[^{}]|\{[^{}]*\})*\}|\$)*`/y;

const SINGLE = /'(?:[^'\\\n]|\\.)*'/y;

/** The literals of a source with their places, and what stands between them. Comments are left out. */
function literalsOf(code) {
	const out = [];
	let after = 0;
	for (let at = 0; at < code.length; at += 1) {
		const sign = code[at];
		if (sign === "/" && code[at + 1] === "/" && (at === 0 || /\s/.test(code[at - 1]))) {
			const end = code.indexOf("\n", at);
			at = end < 0 ? code.length : end;
		} else if (sign === "'") {
			// What stands in these is a sign or a name, never a text, but it may be a quote.
			SINGLE.lastIndex = at;
			at += (SINGLE.exec(code)?.[0].length ?? 1) - 1;
		} else if (sign === '"' || sign === "`") {
			LITERAL.lastIndex = at;
			const found = LITERAL.exec(code)?.[0];
			if (!found) continue;
			out.push({ at, text: found.slice(1, -1), between: code.slice(after, at) });
			at += found.length - 1;
			after = at + 1;
		}
	}
	return out;
}

/** What stands between the commas of the call whose arguments begin at `from`. */
function argumentsAt(code, from) {
	const out = [];
	let deep = 0;
	let begins = from;
	for (let at = from; at < code.length; at += 1) {
		const sign = code[at];
		if (sign === '"' || sign === "`") {
			LITERAL.lastIndex = at;
			at += (LITERAL.exec(code)?.[0].length ?? 1) - 1;
		} else if ("([{".includes(sign)) deep += 1;
		else if (!deep && (sign === "," || sign === ")")) {
			out.push(code.slice(begins, at));
			begins = at + 1;
			if (sign === ")") break;
		} else if (")]}".includes(sign)) deep -= 1;
	}
	return out;
}

/** The texts an argument can be: `"one"`, or `many ? "some" : "one"`. */
const textsOf = (argument) => literalsOf(argument).filter(({ between }) => /^\s*$|[?:]\s*$/.test(between)).map(({ text }) => text);

const plain = (text) => text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}|\$\w+(?:\.\w+)*|\{\d\}/g, "{}").replace(/\\(.)/g, (_, sign) => (sign === "n" ? " " : sign));

/** `{ file, line, english, indonesian }` of one file. */
function pairsOf(file, code) {
	const out = [];
	const add = (at, english, indonesian) => out.push({ file, line: code.slice(0, at).split("\n").length, english: plain(english), indonesian: plain(indonesian) });
	if (/\.(iss|isl)$/.test(file)) {
		const say = {};
		for (const line of code.matchAll(/^(?:(en|id)\.)?(\w+)=(.*)$/gm)) (say[line[2]] ??= {})[line[1] ?? "id"] = [line.index, line[3]];
		for (const { en, id } of Object.values(say)) if (id && (en || file.endsWith(".isl"))) add(id[0], en?.[1] ?? "", id[1]);
		return out;
	}
	// At its end are lines of the server said in other English words.
	const all = literalsOf(file.endsWith("refusals.js") ? code.slice(0, code.indexOf("TO_THEM")) : code);
	all.forEach((one, i) => {
		const next = all[i + 1];
		if (!next) return;
		const between = next.between;
		// The server's own words are for agents too: its English is not looked at.
		if (file.endsWith("refusals.js")) return void (/^: $/.test(between) && add(one.at, one.text, next.text));
		// `if id { "…" } else { "…" }` has them the other way round.
		if (/^ \} else \{ $/.test(between) && /if (?:\w+\.)?(?:id|is_id) \{ $/.test(one.between)) return void add(one.at, next.text, one.text);
		if (/^,\s*(?:id|indonesian): $/.test(between) && /\b(?:en|english): $/.test(one.between)) return void add(one.at, one.text, next.text);
		if (!/^,\s*$/.test(between)) return;
		// `title("key", "English", "Indonesia", …)`, or a table of `("key", "English", "Indonesia")` and `["English", "Indonesia"]`.
		const isSecond = /^,\s*$/.test(one.between);
		if (!file.endsWith(".blood") && /\bsay\(/.test(one.between)) return;
		const call = isSecond ? all[i - 1].between : one.between;
		if (/^,\s*$/.test(all[i + 2]?.between ?? "") || (isSecond && /^,\s*$/.test(call)) || !SAYS.test(call)) return;
		// Two keys beside each other are no words.
		if (/^[a-z][\w.-]*$/.test(next.text) && !/^(sound\/labels|habits\/rules|web\/(speak|updates|again|projects))\b/.test(file)) return;
		if (/\p{L}{2}/u.test(one.text)) add(one.at, one.text, next.text);
	});
	if (!file.endsWith(".blood"))
		for (const { index } of code.matchAll(/\bsay\(/g)) {
			const [english, indonesian] = argumentsAt(code, index + 4).map(textsOf);
			if (indonesian?.length) english.forEach((text, i) => add(index, text, indonesian[i] ?? indonesian[0]));
			if (indonesian?.length > english.length) for (const text of indonesian.slice(english.length)) add(index, english[0] ?? "", text);
		}
	return out;
}

/** Every text of the page, the packages, the window and the installer. */
export function everyPair() {
	const files = fs
		.readdirSync(root, { recursive: true })
		.map((name) => name.replaceAll("\\", "/"))
		.filter((name) => /\.(js|html|blood|cs|iss|isl)$/.test(name) && !/(^|\/)(node_modules|vendor|pkg|check|tests|agent|contracts)\/|_tests?\.blood$/.test(name) && !ELSE.test(name));
	return files.sort().flatMap((file) => pairsOf(file, fs.readFileSync(path.join(root, file), "utf8")));
}

/** What is wrong with the names: a line each. */
export function wrongNames(pairs = everyPair()) {
	const out = new Set();
	const place = ({ file, line }) => `${file}:${line}`;
	for (const one of pairs)
		for (const [names, text, language] of [[one.file.endsWith("refusals.js") ? {} : ENGLISH, one.english, "English"], [INDONESIAN, one.indonesian, "Indonesian"]])
			for (const [name, not] of Object.entries(names)) {
				const found = text.toLowerCase().match(not);
				if (found) out.add(`${place(one)} "${text}": "${found[0]}" is called ${name} in ${language}`);
			}
	const said = new Map();
	for (const one of pairs) {
		if (!one.english || /^(\{\}\W*)+$/.test(one.english)) continue;
		const key = one.english.replace(/[.…:]+$/, "");
		if (!said.has(key)) said.set(key, new Map());
		const all = said.get(key);
		const id = one.indonesian.replace(/[.…:]+$/, "");
		if (![...all.keys()].some((other) => other.toLowerCase() === id.toLowerCase())) all.set(id, place(one));
	}
	for (const [english, all] of said) {
		const known = Object.hasOwn(TWO_THINGS, english) ? TWO_THINGS[english] : [];
		if ([...all.keys()].filter((id) => !known.includes(id)).length + (known.length ? 1 : 0) > 1) out.add(`"${english}" is ${[...all].map(([id, where]) => `"${id}" (${where})`).join(", ")}`);
		for (const id of known) if (!all.has(id)) out.add(`"${english}" is never "${id}": take that out of TWO_THINGS`);
	}
	return [...out];
}

/** Texts that the interface or the sounds ask their table for, and that are not in it: they stay English. */
export function notInTable() {
	const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
	const out = [];
	for (const [folder, table, asks] of [["editor", "shell/words.blood", /\bs\.(?:t|fill|fill_two)\((?:if [^"]* \{ )?("(?:[^"\\]|\\.)*")(?: \} else \{ ("(?:[^"\\]|\\.)*"))?/g], ["sound", "sound/labels.blood", /\bin_words\((?:if [^"]* \{ )?("(?:[^"\\]|\\.)*")(?: \} else \{ ("(?:[^"\\]|\\.)*"))?/g]]) {
		const known = read(table);
		for (const name of fs.readdirSync(path.join(root, folder)).filter((name) => /(?<!_tests?)\.blood$/.test(name)))
			for (const found of read(`${folder}/${name}`).matchAll(asks)) for (const text of found.slice(1)) if (text && /\p{L}{2}/u.test(text) && !text.includes("$") && !known.includes(`word(${text}, `)) out.push(`${folder}/${name}: ${text} is not in ${table}`);
	}
	return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const pairs = everyPair();
	if (process.argv[2] === "list") for (const { file, line, english, indonesian } of pairs) console.log(`${file}:${line}\t${english}\t${indonesian}`);
	const wrong = [...wrongNames(pairs), ...notInTable()];
	if (process.argv[2] !== "list") for (const line of wrong) console.log(`FAIL ${line}`);
	console.log(`${pairs.length} texts in two languages, ${wrong.length} names that are not the same everywhere`);
	process.exitCode = wrong.length ? 1 : 0;
}
