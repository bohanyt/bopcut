// Tests render in either language at once, as the server does; the browser loads Indonesian only for a
// page in Indonesian (see loadDictionary in src/i18n/translate.ts, tested in a fresh process).
import { id } from "./src/i18n/id";
import { addDictionary } from "./src/i18n/translate";

addDictionary("id", id);
