#!/bin/sh
# Makes the media of the checks with ffmpeg, into SCRATCH/media. Nothing here is a recording: colours, bars and tones.
#
# A moving file carries the number of each frame as bars from left to right: bar i is light when bit i of the
# number is set. So a frame that was decoded can be named.
set -e
out="$SCRATCH/media"
mkdir -p "$out"
q="-hide_banner -loglevel error -y"
bars() { # bars <how many> : the filter that draws a frame's number
  echo "format=gray,geq=lum='255*mod(floor(N/pow(2,floor(X*$1/W))),2)'"
}

# Still pictures: red on the left, blue on the right.
ffmpeg $q -f lavfi -i color=red:s=32x32 -f lavfi -i color=blue:s=32x32 -filter_complex hstack -frames:v 1 "$out/still.png"
ffmpeg $q -i "$out/still.png" -q:v 2 "$out/still.jpg"
ffmpeg $q -f lavfi -i color=green:s=6000x100 -frames:v 1 "$out/big.png"
head -c 60 "$out/still.png" > "$out/broken.png"
# A picture that moves: 8 frames, a tenth of a second each.
ffmpeg $q -f lavfi -i "color=black:s=64x16:r=10:d=0.8,$(bars 4)" "$out/moving.gif"
ffmpeg $q -f lavfi -i "color=black:s=64x16:r=10:d=0.8,$(bars 4)" -loop 0 -lossless 1 "$out/moving.webp" || true

# Video: 3 seconds at 30 frames a second, with frames that lean on later ones, as cameras write them.
v="-c:v libx264 -preset veryfast -pix_fmt yuv420p"
ffmpeg $q -f lavfi -i "color=black:s=320x180:r=30:d=3,$(bars 12)" $v -g 30 -bf 2 "$out/steady.mp4"
ffmpeg $q -f lavfi -i "color=black:s=320x180:r=30:d=3,$(bars 12)" -c:v libvpx-vp9 -b:v 400k -g 30 "$out/steady.webm"
# The same with what a player needs first at the front of the file: the damaged copy is made of it.
ffmpeg $q -i "$out/steady.mp4" -c copy -movflags +faststart "$out/front.mp4"
# Frames that come unevenly: 30 in the first second, then 10 a second up to 3 seconds.
ffmpeg $q -f lavfi -i "color=black:s=320x180:r=30:d=1.7,$(bars 12)" -vf "setpts='if(lt(N,30),N,30+3*(N-30))'" -fps_mode vfr $v -g 30 "$out/uneven.mp4"
# A phone held upright: the file is wide, red left and blue right, and says "turn me".
ffmpeg $q -f lavfi -i color=red:s=160x180:r=30:d=1 -f lavfi -i color=blue:s=160x180:r=30:d=1 -filter_complex hstack $v "$out/flat.mp4"
ffmpeg $q -display_rotation 90 -i "$out/flat.mp4" -c copy "$out/side.mp4"
# A larger file, to see that only parts of it are fetched.
ffmpeg $q -f lavfi -i "testsrc2=s=640x360:r=30:d=40,noise=alls=30:allf=t" -c:v libx264 -preset ultrafast -b:v 3M -pix_fmt yuv420p -g 60 "$out/long.mp4"

# Sound: a tone of 440 Hz an eighth of full level, and clicks every half second with a smaller one at 0.1 s.
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*440*t)':s=48000:d=4" -c:a pcm_s16le "$out/tone.wav"
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*440*t)':s=44100:d=4" -c:a pcm_s16le "$out/tone44.wav"
# High tones at other rates than that of the mix: one that belongs in it, and one above all it can hold.
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*15000*t)':s=44100:d=4" -c:a pcm_s16le "$out/high44.wav"
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*30000*t)':s=96000:d=4" -c:a pcm_s16le "$out/above96.wav"
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*440*t)':s=48000:d=70" -c:a pcm_s16le "$out/long.wav"
ffmpeg $q -f lavfi -i "aevalsrc='0.8*lt(mod(t,0.5),0.002)+0.4*between(t,0.1,0.102)':s=48000:d=4" -c:a pcm_s16le "$out/clicks.wav"
ffmpeg $q -i "$out/clicks.wav" -c:a aac -b:a 128k "$out/clicks.m4a"
ffmpeg $q -i "$out/clicks.wav" -ar 44100 -c:a libmp3lame -b:a 192k -metadata title=Clicks "$out/clicks.mp3"
# The same tone for 40 seconds, with half a second in the middle that is not sound any more.
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*440*t)':s=48000:d=40" -c:a aac -b:a 96k "$out/hurt.m4a"
half=$(($(wc -c < "$out/hurt.m4a") / 2))
head -c 3000 "$out/big.png" | dd of="$out/hurt.m4a" bs=1 seek="$half" conv=notrunc status=none
ffmpeg $q -f lavfi -i "aevalsrc='0.25*sin(2*PI*440*t)|0':s=48000:d=2" -c:a pcm_s16le "$out/left.wav"
# The same tone for nine seconds as phones, recorders and sites pack it: each kind has its own times for its packets.
ffmpeg $q -f lavfi -i "aevalsrc='0.125*sin(2*PI*440*t)':s=48000:d=9" -ac 2 -c:a pcm_s16le "$out/nine.wav"
ffmpeg $q -i "$out/nine.wav" -c:a aac -b:a 192k "$out/nine.m4a"
ffmpeg $q -i "$out/nine.wav" -c:a aac -b:a 192k "$out/nine.mkv"
ffmpeg $q -i "$out/nine.wav" -c:a libopus -b:a 128k "$out/nine.webm"
ffmpeg $q -i "$out/nine.wav" -c:a libmp3lame -b:a 192k "$out/nine.mp3"
ffmpeg $q -i "$out/nine.wav" -c:a flac "$out/nine.flac"
# Six channels, each with a tone of its own: left, right, middle, deep, behind left, behind right.
six="aevalsrc='0.1*sin(2*PI*300*t)|0.1*sin(2*PI*400*t)|0.1*sin(2*PI*500*t)|0.1*sin(2*PI*60*t)|0.1*sin(2*PI*700*t)|0.1*sin(2*PI*800*t)':s=48000:d=2:c=5.1"
ffmpeg $q -f lavfi -i "$six" -c:a pcm_s16le "$out/six.wav"
ffmpeg $q -f lavfi -i "$six" -c:a aac -b:a 384k "$out/six.m4a"
# A video with sound, for the export.
ffmpeg $q -i "$out/steady.mp4" -i "$out/clicks.wav" -c:v copy -c:a aac -b:a 128k -shortest "$out/sound.mp4"
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,start_time:stream_side_data=rotation -of compact "$out/steady.mp4" || true
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,start_time:stream_side_data=rotation -of compact "$out/uneven.mp4" || true
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,start_time:stream_side_data=rotation -of compact "$out/side.mp4" || true
ls -l "$out"
