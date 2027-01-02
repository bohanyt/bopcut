// What a feature package wants from outside with a message: `wants.txt` in the folder of the
// package. A line names messages and things, as `caption, fix: words` or `*: now` (`*` is every
// message of the package). The things:
//
//   now      the date and time, as text ("2026-01-02T03:04:05.000Z"): the module has no clock
//   kept     what the package keeps beside the project, as the JSON it gave back last
//   library  what the package keeps for the person, outside every project
//   templates  the person's own templates, as "templates": [{"id","name","group","seconds","fields":[{"id",
//            "name"}]}]. When the message names one, as "template":"own:ID" or in a "key" of the panel that ends so,
//            that one whole instead, as "template_file"; nothing when it is gone. A message keeps one with
//            "keep_template":{"id","file"} in its answer, and takes it away with "file":null. The files of the
//            project that its clips play ("mediaId", masks, fonts by their family) are kept with it (templates.js)
//   template_files  no field: when the message places one of these templates ("template":"own:ID", or the "key"
//            "template:own:ID"), the files it plays are brought into the project first, and "template_file" has the
//            ids they have there
//            After the person's own come those of the packs (packs.js), as {"id":"short-form:opener",…,"pack":"Short form"}:
//            "template":"short-form:opener" names one, and nothing keeps it or takes it away
//   packs    the styles and fonts of the packs, when there are any: {"styles":{"short-form: Bold":{…}},"fonts":{"Brush Pen":
//            "Short form"}}, a font with the name of its pack. A look is {} but for "panel" and the style that the
//            message names. They are no part of "library", so giving that back keeps none of them as the person's own
//   pack_list  what an agent hears of the packs, or of the skill in "skill": {"text"}, or {"why"} when there is none
//   facts    "kind", "length", "width" and "height" (of a font its "family") of the file that "media" names, or that the clip
//            in "clip" plays
//   file     what is in the 3D model file that "media" names or the clip in "clip" shows, as
//            {"parts":["Head"],"animations":[{"name","seconds"}],"height"} (model-file.js)
//   models   the same of every 3D model file of the project, by its id: {"hero":{"parts",…}}
//   words    the words of that file, as [{"text","start","end"}] in seconds of the file. A message
//            that names a clip in "voice" gets the words of what that clip plays; a 3D model has none.
//            For a compound clip in "clip" a message of text gets those of the files that sound
//            inside, by their ids: {"take-1":[…]}
//   gone     the ids of the project's files that are not where they were
//   opened   what lies in the folders the person opened and is not in the project yet, as
//            [{"folder","files":["take 1.mp4"],"more"}]: only for a project without files, or when the
//            message has "folders":true
//   fonts    the families of the project's font files, then of those in the packs and the fetched ones, each once: ["Brush Pen"]
//   files    the project's files with a picture, as [{"id","width","height"}]; a 3D model as {"id","frame":true}
//   media    every file of the project as "media": [{"id","name","kind","length","missing","width","height","silent","audio"}],
//            "missing" for one that is not where it was, or that clips play and nobody brought, "silent" for a video without sound,
//            "light" for a small copy whose full version is not there yet, "words" true or false for one that can have some
//   versions the earlier versions of the project, as [{"id","at","kind","label","seconds","clips","draft"}]
//   version  the text of the earlier version whose id is in "version", after the first line of the
//            call; or of two, in "from" and "to", as {"from":…,"to":…}. Those fields are taken out
//   found    what the sources of sounds have by the name in "query" (sounds.js), for a "kind" ("effect" or
//            "music") and in "sources": {"results":[{"source","ref","name","tags","seconds","by","page",
//            "preview","licence","licenceUrl"}],"errors":[{"source","why"}]}. For media.search the videos a site has
//            (links.js): {"results":[{"ref","name","seconds","by","page","views","over","preview"}],"running":1}.
//            For media.find pictures on Wikimedia (pictures.js): {"results":[{"ref","title","width","height",
//            "licence","licenceUrl","by","page"}]}
//   fetched  the sound that "source" and "ref" name, brought into the project's files:
//            {"id","name","length","credit":{"licence","licenceUrl","by","title","page"}}
//   places   where the files of the clips in "clips" belong beside each other, by what they heard:
//            {"cam":{"at":0,"sure":true},"mic":{"why":"no-sound"}}, in seconds (places.js)
//   before   the words the file that "media" names has already, when "heard" says that these are of a part
//   heard    {"take-1":[[0,60]]}: the seconds that were listened to, of the files not heard as a whole
//   look     the files that "of" names, drawn on one sheet the agent gets as a picture (look.js): {"shown":[{"number",
//            "name","width","height","at","ground","drawn"}],"skipped":[{"name","why"}]}
//   loud     how loud the files are that "media", "clip" or "clips" name, or all that sound in the scene for moments.tighten:
//            {"take-1":{"step":0.5,"levels":[-41,-38],"quiet":[[12.3,14.1]]}} (hear.js, web/sound/loud.js). It is measured
//            when it is asked for the first time, but for "press" and "typed", which get what is known
//   tools    what the person installed beside the editor, as {"cutout":true,"separate":false} for a program that finds people (matte-http.js) and one that takes a voice apart (separate.js)
//   chat     how much was written in the chat of the stream beside the files that "media", "clip" or "clips" name, for
//            those that were fetched from a link and have one: {"day":{"step":5,"counts":[2,14],"people":[2,9],
//            "said":[[5,"wow",6]]}}, by the seconds of the file (chat.js). People write some seconds after they saw it
//            "press" gets what is known, as with "loud"
//   paths    where the files that the project plays lie, for a program beside this one: [{"id","path","name","kind","length",
//            "width","height","fps":[30000,1001],"channels":[2,1]}]. "path" is left out for a file that is not where it was,
//            "fps" and "channels" (a number for each sound track) where nothing can read the file
//   script   the script of the project as "script", when the message has none: what is said, a line each
//   spoken   the words of every file that has some, as "words": {"take-1":[["so",0.5,0.8]]}
//
// The server puts them into the first line of the call (agents.js), so they are part of the call the
// journal holds, and a replay needs neither the files nor a clock. A field the caller sends itself
// wins over a filled one, but not "kept", "library", "found", "fetched", "look", "chat", "paths", "packs", "pack_list" and "templates": those nobody outside can forge. A message
// gives "kept" or "library" back as a value of its answer, and the server stores it.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const THINGS = ["now", "kept", "library", "facts", "file", "models", "words", "gone", "opened", "files", "media", "spoken", "versions", "version", "found", "fetched", "places", "before", "heard", "look", "loud", "tools", "chat", "paths", "fonts", "templates", "template_files", "packs", "pack_list", "renew", "script"];

/** The lines of one file, as `[[message, things]]`. */
export function wantsOf(text, where = "wants.txt") {
	const out = [];
	for (const written of text.replaceAll("\r", "").split("\n")) {
		const line = written.replace(/#.*$/, "").trim();
		if (!line) continue;
		const at = line.indexOf(":");
		const names = at < 0 ? [] : line.slice(0, at).split(",").map((name) => name.trim()).filter(Boolean);
		const things = at < 0 ? [] : line.slice(at + 1).split(",").map((thing) => thing.trim()).filter(Boolean);
		if (!names.length || !things.length) throw Error(`${where}: "${written}" is not "message: thing"`);
		for (const thing of things) if (!THINGS.includes(thing)) throw Error(`${where}: there is no "${thing}". There are: ${THINGS.join(", ")}`);
		for (const name of names) {
			if (name !== "*" && !/^\w+$/.test(name)) throw Error(`${where}: "${name}" is no name of a message`);
			out.push([name, things]);
		}
	}
	return out;
}

export class Wants {
	/** "package.message" (or "package.*") to its things. */
	#by = new Map();

	add(name, text, where) {
		for (const [message, things] of wantsOf(text, where)) {
			const key = `${name}.${message}`;
			const set = this.#by.get(key) ?? new Set();
			for (const thing of things) set.add(thing);
			this.#by.set(key, set);
		}
		return this;
	}

	/** The things the message `name` ("package.message") wants. */
	of(name) {
		const pack = name.slice(0, name.indexOf("."));
		return new Set([...(this.#by.get(`${pack}.*`) ?? []), ...(this.#by.get(name) ?? [])]);
	}
}

/** The wants of every package in `folder` (the folder this one is in). */
export function loadWants(folder = fileURLToPath(new URL("../", import.meta.url))) {
	const at = folder.replace(/[\\/]+$/, "");
	const wants = new Wants();
	for (const entry of readdirSync(at, { withFileTypes: true })) {
		const file = `${at}/${entry.name}/wants.txt`;
		if (entry.isDirectory() && existsSync(file)) wants.add(entry.name, readFileSync(file, "utf8"), `${entry.name}/wants.txt`);
	}
	return wants;
}
