// What could not be read while the server was away. A file, a font or a drawing that failed is not asked for again and
// again, so once the server is heard all of it is read anew: else a photo stays away, and a text in a plain font, until
// the page is loaded again, and in a film that is exported before that.
import { wake } from "./bridge.js";
import { filmsAgain } from "./film.js";
import { fonts } from "./fonts/fonts.js";
import { media } from "./media.js";
import { modelsAgain } from "./model-picture.js";
import { wavesAgain } from "./waves.js";

export function readAgain() {
	fonts.again();
	filmsAgain();
	modelsAgain();
	wavesAgain();
	// The preview lets go of every file that it could not show or play (screen.js).
	media.changes++;
	wake();
}
