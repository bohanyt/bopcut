# What the timeline does

Every rule a person or an agent meets while editing a timeline, and the test that states it. A rule without a test here belongs to another package, which is named. The tests are in the `*_tests.blood` files next to this page; `random_tests.blood` runs all actions in any order and checks that undo gives the bytes of before.

## Split, trim, delete

| rule | test |
|---|---|
| A split at the playhead cuts all that plays there; the right parts of what was selected stay selected | a split at the playhead cuts all that plays there, and what was selected stays so |
| Both parts keep their footage, fades, keys and group | a split shares out the media |
| Of what keeps a clip steady each part has its share, with ten seconds more on both sides | both parts of a steady clip keep the pictures around what they play |
| Keep one side, with or without closing the gap | a split can keep one part, and closes the gap when asked |
| Cut off the start and move the rest back | the start of a take is cut off, and the rest goes back to where it was |
| No part is shorter than a frame; a split at a cut does nothing | a cut leaves a frame on both sides |
| A trim stops at the next clip, at the end of the media and at one frame, on whole frames | an end moves as far as the clip, its media and its neighbours let it |
| The first clip of the main track is trimmed from 0 | a start moves with its media |
| Trims at another speed | at double speed a trim takes twice the media |
| Keys stay on their pictures, also those that are cut off | keys stay on their pictures when the start moves |
| Both parts of a split share the animations | the parts of a split share the animations: the first comes in, the last goes out |
| Deleting leaves a gap or closes it | deleting leaves a gap, or closes it on the tracks asked for |
| An agent that is asked to delete a clip, or cuts one out, leaves what a person changed (`delete_asked`) | an agent can't take away a clip that a person changed, unless it may; an agent can take the middle out of a recording that a person moved and trimmed, and not its ends |
| A clip deleted or cut together with its caption | a clip that goes with its caption takes no other captions along |
| Roll, slip and slide, and what stops them | a roll moves the cut, a slip the footage, a slide the clip; it goes as far as it can, and says what stops it; what a fine trim needs |
| A template stretches in its middle and gets whole again | a template gets longer and shorter in its middle |

## Gaps

| rule | test |
|---|---|
| Gaps lie between clips, not before the first one or where one still plays | gaps are between clips; the gap at the playhead, on the track of a selected clip or else on the main track |
| Closing one or all of them, with captions | closing gaps moves what follows, with its captions |
| Closing on another track leaves captions, transitions and taken-out sound with their clips | closing the gaps of a track leaves what belongs to a clip elsewhere |
| A locked clip stays, and so does the gap before it | a gap before a locked or a led clip stays; clips behind a locked one don't close up |
| The main track closes by itself where the project says so, for an agent too | deleting leaves a gap, or closes it on the tracks asked for |
| It closes when a clip is moved off it | the main track closes up when a clip is moved off it |
| Ripple on all tracks, for moves | with ripple on all tracks, what follows a clip that goes earlier goes along as far as it can |
| Which clips on other tracks were left behind | what a clip that closes up leaves behind on other tracks |
| Taken-out sound closes up with its video, unless something is in its way | sound taken out of a video closes up with it, and stays when it is moved alone |

## Adding and moving

| rule | test |
|---|---|
| A new clip takes the first track with room, or a new one | a new clip goes to the first track with room |
| A file that is let go on a clip gets a track right above that one; over captions it goes below them | a picture that is let go on a clip gets a track next to that one, below captions and titles; over captions a picture goes below them, and without a track above the other pictures |
| The first video gives the project its frame, unless somebody chose one; a photo only its shape | the first picture of a project gives it its frame, until somebody chooses one: 1080 by the shorter side when it is larger (an export can still be 4K, out of the whole file). A video gives its rate too, the nearest of 24, 25, 30, 50 and 60 |
| The first video starts the main track at 0 | the first video starts the main track at 0 |
| In a 3D scene a new clip begins where it is put, on a track of its own and never on the main one | in a 3D scene a new clip begins where it is put, beside what is there |
| It doesn't when another track has videos or the main one is locked | the first video leaves the main track empty when another track has videos, or it is locked |
| After the end of the main track means at its end, while it closes gaps | a clip put after the end of the main track goes to its end while that closes gaps; a clip moved behind all others of the main track comes right after them while that closes gaps |
| Several files one after another, sound from the playhead | several files go in one after another, pictures after the end and sound at the playhead |
| Kinds, taken places and locked tracks are refused | a clip only goes on a track of its kind that is free and not locked |
| New tracks where they are asked for | a new track is where it is asked for, sound below the main track |
| Clips move together, none before 0 | clips move together and none goes before 0 |
| To another track, also several clips of several tracks | a clip goes to another track, and an emptied track goes; clips of several tracks keep their distance in tracks |
| From another track to an empty main one | clips from another track start an empty main track, with the same time between them |
| The main track starts at 0: a clip a person moves to its front goes there. An agent's stays where it is put while gaps are open. When its first clip leaves, the others move up while gaps close, and stay while they are open | the clip that starts the main track goes to 0; deleting leaves a gap, or closes it on the tracks asked for; a range cut out leaves the rest of all tracks together, also behind a gap at the start; a clip that is first behind a gap is cut where it is, and goes to 0 when it is moved |
| Dragged along the main track, the others make room, and the track still starts at 0 | a clip dragged along the main track leaves no gap at its start; clips go in between two others of the main track; a locked clip doesn't make way |
| Clips that overlap in the file | clips that overlap in the file can be edited, but never overlap longer; a selection that overlaps already moves as one, but not onto a clip that stays |
| New times for clips of any tracks in one step, as when a line under them is said again | clips get new times together |
| Nudge by frames | a nudge goes from frame to frame; a nudge stops at another clip, and all of the clips go or none |
| Locked clips and tracks | locked clips stay, and a locked track takes none |

## Copies

| rule | test |
|---|---|
| Duplicates lie above all, in the same order | duplicates are above everything, sound right below the main track |
| Links, groups and keys belong to the copies | links of copies go to copies; a key is on one clip only |
| Pasted clips go back to their track or above it | pasted clips go back to their track, or above it |
| Copied clips can be written as a text and pasted from it elsewhere, with what they follow and the scenes of their compound clips (`Copied.text`, `copied_from`). What they play has to be there | copied clips are the same after they were a text; what a copied clip followed comes along, and without its files nothing is pasted |
| Layers keep their order | copied layers keep their order |
| On another scene | copies go to the main track and the sound tracks of another scene |
| On the main track | pasting on the main track; pasted clips keep their times when the main track would move the first of them |
| Into a 3D scene, at the playhead and beside the main track | what is pasted into a 3D scene begins at the playhead, beside what is there; what was cut from the main track of a 3D scene comes back at the playhead too |
| Hidden, muted and otherwise sounding tracks | copies don't go to a track that is switched off or sounds other than theirs |
| Cutting leaves what is locked | cutting leaves what is locked |

## Going around, In and Out, notes, snapping

| rule | test |
|---|---|
| From cut to cut and note to note, on whole frames | the playhead goes from cut to cut and from note to note; every cut is a whole frame at 29.97 too |
| Select what is before or after the playhead, or a whole track | clips beside the playhead, on all tracks or some |
| In and Out | In and Out are one part of one scene; the part between In and Out |
| Cut the marked part out of all tracks, with the notes | a span is cut out of all tracks; a cut leaves no piece shorter than a frame; a span can be marked from either end, and needs something to cut |
| Captions lose the words that are cut | a caption keeps the words outside the cut |
| A locked clip is moved by it, not cut | a locked clip moves up with a cut, but is not cut |
| An agent finds the part after a cut by its own id | the part after a cut has a name of its own for an agent |
| A note comes and goes with one key, but not one that waits for an answer | a press puts a note at the playhead, and another one takes it away |
| A note about a clip goes along with it and stays on its picture | a note goes along with its clip; a note stays on the picture it was put on when its clip is trimmed or plays at another speed; a note belongs to the part of its clip that it is about; a note stays when its clip goes, and belongs to the compound clip that its clip went into; the clip a note is put on is the topmost one that is seen |
| Text, span, place, resolved | notes; a note stays when another one is on the frame it is moved to |
| Snap to clips, playhead, notes and beats, the nearest first | a drag can stick to the edges of other clips, the playhead, notes and beats; the nearest point in reach wins, and of two as near the first; a dragged clip sticks with the nearer end |
| Snap to words from near by | words pull only from near, and not when they are guessed or hidden; in a caption with one guessed word the others still pull; an end that is trimmed sticks to the words of its own clip |

## Tracks, groups, linked clips

| rule | test |
|---|---|
| Add, remove, move, name | tracks come and go; tracks move among their own; names and switches of tracks |
| Only switches that do something | a track has only the switches that do something |
| A track with something locked stays | a track with something locked is not removed |
| Groups | groups; a clip brings its whole group into the new one; a locked clip keeps a group from being made or taken apart |
| Hide, mute and lock clips | switches skip locked clips |
| Captions follow their clip | a caption moves with its clip, unless it is moved as well or locked; a caption that would land on another clip goes to a track with room; a split clip shares out its caption |
| A caption cut in two alone: each half says its own words | a split clip shares out its caption |
| Transitions follow their cut, and a slide goes with its transition, also when only that is deleted | a transition stays at its cut; a slide stops when its transition goes; a transition on the main track goes with its clips, and leaves no gap where gaps close |
| Sound comes out of a video and goes back | sound comes out of a video and goes back; sound taken out goes to a track with the same effects; sound taken out keeps the pitch and the effects of the clip |

## Places in the picture

What `place` builds on. Its messages have their own page.

| rule | test |
|---|---|
| A changed value on a setting with keyframes: one at the playhead, or all along | a new value gets a key at the playhead, and outside of the clip all keys go along |
| Sizes with keyframes | a size goes by its share, and never through nothing |
| Loops, sways and wiggles go on | a loop goes along as a whole, but for the key one stands on; what sways goes on around the new value, as far as before next to the size |
| The own settings of a clip that follows another, for a place it should be seen at | where a clip shows, and what its settings have to be for another place |
| By a point of a video | a clip on a point of a video keeps its distance as that grows and turns |
| Mirror | a mirrored clip stays where it is, on its whole way |
| Another file for the same part, and back | a clip plays another file made of a part of its media, and its own again |
| A file that has nothing to do with the old one (`play_other`): the clip keeps its place, length, speed and direction, and the transition out of it and its twin show the new file | `other_tests` |
| Backwards: the same file from its other end, for the sound and the transition of the clip too | a clip plays its own file backwards with its sound, a still of it does not, and it goes forwards again; the part of a transition goes on in the direction of its clip; a ramp is played backwards too |

## Speed

| rule | test |
|---|---|
| Whole again at its own speed, though one frame of a fast clip is seconds of its file | a clip is whole again after any speed |
| What was cut stays cut | a fast clip that is cut ends where it was cut |
| A new end counts from then on: trimmed, rolled, slid, cut or frozen | an end that is trimmed, rolled, cut or frozen is the end from then on |
| A new start leaves the end alone | a start that is moved leaves the end where it was |
| Less than one fast frame at the end of a file keeps its start | less than a frame at the end of a file starts where it did |
| Another part of the file, or backwards | a part of the file that is slipped to has no end of before, and one played from the other end has its start |

A clip whose part of the file ends between two frames keeps the moment it was to end at (`Retime.ends`, `mediaEnd` in the project). From 0.01 to 100 times is allowed, and more than 6 is silent: `picture/speed.blood` has the numbers.

## Compound and multicam clips

What was found by comparing with the first editor; the other rules are the names of the tests in `compound_tests`, `insides_tests` and `multicam_tests`.

| rule | test |
|---|---|
| Captions above a picture that stays out of it stay too, as those of the compound clip | captions above a picture that stays out stay too, and go with the compound clip |
| Taken apart, no part of a transition stays without the clips at its cut | no part of a transition stays behind a compound clip that is taken apart |
| Taken apart, a track that had gone comes back with its name | a track that went away comes back with its name |
| Where the main track closes its gaps, it also does when a clip goes into a compound or multicam clip on another track | a main track that closes its gaps does so when a clip goes into a compound clip above it |
| Any camera can be heard, whatever its own sound was | a camera whose own sound is off is heard when it is chosen |

## For an agent

| rule | test |
|---|---|
| What a person set stays | an agent's action that changes what a person set is refused, unless it may; a clip whose start a person set doesn't close up for an agent |
| What a person did is marked | an action marks what it was asked to change, and nothing that follows or closes up |

## In other packages

| rule | package |
|---|---|
| Finding beats and quiet to snap to, cutting on the beats, warnings about cut words | Sound |
| Keys that are moved, copied or pasted by themselves | Motion |
| Transitions chosen at a cut | Looks |
| Speed that makes room or closes it | Speed |
| Words of a text while it is trimmed or exported | Text and captions |
| The length of a clip whose file has none, other media in a clip | Media and import |
| An empty start when exporting, the file of the part | Export |
| Reviewing notes, edits based on an older file | With an agent |
| Names of steps, messages, zoom, playing, keys that are held | Shell |
