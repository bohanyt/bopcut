#!/bin/sh
# Made-up files that look like footage in small pictures: sh media.sh FOLDER
set -eu
mkdir -p "$1"
cd "$1"
make() { ffmpeg -hide_banner -loglevel error -y "$@"; }
voice="aevalsrc='0.35*sin(2*PI*(170+30*sin(2*PI*0.7*t))*t)*pow(abs(sin(2*PI*1.7*t)),2)*(0.35+0.65*gt(sin(2*PI*0.23*t),-0.4))':s=48000"
clip() { # name seconds source filter
	make -f lavfi -i "$3" -f lavfi -i "$voice:d=$2" -vf "$4,format=yuv420p" -t "$2" -c:v libx264 -preset veryfast -g 30 -c:a aac -shortest "$1.mp4"
}
clip "harbour walk" 26 "gradients=s=1280x720:r=30:c0=0x0b3d66:c1=0xf2a65a:c2=0x5fb0c9:c3=0x1b2a41:n=4:speed=0.02:d=26" "drawbox=x=0:y=520:w=1280:h=200:color=0x102a3a@0.8:t=fill,drawbox=x='mod(t*90,1280)':y=380:w=90:h=170:color=0xf4d35e:t=fill"
clip "market stalls" 18 "gradients=s=1280x720:r=30:c0=0x7a1f3d:c1=0xf08a4b:c2=0x2d6a4f:c3=0xe9c46a:n=4:speed=0.03:d=18" "drawbox=x=160:y=260:w=220:h=300:color=0x264653:t=fill,drawbox=x=520:y=220:w=260:h=340:color=0xe76f51:t=fill,drawbox=x=900:y=280:w=200:h=280:color=0x2a9d8f:t=fill"
clip "night train" 14 "gradients=s=1280x720:r=30:c0=0x05060f:c1=0x27306b:c2=0x0e7c86:c3=0x111111:n=4:speed=0.05:d=14" "drawbox=x='1280-mod(t*600,1500)':y=330:w=260:h=50:color=0xffe9a8:t=fill"
make -f lavfi -i "gradients=s=1200x900:c0=0xc9184a:c1=0xffb3c1:c2=0x590d22:n=3:d=1" -frames:v 1 "ticket.png"
make -f lavfi -i "aevalsrc='0.4*sin(2*PI*110*t)*exp(-6*mod(t,0.5))+0.2*sin(2*PI*440*t)*exp(-9*mod(t+0.25,0.5))':s=48000:d=60" "street song.wav"
make -f lavfi -i "$voice:d=30" "voice over.wav"
