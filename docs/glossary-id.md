# Indonesian UI glossary

Use short, natural labels. Retain familiar editing terms such as **timeline**,
**keyframe**, and **preset**. Keep file formats, keyboard key names, product
names, user-entered text, and saved names as written.

This glossary is for bopcut's own editor style. The other editor styles (Premiere
Pro, After Effects, DaVinci Resolve, Filmora, CapCut) use their app's own names for tools, listed in
`apps/web/src/i18n/styles.ts`: CapCut's Indonesian names come from CapCut's
Indonesian app (for example "Urungkan" for Undo), and the Adobe and Filmora names
stay in English as those apps' users know them. `STYLE_PHRASES` there carries a
style's words (such as "nested sequence" for "compound clip"/"klip gabungan") into
every other text, so a new message needs no entry per style. Keep each such word
meaning only that tool: in Indonesian, write "penanda" only for bookmarks, and
"scene" or "adegan" only for a timeline scene (Premiere says "sequence", After
Effects "composition").

| English | Indonesian |
| --- | --- |
| Project | Proyek |
| Settings | Pengaturan |
| Preview | Preview |
| Export | Ekspor |
| Canvas | Kanvas |
| Aspect ratio | Rasio aspek |
| Frame rate | Frame rate |
| Background | Latar belakang |
| Blur | Blur |
| Custom | Kustom |
| Media | Media |
| Asset | Aset |
| Timeline | Timeline |
| Track | Trek |
| Clip | Klip |
| Compound clip | Klip gabungan |
| Template | Template |
| Scene | Scene |
| Playhead | Playhead |
| Bookmark | Penanda |
| Keyframe | Keyframe |
| Moves by itself (a property) | Gerak sendiri |
| Sway | Ayun |
| Loop (a property's keyframes) | Ulang |
| Wiggle | Goyang |
| Spring | Pegas |
| Follow (another clip's property) | Ikuti |
| While it shows | Selama tampil |
| Float | Mengambang |
| Rock | Berayun |
| Pulse | Berdenyut |
| Preset | Preset |
| Caption | Caption |
| Snapping | Snapping |
| Ripple editing | Ripple editing |
| Split | Bagi |
| Cut (where two clips meet) | Titik potong |
| Roll the cut | Geser titik potong |
| Slip the content | Geser isi klip |
| Slide the clip | Geser klip di antara tetangganya |
| Relink | Tautkan ulang |
| Undo / Redo | Undo / Redo |

## Words not to use

A test (`apps/web/src/repo-rules.test.ts`) keeps these out of the Indonesian UI
text, as it keeps out the English words of the table above.

| Not | Use |
| --- | --- |
| Belah | Bagi |
