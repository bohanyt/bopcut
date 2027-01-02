# fonts: the fonts of the texts

`fonts.js` puts every font a text can have into `document.fonts`. A file is fetched when somebody needs letters of it, and only that part of the family that has them. This part asks nothing from the internet.

| file | holds |
|---|---|
| `fonts.js` | `fonts`: waiting for the letters of a text, a project's own files, and what is not here |
| `list.js` | the 34 files with their letters, written by `check/fonts/list.mjs` |
| `*.woff2`, `*-OFL.txt`, `luckiest-guy-LICENSE.txt` | ten families, 0.5 MB, and their licences: `NOTICES.md` |

```js
import { fonts } from "./fonts/fonts.js";

fonts.own([{ id, family, weight, italic, url }]); // the font files of the project, whenever they change
fonts.here(); // the families besides the ten that are here: of those files, and usual ones the computer has
await fonts.wait(`16px "Anton"`, "HELLO"); // before these letters are measured or drawn
fonts.instead("Roboto"); // "Arial" when Roboto is not here, null when it is
const release = fonts.keep(familiesIn(text)); // during an export these families stay as they are, here or not
```

- **Nothing is drawn in another font first.** `Texts` (`web/sources/text.js`) asks `wait` before it paints or measures. Until then a text keeps the picture it had, or has none. A still picture and an export wait. A file that has not come after 30 s counts as missing.
- **A family that is not here** is drawn in Arial, and `Show.notes` says so. A press at the text has the server fetch it from Google Fonts, when it is there: [`server/fonts.js`](../../server/fonts.js), `web/get-font.js`.
- **How bold:** Archivo Narrow, Barlow Condensed, Chivo Mono, Hanken Grotesk, Montserrat and Poppins come in bold only, so "normal" looks bold too. The browser makes the bold of the others itself.
- **A file of a person's own** says itself what it is called: `server/font-file.js` reads it from .ttf, .otf, .woff and .woff2. Files of one family go together. One with the name of a family above adds to it.

`check/fonts/` holds it: `list.mjs`, `run.mjs` in Chrome with pictures, and `server/tests/font-file.test.mjs`.
