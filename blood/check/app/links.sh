#!/bin/sh
# Removing the editor never deletes what lies behind a link to another folder: as links.ps1, for Linux.
#   sh links.sh <folder with remove-the-editor.sh> <a new folder>
set -e
for word in keep everything; do
	for whole in no yes; do
		at="$2/$word $whole"
		mkdir -p "$at/editor/app" "$at/editor/versions" "$at/data/tools" "$at/far/project/deep" "$at/far/media/deep" "$at/far/models/deep"
		touch "$at/data/port"
		# Node.js by a second name: it is large.
		ln "$1/app/"* "$at/editor/app/"
		cp "$1/remove-the-editor.sh" "$at/editor/"
		for one in project media models; do echo dear > "$at/far/$one/deep/dear.txt"; done
		projects="$at/data/projects"
		if [ $whole = yes ]; then projects="$at/far/projects"; fi
		mkdir -p "$projects/holiday" "$projects/.fetch"
		echo dear > "$projects/holiday/project.json"
		echo half > "$projects/.fetch/half.txt"
		if [ $whole = yes ]; then ln -s "$projects" "$at/data/projects"; fi
		ln -s "$at/far/project" "$projects/linked"
		ln -s "$at/far/media" "$projects/holiday/media"
		ln -s "$at/far/models" "$projects/.models"

		echo "--$word, projects behind a link: $whole"
		BOPCUT_NEXT_DATA="$at/data" sh "$at/editor/remove-the-editor.sh" --$word
		test ! -e "$at/editor"
		test ! -e "$at/data/tools"
		for one in project media models; do test -f "$at/far/$one/deep/dear.txt"; done
		if [ $word = keep ]; then
			for one in holiday/project.json holiday/media/deep/dear.txt linked/deep/dear.txt; do test -f "$at/data/projects/$one"; done
		else
			test ! -e "$at/data/projects"
		fi
		# Behind a link nothing of the projects goes, not even what was fetched.
		if [ $whole = yes ]; then test -f "$projects/.fetch/half.txt" && test -f "$projects/holiday/project.json"; else test ! -e "$projects/.fetch"; fi
	done
done
echo PASS
