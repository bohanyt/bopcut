#!/bin/sh
# Installs packages of Ubuntu on a machine of the checks: `sh packages.sh ffmpeg libvulkan1`. The mirror of these
# machines hangs now and then, so each try is cut short and asks somewhere else. What came already is kept.
list=/etc/apt/apt-mirrors.txt
for mirror in "" http://archive.ubuntu.com/ubuntu/ https://mirrors.edge.kernel.org/ubuntu/ http://archive.ubuntu.com/ubuntu/; do
	if [ -n "$mirror" ]; then
		echo "packages: asking $mirror"
		if [ -f "$list" ]; then echo "$mirror" | sudo tee "$list" > /dev/null; fi
	fi
	sudo timeout 60 apt-get -o Acquire::http::Timeout=10 -o Acquire::https::Timeout=10 update > /dev/null 2>&1 || true
	sudo timeout 150 apt-get -o Acquire::http::Timeout=10 -o Acquire::https::Timeout=10 install -y --no-install-recommends "$@" > /dev/null && exit 0
done
echo "::error::The packages could not be installed: no mirror answered."
exit 1
