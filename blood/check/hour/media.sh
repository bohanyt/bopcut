#!/bin/sh
# The footage of the first hour, made up: sh media.sh FOLDER
#   talk.mp4     10 minutes of somebody who talks, 1080p: the time stands in it, a head moves, and the voice pauses
#   talk.json    the words that voice says, with their times
#   street.mp4   40 seconds of another camera, with sound of its own
#   song.mp3     3 minutes with a beat
#   photo.jpg    a photo of 12 megapixels
#   sticker.gif  a small picture that moves, see-through around it
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
cd "$1"
make() { ffmpeg -hide_banner -loglevel error -nostdin -y "$@"; }
font=$(fc-match -f '%{file}' sans:bold)

node "$here/voice.mjs" voice.wav talk.json &
# One minute at a time, on every processor there is: the clock goes on from one to the next.
minute() {
	make -f lavfi -i "gradients=s=1920x1080:r=30:d=60:c0=0x24344d:c1=0x5b4a3a:c2=0x31533f:n=3:speed=0.004:seed=7" -f lavfi -i "color=c=0xd9a07c:s=420x540:r=30:d=60,format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='255*lt(pow((X-210)/205,2)+pow((Y-270)/262,2),1)',trim=end_frame=1,loop=loop=-1:size=1,setpts=N/30/TB" \
		-filter_complex "[0][1]overlay=x='750+60*sin(t*0.9)':y='210+24*sin(t*2.3)':shortest=1,drawbox=x=860:y=560:w=200:h='18+34*abs(sin(t*9))':color=0x7a2f2a:t=fill,noise=alls=9:allf=t,drawtext=fontfile=$font:text='%{eif\\:trunc((t+$1*60)/60)\\:d}\\:%{eif\\:mod(trunc(t),60)\\:d\\:2}':x=70:y=60:fontsize=110:fontcolor=white:borderw=6:bordercolor=black,format=yuv420p" \
		-t 60 -c:v libx264 -preset ultrafast -b:v 5M -maxrate 7M -bufsize 10M -g 60 -threads 1 "minute-$1.mp4"
}
for start in 0 4 8; do
	for i in 0 1 2 3; do
		n=$((start + i))
		[ "$n" -lt 10 ] && minute "$n" &
	done
	wait
done
for n in 0 1 2 3 4 5 6 7 8 9; do echo "file minute-$n.mp4"; done > minutes.txt
make -f concat -i minutes.txt -i voice.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 160k -t 600 -movflags +faststart talk.mp4
rm -f minute-*.mp4 minutes.txt voice.wav

make -f lavfi -i "testsrc2=s=1920x1080:r=30:d=40" -f lavfi -i "anoisesrc=color=brown:amplitude=0.12:duration=40:sample_rate=44100" -c:v libx264 -preset veryfast -b:v 8M -pix_fmt yuv420p -g 60 -c:a aac -shortest -movflags +faststart street.mp4 &
make -f lavfi -i "aevalsrc='0.5*sin(2*PI*55*t)*exp(-9*mod(t,0.5))+0.12*(sin(2*PI*220*t)+sin(2*PI*277.2*t)+sin(2*PI*329.6*t))*(0.6+0.4*sin(2*PI*0.25*t))+0.1*sin(2*PI*(440+110*floor(mod(t,4)))*t)*exp(-5*mod(t,0.25))':s=44100:d=180" -ac 2 -b:a 192k song.mp3 &
make -f lavfi -i "gradients=s=4000x3000:c0=0xf2c14e:c1=0x3f7cac:c2=0xe4572e:n=3:seed=4:d=1" -vf "drawbox=x=1500:y=1000:w=1000:h=1000:color=white@0.8:t=fill" -frames:v 1 -q:v 3 photo.jpg &
make -f lavfi -i "color=c=0x00ff00:s=360x360:r=15:d=2,drawbox=x='120+90*sin(2*PI*t/2)':y=120:w=120:h=120:color=0xff3b7f:t=fill,colorkey=0x00ff00:0.3:0,format=rgba,split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse" sticker.gif &
wait
ls -l
