#!/bin/sh
# The footage of a working day, made up: sh media.sh FOLDER [short]
#   recording.mp4          20 minutes, landscape: each second has a colour and a tone of its own (signs.mjs)
#   recording.json         the words in it, with their times
#   phone-1.mp4, -2.mp4    40 and 25 seconds as a phone keeps them: lying, with the turn written beside, 30 and 60 pictures a second
#   photo-01.jpg … -10.png ten pictures of many sizes, one of 12 megapixels and two that are see-through
#   song.mp3               3 minutes with a beat, in tones the recording does not have
#   whoosh.wav, ding.mp3, boom.wav
# With "short" a minute of the recording, 12 and 8 seconds of the phone, and 40 of the song.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
cd "$1"
make() { ffmpeg -hide_banner -loglevel error -nostdin -y "$@"; }
if [ "${2:-}" = short ]; then part=15 first=12 second=8 song=40; else part=300 first=40 second=25 song=180; fi
font=$(fc-match -f '%{file}' sans:bold)

node "$here/made.mjs" sound $((part * 4)) sound.wav &
# A quarter on each processor: the clock goes on from one to the next.
for i in 0 1 2 3; do
	node "$here/made.mjs" picture $((part * i)) "$part" | ffmpeg -hide_banner -loglevel error -y -f rawvideo -pix_fmt rgb24 -s 192x108 -framerate 1 -i - \
		-vf "scale=1920:1080:flags=neighbor,fps=30,drawbox=x=60:y=900:w='20+600*mod(t\,1)':h=60:color=white:t=fill,drawtext=fontfile=$font:text='%{eif\\:t+$((part * i))\\:d}':x=60:y=60:fontsize=90:fontcolor=white:borderw=5,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709" \
		-t "$part" -c:v libx264 -preset ultrafast -crf 23 -g 60 -threads 1 -video_track_timescale 15360 "part-$i.mp4" &
done
wait
for i in 0 1 2 3; do echo "file part-$i.mp4"; done > parts.txt
make -f concat -i parts.txt -i sound.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 128k -movflags +faststart recording.mp4
mv sound.wav.json recording.json
rm -f part-?.mp4 parts.txt sound.wav

phone() {
	make -f lavfi -i "testsrc2=s=1920x1080:r=$2:d=$3" -f lavfi -i "sine=$4:d=$3:r=44100" -c:v libx264 -preset ultrafast -b:v 12M -pix_fmt yuv420p -g "$2" -af volume=0.15 -c:a aac -shortest "flat-$1.mp4"
	make -display_rotation 90 -i "flat-$1.mp4" -c copy -movflags +faststart "phone-$1.mp4"
	rm "flat-$1.mp4"
}
phone 1 30 "$first" 2300 &
phone 2 60 "$second" 2500 &
make -f lavfi -i "aevalsrc='0.4*sin(2*PI*55*t)*exp(-9*mod(t,0.5))+0.12*(sin(2*PI*220*t)+sin(2*PI*277.2*t))*(0.6+0.4*sin(2*PI*0.25*t))+0.08*sin(2*PI*3000*t)*exp(-30*mod(t,0.5))':s=44100:d=$song" -ac 2 -b:a 192k song.mp3 &
make -f lavfi -i "anoisesrc=d=0.8:c=pink:a=0.5" -af "afade=t=in:d=0.4,afade=t=out:st=0.4:d=0.4" whoosh.wav &
make -f lavfi -i "sine=1900:d=0.6" -af "afade=t=out:st=0.05:d=0.5" ding.mp3 &
make -f lavfi -i "sine=60:d=1" -af "volume=3,afade=t=out:st=0.1:d=0.9" boom.wav &
i=0
for size in 4000x3000 1080x1920 1920x1080 800x800 3000x4000 640x480 1200x1600 2048x1365; do
	i=$((i + 1))
	make -f lavfi -i "gradients=s=$size:c0=0xf2c14e:c1=0x3f7cac:c2=0xe4572e:n=3:seed=$i:d=1" -frames:v 1 -q:v 3 "photo-0$i.jpg"
done
make -f lavfi -i "color=c=0xff3b7f:s=600x600:d=1,format=rgba,geq=r='p(X,Y)':g='59':b='127':a='255*lt(hypot(X-300,Y-300),280)'" -frames:v 1 photo-09.png
make -f lavfi -i "color=c=0x22cc88:s=900x300:d=1,format=rgba,geq=r='34':g='204':b='136':a='255*lt(abs(Y-150),100)'" -frames:v 1 photo-10.png
wait
ls -l
