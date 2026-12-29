# The free characters

Seven 3D characters for everybody: the anime streamer, and six blocky ones drawn by code (a plain mannequin and five dressed people). They were made for this editor, and anybody may use them in anything. `model/free.blood` has their names.

`NAME.glb.gz` is the model, packed: the page unpacks it (`web/characters.js`) and so does the server (`server/characters.js`). `NAME.webp` is its picture on the tile, from `check/space/characters-run.mjs`.

All together are 0.8 MB. The points of the streamer are rounded to 1/8192 of a unit, a sixteenth of a millimeter on a person, because rounded numbers pack smaller.
