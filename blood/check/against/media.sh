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
make -f lavfi -i "color=c=teal:s=600x900" -frames:v 1 tall.png
# A beat every half second, so 120 a minute, and a voice that speaks at 1 to 2.5 s and at 4 to 5 s of silence.
make -f lavfi -i "aevalsrc='0.6*sin(2*PI*180*t)*exp(-18*mod(t,0.5))*(1+0.6*lt(mod(t,2),0.1))':s=48000:d=16" song.wav
make -f lavfi -i "aevalsrc='0.08*sin(2*PI*300*t)*(between(t,1,2.5)+between(t,4,5))':s=48000:d=8" quiet.wav
# A recording with two sounds, as a recorder makes that keeps the microphone apart.
make -f lavfi -i "color=c=navy:s=1280x720:r=30:d=6" -f lavfi -i "sine=frequency=500:sample_rate=48000:duration=6" \
	-f lavfi -i "sine=frequency=700:sample_rate=48000:duration=6" -map 0:v -map 1:a -map 2:a \
	-vf format=yuv420p -c:v libx264 -preset ultrafast -g 30 -c:a aac -shortest tracks.mp4
