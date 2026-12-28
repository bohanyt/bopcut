#!/bin/sh
# Installs packages of the system in a check on GitHub: sh check/install.sh ffmpeg
# A mirror that hangs is given up and asked again.
for try in 1 2 3; do
	sudo timeout 60 apt-get update -qq || true
	sudo timeout 180 apt-get install -y -qq --no-install-recommends "$@" > /dev/null && exit 0
	echo "try $try: the packages did not come" >&2
done
exit 1
