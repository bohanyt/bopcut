// Opens files of a project with the reader of media files, a part at a time: see `parts.js`.

import { ALL_FORMATS, Input, UrlSource } from "mediabunny";
import { inputOf } from "./parts.js";

/** For `how` see `inputOf`. */
export const openInput = (address, how) => inputOf({ ALL_FORMATS, Input, UrlSource }, address, how);
