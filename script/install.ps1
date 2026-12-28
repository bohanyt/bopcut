# Sets bopcut up on Windows: the code, the tools it needs, and a shortcut that starts it.
#
#   irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/install.ps1 | iex
#
# Nothing is installed into Windows and no administrator permission is asked for. A tool that the
# computer lacks is downloaded into bopcut's own tools folder. Run this again at any time: what is
# already there is kept, and a copy whose editor never got to start is repaired.
param(
	# Where bopcut goes. Projects are saved inside it, in the workspace folder.
	[string]$Dir = $(if ($env:BOPCUT_DIR) { $env:BOPCUT_DIR } else { Join-Path $env:USERPROFILE "bopcut" }),
	# Where downloaded tools go. script\bopcut.cmd looks in this default place, or in BOPCUT_TOOLS when that is set.
	[string]$ToolsDir = $(if ($env:BOPCUT_TOOLS) { $env:BOPCUT_TOOLS } else { Join-Path $env:LOCALAPPDATA "bopcut\tools" }),
	[string]$Repo = "https://github.com/bohanyt/bopcut",
	# Folders that get a bopcut shortcut. The default is the desktop and the Start menu.
	[string[]]$ShortcutDirs,
	# Leave out ffmpeg and yt-dlp, which only some features need.
	[switch]$NoExtras,
	# Leave out the shortcuts and the line in Windows' list of apps.
	[switch]$NoShortcut,
	[switch]$NoStart
)

& {
	param($Dir, $ToolsDir, $Repo, $ShortcutDirs, $NoExtras, $NoShortcut, $NoStart)
	$ErrorActionPreference = "Stop"
	$ProgressPreference = "SilentlyContinue"

	$indonesian = (Get-UICulture).TwoLetterISOLanguageName -eq "id"
	$words = if ($indonesian) {
		@{
			intro = "Memasang bopcut ke {0}"
			promise = "Tidak ada yang dipasang ke Windows dan tidak perlu izin administrator."
			tools = "1/4 Menyiapkan alat"
			found = "  {0} sudah ada."
			download = "  Mengunduh {0} (sekitar {1} MB)..."
			optional = "  {0} tidak terunduh. bopcut tetap jalan tanpa itu."
			code = "2/4 Mengunduh bopcut"
			codeSize = "  Sekitar 17 MB..."
			kept = "  bopcut sudah ada di {0}. Ia memperbarui dirinya sendiri setiap dijalankan."
			repair = "  bopcut di {0} belum punya editor yang jadi. Mengambil versi terbarunya..."
			resume = "  Unduhan bopcut di {0} terhenti di tengah jalan. Melanjutkannya..."
			occupied = "{0} sudah berisi berkas lain. Kosongkan dulu, atau pilih folder lain dengan BOPCUT_DIR."
			cloneFailed = "bopcut tidak terunduh dari {0}. Periksa koneksi internet, lalu jalankan lagi."
			toolFailed = "{0} tidak terunduh. Periksa koneksi internet, lalu jalankan lagi."
			toolChanged = "{0} yang terunduh tidak sama dengan yang diterbitkan pembuatnya (checksum-nya beda), jadi tidak dipasang. Jalankan lagi nanti."
			space = "bopcut butuh sekitar {0} GB kosong di {1}, yang kosong {2} GB. Kosongkan sebagian, atau pilih folder lain dengan BOPCUT_DIR."
			toolBusy = "  {0} tidak diunduh: {1} sudah berisi berkas lain. Kosongkan foldernya, atau isi BOPCUT_TOOLS dengan folder lain."
			settings = "3/4 Pengaturan"
			settingsKept = "  Pengaturanmu dipertahankan."
			settingsNew = "  Pengaturan bawaan ditulis."
			shortcut = "4/4 Shortcut"
			skipped = "  Dilewati."
			done = "bopcut sudah terpasang."
			startWith = "Jalankan dengan shortcut bopcut, atau dengan {0}."
			starting = "bopcut sedang dijalankan. Yang pertama mengunduh editornya dulu, sekitar 35 MB."
			icon = "Browser terbuka sendiri kalau sudah siap. Ikon bopcut ada di dekat jam, mungkin di balik panah ^: klik untuk membuka, klik kanan untuk menghentikan."
		}
	} else {
		@{
			intro = "Setting bopcut up in {0}"
			promise = "Nothing is installed into Windows and no administrator permission is needed."
			tools = "1/4 Getting the tools"
			found = "  {0} is already here."
			download = "  Downloading {0} (about {1} MB)..."
			optional = "  {0} could not be downloaded. bopcut works without it."
			code = "2/4 Downloading bopcut"
			codeSize = "  About 17 MB..."
			kept = "  bopcut is already in {0}. It updates itself each time it starts."
			repair = "  The bopcut in {0} has no finished editor yet. Getting the newest version..."
			resume = "  The download of bopcut in {0} was stopped halfway. Going on with it..."
			occupied = "{0} already holds other files. Empty it, or choose another folder with BOPCUT_DIR."
			cloneFailed = "bopcut could not be downloaded from {0}. Check the internet connection, then run this again."
			toolFailed = "{0} could not be downloaded. Check the internet connection, then run this again."
			toolChanged = "The {0} that arrived is not the one its makers published (its checksum differs), so it was not installed. Run this again later."
			space = "bopcut needs about {0} GB free on {1}, and {2} GB is free. Free some space, or choose another folder with BOPCUT_DIR."
			toolBusy = "  {0} was not downloaded: {1} already holds other files. Empty it, or set BOPCUT_TOOLS to another folder."
			settings = "3/4 Settings"
			settingsKept = "  Your settings were kept."
			settingsNew = "  The default settings were written."
			shortcut = "4/4 Shortcut"
			skipped = "  Skipped."
			done = "bopcut is set up."
			startWith = "Start it with the bopcut shortcut, or with {0}."
			starting = "bopcut is starting. The first start downloads the editor, about 35 MB."
			icon = "Your browser opens when it is ready. The bopcut icon is near the clock, maybe behind the ^ arrow: click it to open bopcut, right-click it to stop."
		}
	}

	function Test-Tool($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }

	# A Node the editor's server runs on: 20.9 or later, the oldest that Next 16 (the editor's) supports. With an
	# older one, or none, bopcut gets its own: under Bun the server cannot load its pages on Windows.
	function Test-NodeVersion($program) {
		try { $version = [version](((& $program --version) -replace '^v', '') -replace '-.*$', '') } catch { return $false }
		return $version -ge [version]"20.9"
	}

	# The shortcut starts bopcut from Explorer, so only the saved PATH counts, not a change made in this window
	# (a version manager's profile script, say). The launcher looks for node.exe, the first one on that PATH.
	function Test-Node {
		$saved = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
		foreach ($folder in [Environment]::ExpandEnvironmentVariables($saved) -split ";") {
			if (-not $folder.Trim()) { continue }
			try { $program = [IO.Path]::Combine($folder.Trim().Trim('"'), "node.exe") } catch { continue }
			if (Test-Path -LiteralPath $program -PathType Leaf) { return (Test-NodeVersion $program) }
		}
		return $false
	}

	# The newest Node 24, a long-term support line. A fixed version stands in when the list cannot be read.
	function Get-NodeVersion {
		try {
			[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
			# Read into a variable first: Windows PowerShell hands the parsed list on as one item when piped directly.
			$releases = Invoke-RestMethod -UseBasicParsing -TimeoutSec 30 "https://nodejs.org/dist/index.json"
			$release = @($releases) | Where-Object { $_.version -like "v24.*" -and $_.files -contains "win-x64-zip" } | Select-Object -First 1
			if ($release) { return $release.version }
		} catch { }
		return "v24.14.1"
	}

	function Get-File($url, $file) {
		$curl = Join-Path $env:SystemRoot "System32\curl.exe"
		if (Test-Path $curl) {
			# curl gives up on a stalled download (under 1 KB/s for a minute) instead of holding the setup, and
			# at once on a server that asks to come back after the five minutes it may retry for (Retry-After).
			& $curl --location --fail --progress-bar --connect-timeout 30 --speed-limit 1024 --speed-time 60 --retry 2 --retry-max-time 300 --output $file $url
			if ($LASTEXITCODE -ne 0) { throw "download failed" }
		} else {
			[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
			Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file
		}
	}

	# A download whose SHA-256 is not the one its makers published (`sha256:…` or the bare hex) stops here.
	function Test-Sum($file, $sum) {
		if (-not $sum) { throw "no checksum" }
		if ((Get-FileHash -Algorithm SHA256 $file).Hash -ne ($sum -replace '^sha256:', '')) { throw "checksum mismatch" }
	}

	# The checksum GitHub keeps of a release's file, when the release is read.
	function Get-Release($repository) {
		[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
		return Invoke-RestMethod -UseBasicParsing -TimeoutSec 30 "https://api.github.com/repos/$repository/releases/latest"
	}

	function Expand-Zip($zip, $folder) {
		New-Item -ItemType Directory -Force $folder | Out-Null
		$tar = Join-Path $env:SystemRoot "System32\tar.exe"
		if (Test-Path $tar) {
			& $tar -xf $zip -C $folder
			if ($LASTEXITCODE -ne 0) { throw "unpacking failed" }
		} else {
			Expand-Archive -Path $zip -DestinationPath $folder -Force
		}
	}

	# Windows keeps the files of a folder compressed and opens them as before: the tools take half the room. An older
	# Windows that cannot do this leaves them as they are.
	function Compress-Folder($folder) {
		$compact = Join-Path $env:SystemRoot "System32\compact.exe"
		if (Test-Path $compact) { & $compact /c "/s:$folder" /exe:xpress16k /i /q | Out-Null }
	}

	# The Bun that bopcut is built and tested with ("packageManager" in package.json). Its baseline build also runs on
	# processors without AVX2, such as those of many small laptops.
	$bunVersion = "1.2.18"
	$bunHash = "3ce9cd9f7f01a47f8aa82577ae4f6ab89a2ef43566ed4f5a8106fd59a53e73ef"

	# The newest MinGit, the copy of Git made for bundling with other programs, with its checksum. A fixed version
	# stands in when the list cannot be read.
	function Get-GitDownload {
		try {
			$asset = (Get-Release "git-for-windows/git").assets | Where-Object { $_.name -match '^MinGit-[\d.]+-64-bit\.zip$' -and $_.digest } | Select-Object -First 1
			if ($asset) { return @{ url = $asset.browser_download_url; sum = $asset.digest } }
		} catch { }
		return @{ url = "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip"
			sum = "e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28" }
	}

	# The newest ffmpeg "essentials" build, from its maker's copy on GitHub, with its checksum. A fixed version stands
	# in when the list cannot be read, and the maker's own site comes last, with the checksum it publishes beside it.
	function Get-FfmpegDownloads {
		$downloads = @()
		try {
			$downloads += @((Get-Release "GyanD/codexffmpeg").assets | Where-Object { $_.name -match '^ffmpeg-[\d.]+-essentials_build\.zip$' -and $_.digest } |
				Select-Object -First 1 | ForEach-Object { @{ url = $_.browser_download_url; sum = $_.digest } })
		} catch { }
		$downloads + @(
			@{ url = "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip"; sum = "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd" },
			@{ url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"; sum = $null }
		)
	}

	# Each tool: the command, where its program sits under the tools folder, its size, and how to fetch it into an empty folder.
	$tools = @(
		@{ name = "git"; label = "Git"; bin = "git\cmd"; size = 50; needed = $true; fetch = {
			param($work, $target)
			$git = Get-GitDownload
			Get-File $git.url (Join-Path $work "git.zip")
			Test-Sum (Join-Path $work "git.zip") $git.sum
			Expand-Zip (Join-Path $work "git.zip") $target
			# bopcut's code is public: the programs for signing in, 50 of the 122 MB, have nothing to do. A copy of your own may need them.
			if ($Repo -eq "https://github.com/bohanyt/bopcut") {
				foreach ($unused in "git-credential-*", "gcmcore.dll", "Atlassian*", "Avalonia*", "GitHub.dll", "GitLab.dll", "HarfBuzz*", "MicroCom*", "Microsoft.*", "SkiaSharp*", "System.*", "av_lib*", "libHarfBuzz*", "libSkia*", "msalruntime*") {
					Remove-Item (Join-Path $target "*64\bin\$unused") -Force -ErrorAction SilentlyContinue
				}
				& (Join-Path $target "cmd\git.exe") config --file (Join-Path $target "etc\gitconfig") --unset-all credential.helper
			}
		} },
		@{ name = "bun"; label = "Bun"; bin = "bun"; size = 39; needed = $true; fetch = {
			param($work, $target)
			Get-File "https://github.com/oven-sh/bun/releases/download/bun-v$bunVersion/bun-windows-x64-baseline.zip" (Join-Path $work "bun.zip")
			Test-Sum (Join-Path $work "bun.zip") $bunHash
			Expand-Zip (Join-Path $work "bun.zip") (Join-Path $work "bun")
			New-Item -ItemType Directory -Force $target | Out-Null
			Move-Item (Get-ChildItem (Join-Path $work "bun") -Recurse -Filter "bun.exe" | Select-Object -First 1).FullName (Join-Path $target "bun.exe")
		} },
		# Only node.exe is kept: the editor's server needs nothing else from the archive.
		@{ name = "node"; label = "Node.js"; bin = "node"; size = 38; needed = $true; present = { Test-Node }; usable = { param($program) Test-NodeVersion $program }; fetch = {
			param($work, $target)
			$version = Get-NodeVersion
			$name = "node-$version-win-x64"
			Get-File "https://nodejs.org/dist/$version/$name.zip" (Join-Path $work "node.zip")
			Get-File "https://nodejs.org/dist/$version/SHASUMS256.txt" (Join-Path $work "SHASUMS256.txt")
			$line = Get-Content (Join-Path $work "SHASUMS256.txt") | Where-Object { $_ -match "^[0-9a-f]{64}\s+$([regex]::Escape($name))\.zip$" } | Select-Object -First 1
			Test-Sum (Join-Path $work "node.zip") $(if ($line) { ($line -split "\s+")[0] })
			Expand-Zip (Join-Path $work "node.zip") (Join-Path $work "node")
			New-Item -ItemType Directory -Force $target | Out-Null
			Move-Item (Get-ChildItem (Join-Path $work "node") -Recurse -Filter "node.exe" | Select-Object -First 1).FullName (Join-Path $target "node.exe")
		} },
		@{ name = "ffmpeg"; label = "ffmpeg"; bin = "ffmpeg\bin"; size = 120; needed = $false; fetch = {
			param($work, $target)
			$zip = Join-Path $work "ffmpeg.zip"
			$unpacked = Join-Path $work "ffmpeg"
			$build = $null
			$changed = $false
			# Each source in turn, until one gives a zip holding bin\ffmpeg.exe whose checksum is the published one.
			foreach ($source in Get-FfmpegDownloads) {
				try {
					foreach ($old in $zip, $unpacked) { if (Test-Path $old) { Remove-Item -Recurse -Force $old } }
					Get-File $source.url $zip
					$sum = $source.sum
					if (-not $sum) {
						Get-File "$($source.url).sha256" (Join-Path $work "ffmpeg.sha256")
						$sum = ((Get-Content (Join-Path $work "ffmpeg.sha256") -Raw) -split "\s+")[0]
					}
					try { Test-Sum $zip $sum } catch { $changed = $true; throw }
					Expand-Zip $zip $unpacked
					$build = Get-ChildItem $unpacked -Directory | Where-Object { Test-Path (Join-Path $_.FullName "bin\ffmpeg.exe") } | Select-Object -First 1
					if ($build) { break }
				} catch { }
			}
			if (-not $build) { throw $(if ($changed) { "checksum mismatch" } else { "download failed" }) }
			# Only ffmpeg and ffprobe are used: the player and the manuals are more than a third of the 330 MB.
			foreach ($unused in "bin\ffplay.exe", "doc") {
				Remove-Item -LiteralPath (Join-Path $build.FullName $unused) -Recurse -Force -ErrorAction SilentlyContinue
			}
			Move-Item $build.FullName $target
		} },
		@{ name = "yt-dlp"; label = "yt-dlp"; bin = "yt-dlp"; size = 25; needed = $false; fetch = {
			param($work, $target)
			Get-File "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" (Join-Path $work "yt-dlp.exe")
			Get-File "https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS" (Join-Path $work "SHA2-256SUMS")
			$line = Get-Content (Join-Path $work "SHA2-256SUMS") | Where-Object { $_ -match "^[0-9a-f]{64}\s+yt-dlp\.exe$" } | Select-Object -First 1
			Test-Sum (Join-Path $work "yt-dlp.exe") $(if ($line) { ($line -split "\s+")[0] })
			New-Item -ItemType Directory -Force $target | Out-Null
			Move-Item (Join-Path $work "yt-dlp.exe") (Join-Path $target "yt-dlp.exe")
		} }
	)

	# Whether a tool is on this computer already, or in the tools folder. A copy there counts only when it is new enough
	# (an old node.exe in a folder of the user's own).
	function Test-ToolHere($tool) {
		$present = if ($tool.present) { & $tool.present } else { Test-Tool $tool.name }
		$program = Join-Path (Join-Path $ToolsDir $tool.bin) "$($tool.name).exe"
		return $present -or ((Test-Path $program) -and (-not $tool.usable -or (& $tool.usable $program)))
	}

	# The free room this needs, before anything is downloaded: each missing tool about three times its download (the
	# zip, its unpacked files and the copy kept), and 0.5 GB for the code and two builds of the editor.
	function Test-Space {
		$fetch = @($tools | Where-Object { -not ($NoExtras -and -not $_.needed) -and -not (Test-ToolHere $_) })
		$need = @{}
		$tooled = 0
		foreach ($tool in $fetch) { $tooled += 3 * $tool.size }
		foreach ($place in @(@{ path = $Dir; mb = $(if (Test-Path (Join-Path $Dir ".git")) { 0 } else { 500 }) }, @{ path = $ToolsDir; mb = $tooled })) {
			$drive = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($place.path))
			$need[$drive] = [int]$need[$drive] + [int]$place.mb
		}
		foreach ($drive in $need.Keys) {
			if ($need[$drive] -le 0) { continue }
			# BOPCUT_FREE_MB stands in for the free room, for a test of this check.
			$free = if ($env:BOPCUT_FREE_MB) { [long]$env:BOPCUT_FREE_MB * 1MB } else { (New-Object IO.DriveInfo $drive).AvailableFreeSpace }
			if ($free -lt $need[$drive] * 1MB) {
				throw ($words.space -f ("{0:0.0}" -f ($need[$drive] / 1024)), $drive.TrimEnd("\"), ("{0:0.0}" -f ($free / 1GB)))
			}
		}
	}

	# The newest version whose editor is ready to download, or nothing: the last one may have come minutes ago.
	function Get-ReadyVersion {
		try {
			[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
			$newest = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 -Uri "$Repo/releases/download/editor-builds/newest.txt").Content
			if ($newest -is [byte[]]) { $newest = [Text.Encoding]::ASCII.GetString($newest) }
			return $newest.Trim()
		} catch { }
	}

	# The launcher downloads the editor ready to run (script\start-local.mjs), so nothing is built on this computer.
	function Set-Ready {
		if (-not (git -C $Dir config bopcut.prebuilt)) { git -C $Dir config bopcut.prebuilt true }
		if (-not (git -C $Dir config bopcut.language)) { git -C $Dir config bopcut.language $(if ($indonesian) { "id" } else { "en" }) }
	}

	# Whether the copy that is here holds an editor that was built or downloaded whole.
	function Test-Editor {
		# A folder is named after its version once it is whole.
		foreach ($build in Get-ChildItem -LiteralPath (Join-Path $Dir ".git\bopencut-local\builds") -Directory -ErrorAction SilentlyContinue) {
			if ($build.Name -match "^[0-9a-f]{40,64}$" -and (Test-Path -LiteralPath (Join-Path $build.FullName "apps\web\server.js"))) { return $true }
		}
		return $false
	}

	# Goes to the newest version whose editor is ready to download, when the code that arrived has it.
	function Set-Newest {
		$ready = Get-ReadyVersion
		if ($ready -and @(git -C $Dir rev-list HEAD) -contains $ready) { git -C $Dir reset --quiet --hard $ready }
	}

	# A download of the code that was stopped, as when the window was closed: Git's folder is there, and nothing was
	# checked out whole. Only one of this address, never a repository of the user's own.
	function Test-Unfinished {
		return -not (Test-Path -LiteralPath (Join-Path $Dir ".git\index")) -and (git -C $Dir config --local remote.origin.url) -eq $Repo
	}

	# Goes on with it in place. What else is in the folder stays.
	function Resume-Clone {
		$git = Join-Path $Dir ".git"
		# What the stopped Git left: its locks would refuse every later command.
		Get-ChildItem -LiteralPath $git -Filter "*.lock" -File -Force | Remove-Item -Force
		Get-ChildItem -LiteralPath (Join-Path $git "refs"), (Join-Path $git "objects\pack") -Recurse -File -Force -ErrorAction SilentlyContinue |
			Where-Object { $_.Name -like "*.lock" -or $_.Name -like "tmp_*" } | Remove-Item -Force -ErrorAction SilentlyContinue
		git -C $Dir config remote.origin.fetch "+refs/heads/main:refs/remotes/origin/main"
		git -C $Dir config remote.origin.tagOpt "--no-tags"
		git -C $Dir -c http.lowSpeedLimit=1024 -c http.lowSpeedTime=60 fetch --quiet --depth 25 origin
		if ($LASTEXITCODE -ne 0) { throw ($words.cloneFailed -f $Repo) }
		git -C $Dir checkout --quiet --force -B main --track origin/main | Out-Null
		if ($LASTEXITCODE -ne 0) { throw ($words.cloneFailed -f $Repo) }
		Set-Ready
		Set-Newest
	}

	# A first start whose build failed leaves a copy without an editor. An older one would build again, for minutes and
	# gigabytes, or fail the same way: this moves it to the newest version that can be downloaded. False for a copy with
	# changes of its own, which stays as it is.
	function Repair-Copy {
		if ((git -C $Dir branch --show-current) -ne "main" -or (git -C $Dir status --porcelain)) { return $false }
		Write-Host ($words.repair -f $Dir)
		git -C $Dir -c http.lowSpeedLimit=1024 -c http.lowSpeedTime=60 fetch --quiet origin main
		if ($LASTEXITCODE -ne 0) { throw ($words.cloneFailed -f $Repo) }
		$ready = Get-ReadyVersion
		if (-not $ready -or @(git -C $Dir rev-list FETCH_HEAD) -notcontains $ready) { $ready = "FETCH_HEAD" }
		git -C $Dir merge --quiet --ff-only $ready | Out-Null
		if ($LASTEXITCODE -ne 0) { return $false }
		Set-Ready
		return $true
	}

	Write-Host ""
	Write-Host ($words.intro -f $Dir)
	Write-Host $words.promise
	Write-Host ""
	Test-Space
	Write-Host $words.tools
	# In a tools folder of the user's own (BOPCUT_TOOLS), only a tool folder this installer downloaded is replaced.
	$ownTools = [IO.Path]::GetFullPath($ToolsDir).TrimEnd("\") -eq [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "bopcut\tools")).TrimEnd("\")
	foreach ($tool in $tools) {
		if ($NoExtras -and -not $tool.needed) { continue }
		$bin = Join-Path $ToolsDir $tool.bin
		$program = Join-Path $bin "$($tool.name).exe"
		if (-not (Test-ToolHere $tool)) {
			$target = Join-Path $ToolsDir ($tool.bin -split "\\")[0]
			if (-not $ownTools -and (Test-Path -LiteralPath $target) -and -not (Test-Path -LiteralPath (Join-Path $target ".bopcut-download")) -and
				(Get-ChildItem -LiteralPath $target -Force | Select-Object -First 1)) {
				if ($tool.needed) { throw ($words.toolBusy -f $tool.label, $target).Trim() }
				Write-Host ($words.toolBusy -f $tool.label, $target)
				continue
			}
			Write-Host ($words.download -f $tool.label, $tool.size)
			# The tool is built in a work folder and moved into place whole, so a download that stops halfway leaves nothing behind.
			$work = Join-Path $ToolsDir ".work-$($tool.name)"
			try {
				foreach ($old in $work, $target) { if (Test-Path $old) { Remove-Item -Recurse -Force $old } }
				New-Item -ItemType Directory -Force $work | Out-Null
				& $tool.fetch $work (Join-Path $work "ready")
				Compress-Folder (Join-Path $work "ready")
				Move-Item (Join-Path $work "ready") $target
				# Marks the folder as downloaded here, so script\uninstall.ps1 removes it and not a tool that was already there.
				Set-Content -LiteralPath (Join-Path $target ".bopcut-download") "Downloaded by bopcut's installer." -ErrorAction SilentlyContinue
			} catch {
				$changed = $_.Exception.Message -eq "checksum mismatch"
				if ($tool.needed) { throw ($(if ($changed) { $words.toolChanged } else { $words.toolFailed }) -f $tool.label) }
				if ($changed) { Write-Host ("  " + ($words.toolChanged -f $tool.label)) }
				Write-Host ($words.optional -f $tool.label)
				continue
			} finally {
				if (Test-Path $work) { Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue }
			}
		} else {
			Write-Host ($words.found -f $tool.label)
		}
		if ((Test-Path $program) -and ($env:Path -split ";") -notcontains $bin) { $env:Path = "$bin;$env:Path" }
	}

	Write-Host $words.code
	if ((Test-Path (Join-Path $Dir ".git")) -and (Test-Unfinished)) {
		Write-Host ($words.resume -f $Dir)
		Resume-Clone
	} elseif (Test-Path (Join-Path $Dir ".git")) {
		if ((Test-Editor) -or -not (Repair-Copy)) { Write-Host ($words.kept -f $Dir) }
	} elseif ((Test-Path $Dir) -and (Get-ChildItem -Force $Dir | Select-Object -First 1)) {
		throw ($words.occupied -f $Dir)
	} else {
		Write-Host $words.codeSize
		# Only the last versions, without the whole history; updates add to it. A connection under 1 KB/s for a minute
		# gives up instead of holding the window. Git shows how far it is in a window of its own; output another program
		# reads stays quiet, since Windows PowerShell would take Git's progress there for an error.
		$progress = if ($Host.Name -eq "ConsoleHost" -and -not [Console]::IsErrorRedirected) { "--progress" } else { "--quiet" }
		git -c http.lowSpeedLimit=1024 -c http.lowSpeedTime=60 clone $progress --depth 25 --single-branch --branch main --no-tags $Repo $Dir
		if ($LASTEXITCODE -ne 0) { throw ($words.cloneFailed -f $Repo) }
		Set-Ready
		Set-Newest
	}

	Write-Host $words.settings
	$settings = Join-Path $Dir "apps\web\.env.local"
	if (Test-Path $settings) {
		Write-Host $words.settingsKept
	} else {
		Copy-Item (Join-Path $Dir "apps\web\.env.example") $settings
		Write-Host $words.settingsNew
	}

	Write-Host $words.shortcut
	$starter = Join-Path $Dir "script\bopcut.cmd"
	if ($NoShortcut) {
		Write-Host $words.skipped
	} else {
		if (-not $ShortcutDirs) {
			$ShortcutDirs = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))
		}
		$shell = New-Object -ComObject WScript.Shell
		$links = @(foreach ($folder in $ShortcutDirs) { , @((Join-Path $folder "bopcut.lnk"), "") })
		# The way back after a bad update: only in the last folder, the Start menu.
		$links += , @((Join-Path @($ShortcutDirs)[-1] "bopcut (previous version).lnk"), "--previous")
		foreach ($item in $links) {
			$link = $shell.CreateShortcut($item[0])
			$link.TargetPath = $starter
			$link.Arguments = $item[1]
			$link.WorkingDirectory = $Dir
			$link.Description = "bopcut"
			# Minimised: script\bopcut.cmd is done in a moment and leaves the icon near the clock.
			$link.WindowStyle = 7
			$icon = Join-Path $Dir "apps\web\public\favicon.ico"
			if (Test-Path $icon) { $link.IconLocation = $icon }
			$link.Save()
			Write-Host "  $($item[0])"
		}
		# Windows' list of apps (Settings > Apps), for this user: removing bopcut there runs its uninstaller.
		$full = [IO.Path]::GetFullPath($Dir).TrimEnd("\")
		$powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
		$entry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\bopcut"
		New-Item -Path $entry -Force | Out-Null
		foreach ($value in @{
			DisplayName = "bopcut"
			Publisher = "bopcut"
			DisplayIcon = "$full\apps\web\public\favicon.ico"
			InstallLocation = $full
			URLInfoAbout = $Repo
			UninstallString = "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -File `"$full\script\uninstall.ps1`" -Dir `"$full`" -ToolsDir `"$([IO.Path]::GetFullPath($ToolsDir).TrimEnd("\"))`" -Pause"
		}.GetEnumerator()) { New-ItemProperty -Path $entry -Name $value.Key -Value $value.Value -Force | Out-Null }
		# In KB: the tools, the code and two builds of the editor. Projects are not counted.
		foreach ($value in @{ EstimatedSize = 400 * 1024; NoModify = 1; NoRepair = 1 }.GetEnumerator()) {
			New-ItemProperty -Path $entry -Name $value.Key -Value $value.Value -PropertyType DWord -Force | Out-Null
		}
	}

	Write-Host ""
	Write-Host $words.done
	if ($NoStart) {
		Write-Host ($words.startWith -f $starter)
	} else {
		Write-Host $words.starting
		Write-Host $words.icon
		$env:BOPCUT_TOOLS = $ToolsDir
		Start-Process -FilePath $starter -WorkingDirectory $Dir -WindowStyle Minimized
	}
	Write-Host ""
} $Dir $ToolsDir $Repo $ShortcutDirs $NoExtras $NoShortcut $NoStart
