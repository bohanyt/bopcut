# The rows of docs/behaviour.md, stated again

`docs/behaviour.md` on `main` says what each newer change of the first editor does, exactly. Here is where each row is held in Blood: the file and the name of the test, or `open`, whose part it is and what is missing.

`node check/behaviour.mjs FILE` compares this table with that file. It fails when a row there is not here, when a row here is not there any more, and when a test named here is gone. A row that is part held and part open says both. When you hold an open row, put your test in its place.

| Row | Package | Held by |
|---|---|---|
| A camera held by hand (#2293) | picture, animation, server | `picture/held_tests.blood` "hands that are calm, that walk and run, and a jolt"; `picture/held_tests.blood` "a movement measured from a video goes through its moments and round again"; `picture/held_tests.blood` "the camera of a 3D scene says where it is turned, and not its curve"; `picture/hand_clip_tests.blood` "a clip goes the other way in the picture than the camera turns"; `picture/hand_clip_tests.blood` "a held clip sways on top of its own place, and a clip at strength 0 stays". Open: `animation` takes `held` in a message; the server measures a video |
| A hit (`make_animation`, `act`) | model | open: the 3D agent |
| A light of one's own (`make_animation`) | model | open: the 3D agent |
| Wet floors in a 3D scene | the drawer of 3D | open: the 3D agent |
| Light from a 360° photo (3D scene) | the drawer of 3D | open: the 3D agent |
| A compound clip that comes apart leaves no transition to it (#2292) | timeline | `timeline/compound_tests.blood` "a transition into a compound clip leads into its first clip when that comes apart"; `timeline/compound_tests.blood` "a transition out of a compound clip goes on when that comes apart, and names no clip before"; `timeline/compound_tests.blood` "no part of a transition stays behind a compound clip that is taken apart" |
| Another number of words per caption and back (#2292) | text | `text/retime_tests.blood` "words are shared out again, and going back gives the same captions"; `text/retime_tests.blood` "the last caption is as long as before when one of its words was alone for a while" |
| A damaged picture cannot end the editor (#2289) | server | `server/tests/look.test.mjs` "files side by side: each as large as fits, where it is drawn, and a damaged one is left out" |
| A clip made shorter than the slide into it (#2287) | timeline | `timeline/slide_tests.blood` "a clip made shorter than its slide still comes all the way in, and the one before goes all the way out"; `timeline/slide_tests.blood` "the curve of a slide gets as much shorter as the slide"; `timeline/slide_tests.blood` "a key of a person after the slide stays, and a slide with one inside is left as it is"; `timeline/slide_tests.blood` "a key of a person that lands on one of the slide's goes beside it"; `timeline/slide_tests.blood` "a clip before that runs out makes the slide quicker for both"; `timeline/slide_tests.blood` "a slide out of a clip that got shorter starts from where that clip is as it ends" |
| A folder given to `look_at_media` (#2287) | server | `server/tests/look.test.mjs` "an agent sees files of the project and of opened folders, and a folder is left out" |
| Filling the frame, and two points on two (#2286) | place | `place/transform_tests.blood` "a photo fills the frame around a point"; `place/transform_tests.blood` "no corner of the frame is bare, however the photo lies"; `place/transform_tests.blood` "a photo that grows covers the frame at its smallest"; `place/transform_tests.blood` "what can't fill the frame"; `place/put_tests.blood` "two points on two set the size and the turn". A clip with keyframes for its place is filled with them, not refused |
| Placing a clip by a point (#2284) | place | `place/put_tests.blood` "a clip on a point of a photo, a tenth as wide as it"; `place/put_tests.blood` "a clip on a point of a photo stays on it"; `place/put_tests.blood` "a clip goes on a point of the frame" |
| Files side by side before they are placed (#2284) | server | `server/tests/look.test.mjs` "files side by side: each as large as fits, where it is drawn, and a damaged one is left out"; `server/tests/look.test.mjs` "the room on a sheet, the lines on a picture, and the ground under one that is see-through"; `server/tests/look.test.mjs` "what is asked of a look is checked before anything is opened" |
| Every MCP tool from a terminal (#2283) | server | `server/tests/agents.test.mjs` "the four calls over HTTP, for this computer only and for no other site"; `server/tests/agents.test.mjs` "the protocol over a process's input and output, with the projects in that process" |
| Things and parts that look different from a moment on (`make_animation`) | model | open: the 3D agent |
| A model of one's own as the place (`make_animation`) | model | open: the 3D agent |
| One camera through several shots (`make_animation`) | model | open: the 3D agent |
| Shots of things and places (`make_animation`) | model | open: the 3D agent |
| An icon near the clock instead of a window (Windows, #2282) | the launcher | open: the launcher stays as it is and is no part of `blood/`; whoever starts the new server from it |
| A slide is as long as the picture is wide now (#2281) | picture, looks | `looks/transition_tests.blood` "a slide moves both, as far as the picture is wide now" |
| A template that was very short is whole again (#2281) | text | `text/template_tests.blood` "a short template is whole again when it gets its length back" |
| Duplicate and Delete need something to work on (#2281) | editor | open: the interface agent |
| A subtitle file without words that were trimmed off (#2280) | text | `text/subtitles_tests.blood` "plain titles, hidden captions and words that were cut off stay out" |
| Buildings from WorldEdit and structure blocks (#2279) | model, server | open: the 3D agent |
| Typing sound through the agent (#2278) | sound, server | `sound/typing_tests.blood` "it says what to make, and with the sounds it is one step"; `sound/typing_tests.blood` "typed in and deleted at the end are two sounds, and a busy or silent track is passed over"; open: the server makes the file for an agent |
| Sounds that nobody hears are named (#2277) | sound | `sound/unheard_tests.blood` "only a short sound of a short file that plays over another is listened to"; `sound/unheard_tests.blood` "what is covered gets a line that brings it out"; `sound/unheard_tests.blood` "six lines at most, and then a count"; `sound/unheard_tests.blood` "a sound inside a compound clip is named with its scene, and the volume around it counts"; the hearing itself: `check/sound/listen.mjs` |
| An old setting no longer turns downloads off (#2276) | the launcher | open: whoever starts the new server from the launcher |
| Media stored more than once is merged (#2275) | server | `server/tests/same.test.mjs` "media stored more than once is counted without writing, and merged but for projects that are open" |
| Quicker cutouts (#2274) | server | open: whoever adds the models that cut people out |
| The same media takes its room once (#2273) | server | `server/tests/same.test.mjs` "a video in two projects is one file with two names, and stays when the first project goes" |
| Captions only where somebody speaks (#2272) | server | open: whoever adds the model that writes down speech; `text` takes the words it gives |
| Follow the face finds it again (#2271) | server, animation | open: whoever adds the measuring of a point in a video; the keyframes are for `animation` |
| Cut out anything picked (#2269) | server | open: whoever adds the models that cut people out |
| Typing sound (#2268) | sound, picture | `sound/typing_tests.blood` "each letter is a key at the moment it is shown"; `sound/typing_tests.blood` "deleted letters are keys too, and a text that isn't typed has none"; `sound/typing_tests.blood` "it says what to make, and with the sounds it is one step"; `sound/typing_tests.blood` "typed in and deleted at the end are two sounds, and a busy or silent track is passed over"; `sound/typing_tests.blood` "why there is no typing sound, and the button in the tab" |
| Captions leave music out (#2266) | server | open: whoever adds the model that writes down speech |
| Remove what moves (#2267) | server | open: whoever adds the models that change a video |
| Snap to words (#2265) | timeline | `timeline/snap_tests.blood` "between two words there is room to stop, however far the timeline is zoomed out"; `timeline/snap_tests.blood` "a caption that lost its first words pulls to the later ones, on whole frames"; `timeline/snap_tests.blood` "words pull only from near, and not when they are guessed or hidden"; `timeline/snap_tests.blood` "in a caption with one guessed word the others still pull"; `timeline/snap_tests.blood` "an end that is trimmed sticks to the words of its own clip" |
| Full disk (#2264) | server | `server/tests/room.test.mjs` "a full disk: steps are held and the reason is told, the write is tried again, nothing is lost" |
| Turn handle in view (#2262) | editor | open: the interface agent, with the handles on the picture; the turning itself is `place.turn` |
| Turned text, flipped or stretched (#2261) | picture, place | `place/transform_tests.blood` "a turned text is stretched and mirrored along its own box" |
| Round gradients (#2260) | the drawer | open: the drawer has the rule (`web/gpu/gradient.js`), and a check of its own is missing: the agent of the drawer |
