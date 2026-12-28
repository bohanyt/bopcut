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
ls -l "$out"
