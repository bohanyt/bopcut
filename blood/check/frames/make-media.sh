#!/bin/sh
# Makes the media of the check `frames` with ffmpeg, into SCRATCH/media. Nothing here is a recording.
#
# The moving ones have fine lines, flat colours and a colour that runs over, and no two of their pictures are alike: a
# picture that comes one too early or too late is another one, and so is one in other colours.
set -e
out="$SCRATCH/media"
mkdir -p "$out"
q="-hide_banner -loglevel error -y"
x="-c:v libx264 -preset veryfast -crf 12 -pix_fmt yuv420p"
said="-colorspace bt709 -color_primaries bt709 -color_trc bt709"
hd="scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
# moving <width> <height> <pictures a second> <seconds>
moving() { echo "testsrc2=s=$1x$2:r=$3:d=$4,format=gbrp"; }
film() { # film <name> <width> <height> <pictures a second> <seconds>
	ffmpeg $q -f lavfi -i "$(moving "$2" "$3" "$4" "$5")" -vf "$hd" $x $said -g 48 -bf 2 "$out/$1"
}

film wide.mp4 640 360 30 5 &
film tall.mp4 360 640 30 5 &
film f24.mp4 640 360 24 4 &
film f2397.mp4 640 360 24000/1001 4 &
film f25.mp4 640 360 25 4 &
wait
film f2997.mp4 640 360 30000/1001 4 &
film f50.mp4 640 360 50 4 &
film f60.mp4 640 360 60 4 &
# A phone held upright: a wide file that says "turn me".
film lying.mp4 640 360 30 3 &
# Says nothing of its colours, and writes them as the browser takes those of a small picture.
ffmpeg $q -f lavfi -i "$(moving 640 360 30 3)" -vf "scale=out_color_matrix=bt601:out_range=tv,format=yuv420p" $x "$out/small-sd.mp4" &
wait
ffmpeg $q -display_rotation 90 -i "$out/lying.mp4" -c copy "$out/turned.mp4"
# From black to white with all steps, as phones write them.
ffmpeg $q -f lavfi -i "$(moving 640 360 30 3)" -vf "scale=out_color_matrix=bt709:out_range=pc,format=yuvj420p" -c:v libx264 -preset veryfast -crf 12 $said -color_range pc "$out/full.mp4" &
# More light than a screen has, ten bits: HLG as phones write it, and PQ.
hdr="-c:v libvpx-vp9 -profile:v 2 -pix_fmt yuv420p10le -b:v 3M -cpu-used 8 -row-mt 1 -colorspace bt2020nc -color_primaries bt2020 -color_range tv"
ffmpeg $q -f lavfi -i "$(moving 640 360 30 1)" -vf "scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le" $hdr -color_trc arib-std-b67 "$out/hlg.webm" &
ffmpeg $q -f lavfi -i "$(moving 640 360 30 1)" -vf "scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le" $hdr -color_trc smpte2084 "$out/pq.webm" &
# See-through at its edges.
ffmpeg $q -f lavfi -i "testsrc2=s=320x320:r=30:d=2,format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*clip((150-hypot(X-160,Y-160))/40,0,1)'" -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 2M -cpu-used 8 "$out/clear.webm" &
# Pictures that come unevenly, as screen recordings have them.
ffmpeg $q -f lavfi -i "$(moving 640 360 30 3)" -vf "setpts='if(lt(N,30),N,30+2*(N-30))/30/TB',$hd" -fps_mode vfr $x $said "$out/uneven.mp4" &
wait
ffmpeg $q -f lavfi -i "testsrc2=s=800x600:r=1:d=1" -frames:v 1 "$out/photo.png"
ffmpeg $q -i "$out/photo.png" -q:v 2 "$out/photo.jpg"
ffmpeg $q -f lavfi -i "testsrc2=s=300x300:r=1:d=1,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip((140-hypot(X-150,Y-150))/60,0,1)'" -frames:v 1 "$out/soft.png"
ffmpeg $q -f lavfi -i "testsrc2=s=160x160:r=12:d=1" "$out/moving.gif"
# What is kept of a picture: a disc that wanders.
ffmpeg $q -f lavfi -i "color=black:s=640x360:r=30:d=5,format=gray,geq=lum='255*clip((110-hypot(X-320-60*sin(T*2),Y-180))/6,0,1)'" -pix_fmt yuv420p -c:v libx264 -preset veryfast -crf 12 "$out/mask.mp4"
# A green ground with something before it.
ffmpeg $q -f lavfi -i "color=0x00b140:s=640x360:r=30:d=3,format=gbrp" -f lavfi -i "testsrc2=s=200x200:r=30:d=3,format=gbrp" -filter_complex "[0][1]overlay=x='100+60*t':y=80:format=gbrp,$hd" $x $said "$out/green.mp4"
# Sound: a voice-like sweep that says where one is, and the same in a film.
ffmpeg $q -f lavfi -i "aevalsrc='0.3*sin(2*PI*(200*t+60*t*t))*(0.6+0.4*sin(2*PI*3*t))|0.2*sin(2*PI*(330*t+40*t*t))':s=48000:d=6" -c:a pcm_s16le "$out/sweep.wav"
# At another rate, and on one side alone.
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*440*t)':s=44100:d=4" -c:a pcm_s16le "$out/tone44.wav"
ffmpeg $q -f lavfi -i "aevalsrc='0.25*sin(2*PI*440*t)|0':s=48000:d=2" -c:a pcm_s16le "$out/left.wav"
ffmpeg $q -i "$out/wide.mp4" -i "$out/sweep.wav" -c:v copy -c:a aac -b:a 192k -shortest "$out/heard.mp4"
{ echo "LUT_3D_SIZE 2"; for b in 0 1; do for g in 0 1; do for r in 0 1; do echo "$g $b $r"; done; done; done; } > "$out/turn.cube"
# What lies behind a box, an animation that is drawn, and models.
ffmpeg $q -f lavfi -i "testsrc=s=640x360:r=1:d=1" -frames:v 1 "$out/plate.png"
here=$(cd "$(dirname "$0")" && pwd)
node --input-type=module -e '
const [here, out] = process.argv.slice(1);
const { writeFileSync } = await import("node:fs");
const { LOTTIE } = await import(`${here}/../lib/lottie.mjs`);
const { crane, dice } = await import(`${here}/../space/made-up.mjs`);
writeFileSync(`${out}/tiny.json`, LOTTIE);
writeFileSync(`${out}/crane.glb`, crane());
writeFileSync(`${out}/dice.glb`, dice());
' "$here" "$out"
ls "$out" | wc -l
