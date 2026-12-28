#!/bin/sh
# The made-up files of the check, by ffmpeg: sh media.sh FOLDER
# film.mp4 changes its colour at 3, 5.5 and 8 s, so that the first editor's split by shots cuts it there.
set -eu
mkdir -p "$1"
cd "$1"
make() { ffmpeg -hide_banner -loglevel error -y "$@"; }
colour() { echo "color=c=$1:s=1280x720:r=30:d=$2"; }
make -f lavfi -i "$(colour red 3)" -f lavfi -i "$(colour blue 2.5)" -f lavfi -i "$(colour green 2.5)" -f lavfi -i "$(colour yellow 4)" \
	-f lavfi -i "sine=frequency=330:sample_rate=48000:duration=12" \
	-filter_complex "[0][1][2][3]concat=n=4:v=1:a=0,format=yuv420p[v]" -map "[v]" -map 4:a \
	-c:v libx264 -preset ultrafast -g 30 -c:a aac -shortest film.mp4
make -f lavfi -i "color=c=purple:s=1280x720:r=30:d=6" -f lavfi -i "sine=frequency=220:sample_rate=48000:duration=6" \
	-vf format=yuv420p -c:v libx264 -preset ultrafast -g 30 -c:a aac -shortest second.mp4
make -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=10" voice.wav
make -f lavfi -i "color=c=orange:s=800x600" -frames:v 1 photo.png
