#!/bin/sh
# Removes the editor: this folder, and what the editor put beside the projects. It asks about the projects first.
# What lies behind a link to another folder is not the editor's: the link goes, and that folder stays as it is.
# --keep and --everything answer the questions.
here=$(cd "$(dirname "$0")" && pwd)
data=${BOPCUT_NEXT_DATA:-${XDG_DATA_HOME:-$HOME/.local/share}/bopcut-next}
projects=$data/projects
if [ ! -f "$here/app/start.js" ]; then
	echo "The editor is not in $here. Nothing was removed." >&2
	exit 1
fi
case "$1" in
--keep) everything= ;;
--everything) everything=yes ;;
*)
	printf 'Remove the editor from this computer? It is in %s\n[y/N] ' "$here"
	read -r answer
	case "$answer" in y | Y | yes) ;; *) exit 0 ;; esac
	everything=
	count=$(find "$projects" -mindepth 1 -maxdepth 1 -type d ! -name '.*' 2>/dev/null | wc -l)
	if [ "$count" -gt 0 ]; then
		printf 'Delete your projects too? There are %s, in %s\nWrite "delete" for that. Anything else keeps them: ' "$count" "$projects"
		read -r answer
		[ "$answer" = delete ] && everything=yes
	fi
	;;
esac

# What runs from here ends first. Every step of a project is on the disk since it was made.
for one in /proc/[0-9]*; do
	case "$(readlink "$one/exe" 2>/dev/null)" in "$here/app/node" | "$here/versions/"*/node) kill "${one#/proc/}" 2>/dev/null && sleep 1 ;; esac
done

# Only what the editor made: another file somebody put here stays, and so does its folder. The versions go by their own
# lists.
"$here/app/node" "$here/app/start.js" --remove
rm -rf "$data/tools" "$data/log.txt" "$data/log.txt.old" "$data/port" "$data/updates.json"
linked=
if [ -n "$everything" ]; then
	linked=$(find "$projects" -type l -exec test -d {} \; -print 2>/dev/null | head -n 1)
	rm -rf "$projects"
elif [ ! -L "$projects" ]; then
	rm -rf "$projects/.models" "$projects/.fetch" "$projects/.small" "$projects"/.deleted-*
fi
for one in node start.js choose.js shelf.js place.js package.json bopcut.ico; do rm -f "$here/app/$one"; done
rm -f "$here/README.txt" "$here/open-the-editor.sh" "$here/remove-the-editor.sh"
rmdir "$here/app" "$projects" "$data" "$here" 2>/dev/null
if [ -d "$projects" ]; then echo "The editor is gone. Your projects are in $projects"; else echo "The editor is gone."; fi
if [ -n "$linked" ]; then echo "There were links to other folders. Only the links were deleted: what is in those folders is still there."; fi
