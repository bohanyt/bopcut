# Removes what script/install.ps1 set up on Windows: the bopcut folder, the tools it downloaded, its
# shortcuts, and the download cache and temporary files bopcut left behind.
#
#   irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/uninstall.ps1 | iex
#
# It lists what it will remove and asks before doing anything. Projects are kept by default: they are
# moved out of the bopcut folder (to Documents, or next to the bopcut folder when Documents is on
# another drive). Nothing outside what bopcut made is touched.
param(
	# Where bopcut was set up. Found from its shortcuts when bopcut is not in this folder.
	[string]$Dir = $(if ($env:BOPCUT_DIR) { $env:BOPCUT_DIR } else { Join-Path $env:USERPROFILE "bopcut" }),
	# Where the installer downloaded its tools. Only the tools' own folders in it are removed.
	[string]$ToolsDir = $(if ($env:BOPCUT_TOOLS) { $env:BOPCUT_TOOLS } else { Join-Path $env:LOCALAPPDATA "bopcut\tools" }),
	# Folders that may hold a bopcut shortcut. The default is the desktop and the Start menu.
	[string[]]$ShortcutDirs,
	# Bun's download cache, removed only when bopcut downloaded Bun and there is no other Bun.
	[string]$BunCache = $(Join-Path $env:USERPROFILE ".bun\install\cache"),
	# Folders where bopcut leaves temporary files.
	[string[]]$TempDirs = @($env:TEMP, $env:USERPROFILE),
	# Where kept projects go.
	[string]$KeepIn = $([Environment]::GetFolderPath("MyDocuments")),
	# Remove the projects too, without asking.
	[switch]$RemoveProjects,
	# Keep the projects without asking.
	[switch]$KeepProjects,
	# Remove without asking for a yes first.
	[switch]$Yes,
	# Wait for Enter before the window closes, as when Windows' list of apps opened it.
	[switch]$Pause
)

$remove = {
	param($Dir, $ToolsDir, $ShortcutDirs, $BunCache, $TempDirs, $KeepIn, $RemoveProjects, $KeepProjects, $Yes)
	$ErrorActionPreference = "Stop"
	$ProgressPreference = "SilentlyContinue"

	$indonesian = (Get-UICulture).TwoLetterISOLanguageName -eq "id"
	$words = if ($indonesian) {
		@{
			title = "Mencopot bopcut"
			notFound = "bopcut tidak ditemukan di {0}, dan tidak ada shortcut bopcut yang menunjuk ke folder lain."
			notBopcut = "{0} bukan folder bopcut (script\bopcut.cmd tidak ada di sana). Tidak ada yang dihapus."
			linkDir = "{0} adalah tautan ke folder lain. Jalankan lagi dengan BOPCUT_DIR diisi folder aslinya. Tidak ada yang dihapus."
			projectsInside = "Proyek disimpan di {0}, yang berisi bopcut sendiri. Pindahkan proyeknya dulu, lalu jalankan lagi. Tidak ada yang dihapus."
			willRemove = "Yang akan dihapus:"
			folder = "  - folder bopcut: {0}{1}"
			tools = "  - alat hasil unduhan di {0}: {1}{2}"
			shortcutItem = "  - shortcut: {0}"
			entryItem = "  - bopcut di daftar aplikasi Windows"
			cacheItem = "  - cache unduhan Bun: {0}"
			tempItem = "  - berkas sementara bopcut"
			stopItem = "Yang akan dihentikan: {0}"
			devCopy = "Perhatian: {0} punya perubahan yang belum ada di versi bopcut (salinan untuk pengembangan?). Perubahan itu ikut terhapus."
			projectsFound = "Proyekmu ada di {0}{1}."
			projectsCount = "{0} proyek"
			projectsAsk = "Simpan proyeknya? Ketik S untuk simpan (dipindah ke {0}), atau H untuk ikut dihapus [S]"
			projectsKept = "  Proyek dipindah ke {0}"
			projectsRemoved = "  Proyek ikut dihapus."
			moveFailed = "Proyek tidak bisa dipindah ke {0} ({1}). Tidak ada yang dihapus; proyek yang sudah tertulis dipindah tetap di tempat barunya."
			removeKey = "h"
			confirm = "Ketik Y lalu Enter untuk mencopot bopcut"
			cancelled = "Dibatalkan. Tidak ada yang dihapus."
			stopping = "Menghentikan bopcut yang masih berjalan..."
			removing = "Menghapus..."
			removed = "  Terhapus: {0}"
			left = "  Tidak bisa dihapus: {0}. Tutup program yang memakainya (atau mulai ulang komputer), lalu hapus foldernya."
			done = "bopcut sudah dicopot. Ruang yang kembali: sekitar {0} GB."
			browser = "Data bopcut di browser (alamat 127.0.0.1:3000) masih ada. Untuk menghapusnya: buka alamat itu, klik ikon di kiri alamat, lalu Site settings > Delete data."
			elsewhere = "Folder yang diatur di pengaturan bopcut tidak ikut dihapus: {0}"
			toolsLeft = "Alat di {0} tidak ikut dihapus, karena bopcut tidak tahu apakah ia yang mengunduhnya: {1}"
		}
	} else {
		@{
			title = "Removing bopcut"
			notFound = "bopcut was not found in {0}, and no bopcut shortcut points to another folder."
			notBopcut = "{0} is not a bopcut folder (it has no script\bopcut.cmd). Nothing was removed."
			linkDir = "{0} is a link to another folder. Run this again with BOPCUT_DIR set to the real folder. Nothing was removed."
			projectsInside = "Projects are kept in {0}, which holds bopcut itself. Move them out first, then run this again. Nothing was removed."
			willRemove = "This will be removed:"
			folder = "  - the bopcut folder: {0}{1}"
			tools = "  - the downloaded tools in {0}: {1}{2}"
			shortcutItem = "  - shortcut: {0}"
			entryItem = "  - bopcut in Windows' list of apps"
			cacheItem = "  - Bun's download cache: {0}"
			tempItem = "  - bopcut's temporary files"
			stopItem = "This will be stopped: {0}"
			devCopy = "Note: {0} has changes that are not in bopcut's own version (a copy for development?). They are removed too."
			projectsFound = "Your projects are in {0}{1}."
			projectsCount = "{0} projects"
			projectsAsk = "Keep them? Type K to keep them (moved to {0}), or R to remove them too [K]"
			projectsKept = "  Projects moved to {0}"
			projectsRemoved = "  Projects removed too."
			moveFailed = "The projects could not be moved to {0} ({1}). Nothing was removed; projects shown as moved stay where they went."
			removeKey = "r"
			confirm = "Type Y and press Enter to remove bopcut"
			cancelled = "Cancelled. Nothing was removed."
			stopping = "Stopping bopcut where it still runs..."
			removing = "Removing..."
			removed = "  Removed: {0}"
			left = "  Could not remove {0}. Close the program that uses it (or restart the computer), then delete the folder."
			done = "bopcut is removed. Space freed: about {0} GB."
			browser = "bopcut's data in your browser (at 127.0.0.1:3000) is still there. To delete it, open that address, click the icon left of it, then Site settings > Delete data."
			elsewhere = "Folders set in bopcut's settings were left alone: {0}"
			toolsLeft = "Tools in {0} were left alone, since bopcut cannot tell it downloaded them: {1}"
		}
	}

	function Get-FullPath($path) { [IO.Path]::GetFullPath($path).TrimEnd("\") }
	function Test-Inside($path, $root) {
		$p = Get-FullPath $path; $r = Get-FullPath $root
		$p -eq $r -or $p.StartsWith($r + "\", [StringComparison]::OrdinalIgnoreCase)
	}
	function Test-Bopcut($folder) { $folder -and (Test-Path -LiteralPath (Join-Path $folder "script\bopcut.cmd")) -and (Test-Path -LiteralPath (Join-Path $folder "apps\web")) }
	function Test-Link($path) { ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 }
	function Get-Free($folders) {
		$roots = @($folders | Where-Object { $_ } | ForEach-Object { [IO.Path]::GetPathRoot((Get-FullPath $_)) } | Select-Object -Unique)
		($roots | ForEach-Object { try { ([IO.DriveInfo]$_).AvailableFreeSpace } catch { 0 } } | Measure-Object -Sum).Sum
	}

	# The size of a folder without what is in $without, or $null when adding it up takes too long (a slow disk). Links are not followed.
	function Get-Size($folder, $without) {
		$clock = [Diagnostics.Stopwatch]::StartNew()
		$sum = [long]0
		$folders = New-Object System.Collections.Stack
		$folders.Push([IO.DirectoryInfo]$folder)
		while ($folders.Count) {
			if ($clock.Elapsed.TotalSeconds -gt 8) { return $null }
			try { $items = $folders.Pop().GetFileSystemInfos() } catch { continue }
			foreach ($item in $items) {
				if ($item -is [IO.FileInfo]) { $sum += $item.Length }
				elseif (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $without -notcontains $item.FullName) { $folders.Push($item) }
			}
		}
		return $sum
	}
	function Format-Size($bytes) { if ($bytes -ge 1GB) { "{0:n1} GB" -f ($bytes / 1GB) } else { "{0:n0} MB" -f ($bytes / 1MB) } }
	function Show-Size($bytes) { if ($null -eq $bytes) { "" } else { " ($(Format-Size $bytes))" } }

	# Removes a folder whole. rd removes links (junctions) without going into them, and the \\?\ form
	# reaches the long paths under node_modules. Its messages stay in cmd, so a locked file is reported
	# below instead of stopping this script.
	function Remove-Tree($path) {
		if (-not (Test-Path -LiteralPath $path)) { return $true }
		$full = Get-FullPath $path
		& cmd.exe /d /c "rd /s /q `"\\?\$full`" >nul 2>nul"
		if (Test-Path -LiteralPath $full) {
			Start-Sleep -Seconds 2
			& cmd.exe /d /c "rd /s /q `"\\?\$full`" >nul 2>nul"
		}
		return -not (Test-Path -LiteralPath $full)
	}

	if (-not $ShortcutDirs) {
		$ShortcutDirs = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))
	}
	$shell = New-Object -ComObject WScript.Shell
	# The shortcuts the installer made: they start script\bopcut.cmd.
	$shortcuts = @(foreach ($file in $ShortcutDirs | ForEach-Object { Join-Path $_ "bopcut.lnk"; Join-Path $_ "bopcut (previous version).lnk" }) {
		if (-not (Test-Path -LiteralPath $file)) { continue }
		$target = $shell.CreateShortcut($file).TargetPath
		if ($target -and $target.EndsWith("\script\bopcut.cmd", [StringComparison]::OrdinalIgnoreCase)) {
			[pscustomobject]@{ File = $file; Dir = Split-Path (Split-Path $target -Parent) -Parent }
		}
	})
	# Its line in Windows' list of apps.
	$entry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\bopcut"
	$entryDir = try { (Get-ItemProperty -LiteralPath $entry -ErrorAction Stop).InstallLocation } catch { $null }
	if (-not (Test-Path -LiteralPath $Dir)) {
		$linked = @($shortcuts | ForEach-Object { $_.Dir }) + @($entryDir) | Where-Object { Test-Bopcut $_ } | Select-Object -First 1
		if ($linked) { $Dir = $linked }
	}

	Write-Host ""
	Write-Host $words.title
	Write-Host ""
	$hasDir = Test-Path -LiteralPath $Dir
	if ($hasDir) {
		$Dir = Get-FullPath $Dir
		# Never the profile folder itself or a drive: only a folder that is bopcut, and not a link to one.
		if (-not (Test-Bopcut $Dir) -or $Dir -eq (Get-FullPath $env:USERPROFILE) -or $Dir.Length -le 3) {
			throw ($words.notBopcut -f $Dir)
		}
		if (Test-Link $Dir) { throw ($words.linkDir -f $Dir) }
	}
	# Its own shortcuts, and those left pointing at a bopcut folder that is gone.
	$shortcuts = @($shortcuts | Where-Object { -not (Test-Path -LiteralPath $_.Dir) -or ($hasDir -and (Test-Inside $_.Dir $Dir)) })
	$hasEntry = $entryDir -and (-not (Test-Path -LiteralPath $entryDir) -or ($hasDir -and (Test-Inside $entryDir $Dir)))

	# The tools: only the folders the installer puts there, each holding its program. In a tools folder
	# of the user's own (BOPCUT_TOOLS), only those the installer marked as downloaded: the installer also
	# uses a Git or ffmpeg that was already there.
	$toolNames = @{ git = "Git"; bun = "Bun"; node = "Node.js"; ffmpeg = "ffmpeg"; "yt-dlp" = "yt-dlp" }
	$toolPrograms = @{ git = "cmd\git.exe"; bun = "bun.exe"; node = "node.exe"; ffmpeg = "bin\ffmpeg.exe"; "yt-dlp" = "yt-dlp.exe" }
	$tools = @()
	$toolsLeft = @()
	if ($ToolsDir -and (Test-Path -LiteralPath $ToolsDir)) {
		$ToolsDir = Get-FullPath $ToolsDir
		$ownTools = $ToolsDir -eq (Get-FullPath (Join-Path $env:LOCALAPPDATA "bopcut\tools"))
		foreach ($folder in @(Get-ChildItem -LiteralPath $ToolsDir -Directory -Force -ErrorAction SilentlyContinue)) {
			if ($folder.Name -in @(".work-git", ".work-bun", ".work-node", ".work-ffmpeg", ".work-yt-dlp")) { $tools += $folder.FullName; continue }
			if (-not $toolNames.ContainsKey($folder.Name) -or -not (Test-Path -LiteralPath (Join-Path $folder.FullName $toolPrograms[$folder.Name]))) { continue }
			if ($ownTools -or (Test-Path -LiteralPath (Join-Path $folder.FullName ".bopcut-download"))) { $tools += $folder.FullName }
			else { $toolsLeft += $toolNames[$folder.Name] }
		}
	}
	$toolLabels = @($tools | ForEach-Object { $toolNames[(Split-Path $_ -Leaf)] } | Where-Object { $_ })

	# Bun's cache came with bopcut when bopcut downloaded Bun and no other Bun is set up.
	$otherBun = (Test-Path -LiteralPath (Join-Path $env:USERPROFILE ".bun\bin\bun.exe")) -or
		[bool](Get-Command bun -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -and -not ($ToolsDir -and (Test-Inside $_.Source $ToolsDir)) })
	$hasCache = ($tools | Where-Object { (Split-Path $_ -Leaf) -eq "bun" }) -and -not $otherBun -and (Test-Path -LiteralPath $BunCache)
	# bopcut's scratch in the temp folder; in the home folder only its tool scratch, the other names
	# being too plain to tell from the user's own files there.
	$temps = @(foreach ($folder in $TempDirs) {
		if ($folder -and (Test-Path -LiteralPath $folder)) {
			$inHome = (Get-FullPath $folder) -eq (Get-FullPath $env:USERPROFILE)
			Get-ChildItem -LiteralPath $folder -Force -ErrorAction SilentlyContinue |
				Where-Object { $_.Name -like ".bopencut-tool-jobs*" -or (-not $inHome -and ($_.Name -like "bopcut-verify-*" -or $_.Name -like "bopcut-words-*" -or $_.Name -like "bopcut-timeline-*" -or $_.Name -like "oc-gif-*" -or $_.Name -in "bopcut-convert", "bopcut-blender")) }
		}
	})
	if (-not $hasDir -and $tools.Count -eq 0 -and $shortcuts.Count -eq 0 -and -not $hasEntry) {
		Write-Host ($words.notFound -f $Dir)
		Write-Host ""
		return
	}

	# Where projects are kept: the workspace, and the data folders set for bopcut, in the environment or in
	# any of the settings files bopcut reads (relative to apps\web, as bopcut reads them). Those inside the
	# bopcut folder are kept like the workspace; those elsewhere are left where they are.
	$keepFolders = @()
	$elsewhere = @()
	if ($hasDir) {
		$web = Join-Path $Dir "apps\web"
		$candidates = @(Join-Path $Dir "workspace")
		# Also as set in Windows' settings, which a window opened before cannot see but bopcut's shortcut does.
		$values = @(foreach ($key in "BOPENCUT_DATA", "AGENT_WORKSPACE", "AGENT_FILES_ROOT") {
			foreach ($scope in "Process", "User", "Machine") { [Environment]::GetEnvironmentVariable($key, $scope) }
		})
		foreach ($name in ".env", ".env.local", ".env.production", ".env.production.local") {
			$settings = Join-Path $web $name
			if (-not (Test-Path -LiteralPath $settings)) { continue }
			foreach ($line in Get-Content -LiteralPath $settings -Encoding UTF8) {
				if ($line -match '^\s*(?:export\s+)?(?:BOPENCUT_DATA|AGENT_WORKSPACE|AGENT_FILES_ROOT)(?:\s*=|:\s)\s*(.*)$') {
					# As dotenv reads it: a quoted value whole, an unquoted one up to a #. Then $NAME and ${NAME}
					# are filled in from the environment, as Next does.
					$value = $Matches[1].Trim()
					$value = $(if ($value -match '^([''"`])(.*?)\1') { $Matches[2] } else { ($value -replace '#.*$', '').Trim() })
					$value = [regex]::Replace($value, '(?<!\\)\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?', { param($m) [Environment]::GetEnvironmentVariable($m.Groups[1].Value) })
					$values += $value.Replace('\$', '$')
				}
			}
		}
		foreach ($value in $values | Where-Object { $_ }) {
			$full = try { Get-FullPath $(if ([IO.Path]::IsPathRooted($value)) { $value } else { Join-Path $web $value }) } catch { $null }
			if (-not $full) { continue }
			if (Test-Inside $full $Dir) { $candidates += $full } else { $elsewhere += $full }
		}
		# A data folder bopcut made holds a projects folder. Looked for near the top of the bopcut folder and
		# of apps\web, so one set in a way this script cannot read is kept too.
		$skip = @("node_modules", ".git", ".next", ".turbo", "src")
		foreach ($base in $Dir, $web) {
			foreach ($top in @(Get-ChildItem -LiteralPath $base -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $skip -notcontains $_.Name })) {
				foreach ($folder in @($top) + @(Get-ChildItem -LiteralPath $top.FullName -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $skip -notcontains $_.Name })) {
					if (Test-Path -LiteralPath (Join-Path $folder.FullName "projects") -PathType Container) { $candidates += $folder.FullName }
				}
			}
		}
		# bopcut's own code and history: a data folder holding any of these cannot be moved out.
		$code = @($Dir, (Join-Path $Dir "apps"), $web, (Join-Path $Dir "script"), (Join-Path $Dir ".git"))
		foreach ($folder in @($candidates | ForEach-Object { Get-FullPath $_ } | Select-Object -Unique | Sort-Object Length)) {
			if (-not (Test-Path -LiteralPath $folder) -or -not (Get-ChildItem -LiteralPath $folder -Force | Select-Object -First 1)) { continue }
			if ($keepFolders | Where-Object { Test-Inside $folder $_ }) { continue }
			if ($code | Where-Object { Test-Inside $_ $folder }) { throw ($words.projectsInside -f $folder) }
			$keepFolders += $folder
		}
	}
	$elsewhere = @($elsewhere | Select-Object -Unique)
	# Documents that OneDrive copies to the cloud would fill it up with videos: the user's own folder then.
	if ($KeepIn -eq [Environment]::GetFolderPath("MyDocuments") -and (@($env:OneDrive, $env:OneDriveConsumer, $env:OneDriveCommercial) | Where-Object { $_ -and (Test-Inside $KeepIn $_) })) {
		$KeepIn = $env:USERPROFILE
	}
	# Kept projects are moved, never copied: on the bopcut folder's drive, and out of the bopcut folder.
	if (-not $KeepIn -or [IO.Path]::GetPathRoot((Get-FullPath $KeepIn)) -ne [IO.Path]::GetPathRoot($Dir) -or ($hasDir -and (Test-Inside $KeepIn $Dir))) {
		$KeepIn = Split-Path $Dir -Parent
	}

	# What runs from bopcut: programs from its tools, its window, its icon near the clock, server and tools working
	# in its folder, and its hidden browser, whose profile is in its folder. Other programs that only have a file of it
	# open (an editor, the user's own browser) are left alone.
	$roots = @(@($(if ($hasDir) { $Dir })) + $tools | Where-Object { $_ })
	$names = @("cmd.exe", "node.exe", "bun.exe", "git.exe", "ffmpeg.exe", "ffprobe.exe", "yt-dlp.exe")
	$browsers = @("chrome.exe", "msedge.exe")
	$mine = @($PID, (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId)
	function Get-Running {
		@(Get-CimInstance Win32_Process | Where-Object {
			$process = $_
			$name = $process.Name.ToLowerInvariant()
			$mine -notcontains $process.ProcessId -and ($roots | Where-Object {
				# The folder itself, not another whose name starts the same (bopcut-old).
				$folder = [regex]::Escape($_) + '(?=[\\"\s]|$)'
				($process.ExecutablePath -and (Test-Inside $process.ExecutablePath $_)) -or
				($process.CommandLine -and (
					($names -contains $name -and [regex]::IsMatch($process.CommandLine, $folder, "IgnoreCase")) -or
					($name -eq "powershell.exe" -and [regex]::IsMatch($process.CommandLine, [regex]::Escape((Join-Path $_ "script\tray.ps1")), "IgnoreCase")) -or
					($browsers -contains $name -and [regex]::IsMatch($process.CommandLine, '--user-data-dir="?' + $folder, "IgnoreCase"))))
			})
		})
	}
	$running = @(Get-Running)

	Write-Host $words.willRemove
	if ($hasDir) { Write-Host ($words.folder -f $Dir, (Show-Size (Get-Size $Dir $keepFolders))) }
	if ($tools.Count) {
		$sizes = @($tools | ForEach-Object { Get-Size $_ })
		Write-Host ($words.tools -f $ToolsDir, $(if ($toolLabels.Count) { $toolLabels -join ", " } else { "-" }), (Show-Size $(if ($sizes -notcontains $null) { ($sizes | Measure-Object -Sum).Sum })))
	}
	foreach ($shortcut in $shortcuts) { Write-Host ($words.shortcutItem -f $shortcut.File) }
	if ($hasEntry) { Write-Host $words.entryItem }
	if ($hasCache) { Write-Host ($words.cacheItem -f $BunCache) }
	if ($temps.Count) { Write-Host $words.tempItem }
	if ($running.Count) { Write-Host ($words.stopItem -f (($running | ForEach-Object { "$($_.Name) ($($_.ProcessId))" }) -join ", ")) }
	# A copy someone develops in: changes of their own would go too.
	if ($hasDir -and (Test-Path -LiteralPath (Join-Path $Dir ".git"))) {
		$git = @((Join-Path $ToolsDir "git\cmd\git.exe"), (Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)) |
			Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
		if ($git) {
			# New or changed files, and commits that are on no remote. Projects and builds are ignored by git.
			$changes = try {
				& { $ErrorActionPreference = "Continue"; & $git -C $Dir status --porcelain 2>$null; & $git -C $Dir log --branches --not --remotes -1 --format=%h 2>$null }
			} catch { $null }
			if ($changes) { Write-Host ($words.devCopy -f $Dir) }
		}
	}
	Write-Host ""

	# Projects: kept unless asked otherwise.
	$keep = $true
	$moves = @()
	if ($keepFolders.Count) {
		foreach ($folder in $keepFolders) {
			$destination = Join-Path $KeepIn ("bopcut-" + (Split-Path $folder -Leaf))
			# A name that is free, also among the folders kept here before it.
			$base = $destination
			for ($n = 2; (Test-Path -LiteralPath $destination) -or ($moves | Where-Object { $_.To -eq $destination }); $n++) { $destination = "$base-$n" }
			$moves += [pscustomobject]@{ From = $folder; To = $destination }
			$count = @(Get-ChildItem -LiteralPath (Join-Path $folder "projects") -Directory -Force -ErrorAction SilentlyContinue).Count
			$size = Get-Size $folder
			$about = @($(if ($count) { $words.projectsCount -f $count }), $(if ($null -ne $size) { Format-Size $size })) | Where-Object { $_ }
			Write-Host ($words.projectsFound -f $folder, $(if ($about) { ": " + ($about -join ", ") }))
		}
		if ($RemoveProjects) { $keep = $false }
		elseif (-not $KeepProjects -and -not $Yes) {
			$answer = Read-Host ($words.projectsAsk -f (($moves | ForEach-Object { $_.To }) -join ", "))
			$keep = -not ($answer -match ("^\s*" + $words.removeKey))
		}
	}
	if (-not $Yes) {
		$answer = Read-Host $words.confirm
		if ($answer -notmatch "^\s*[yY]") {
			Write-Host $words.cancelled
			Write-Host ""
			return
		}
	}

	$watched = @($(if ($hasDir) { $Dir }), $ToolsDir, $BunCache)
	$before = Get-Free $watched

	# Looked up again, since the answers above may have taken a while: what was shown and still runs.
	$shown = $running
	$running = @(Get-Running | Where-Object { $now = $_; $shown | Where-Object { $_.ProcessId -eq $now.ProcessId -and $_.CreationDate -eq $now.CreationDate } })
	if ($running.Count) {
		Write-Host $words.stopping
		# The launcher first: it would bring back an icon that was closed before it. The icon then goes by itself.
		$launchers = @($running | Where-Object { $_.CommandLine -like "*start-local.mjs*" })
		$icons = @($running | Where-Object { $_.Name -eq "powershell.exe" })
		foreach ($process in $launchers + @($running | Where-Object { $launchers -notcontains $_ -and $icons -notcontains $_ })) {
			Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
		}
		Start-Sleep -Seconds 2
		foreach ($process in Get-Running | Where-Object { @($icons | ForEach-Object { $_.ProcessId }) -contains $_.ProcessId }) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
	}
	# Out of the folders before they go, for this script and for the programs it starts.
	Set-Location $env:USERPROFILE
	[Environment]::CurrentDirectory = $env:USERPROFILE

	Write-Host $words.removing
	if ($moves.Count) {
		if ($keep) {
			foreach ($move in $moves) {
				try {
					Move-Item -LiteralPath $move.From -Destination $move.To
				} catch {
					throw ($words.moveFailed -f $move.To, $_.Exception.Message)
				}
				Write-Host ($words.projectsKept -f $move.To)
			}
		} else {
			Write-Host $words.projectsRemoved
		}
	}
	$folders = @($(if ($hasDir) { $Dir })) + $tools + @($(if ($hasCache) { $BunCache }))
	foreach ($folder in $folders | Where-Object { $_ }) {
		if (Remove-Tree $folder) { Write-Host ($words.removed -f $folder) } else { Write-Host ($words.left -f $folder) }
	}
	# The tools folder, its bopcut parent and Bun's folder, when nothing else is left in them.
	$emptied = @()
	if ($tools.Count) { $emptied += $ToolsDir; $emptied += Split-Path $ToolsDir -Parent }
	if ($hasCache) { $emptied += Split-Path (Split-Path $BunCache -Parent) -Parent }
	foreach ($folder in $emptied | Where-Object { $_ }) {
		$leaf = Split-Path $folder -Leaf
		if (($folder -eq $ToolsDir -or $leaf -in @("bopcut", ".bun")) -and $folder.Length -gt 3 -and (Test-Path -LiteralPath $folder)) {
			$rest = @(Get-ChildItem -LiteralPath $folder -Recurse -Force -File -ErrorAction SilentlyContinue)
			if ($rest.Count -eq 0) { Remove-Tree $folder | Out-Null }
		}
	}
	foreach ($shortcut in $shortcuts) {
		Remove-Item -LiteralPath $shortcut.File -Force -ErrorAction SilentlyContinue
		Write-Host ($words.removed -f $shortcut.File)
	}
	if ($hasEntry) { Remove-Item -LiteralPath $entry -Recurse -Force -ErrorAction SilentlyContinue }
	foreach ($item in $temps) {
		if ($item.PSIsContainer) { Remove-Tree $item.FullName | Out-Null } else { Remove-Item -LiteralPath $item.FullName -Force -ErrorAction SilentlyContinue }
	}

	$after = Get-Free $watched
	Write-Host ""
	Write-Host ($words.done -f ([Math]::Round([Math]::Max([long]0, $after - $before) / 1GB, 1)))
	if ($elsewhere.Count) { Write-Host ($words.elsewhere -f ($elsewhere -join ", ")) }
	if ($toolsLeft.Count) { Write-Host ($words.toolsLeft -f $ToolsDir, ($toolsLeft -join ", ")) }
	Write-Host $words.browser
	Write-Host ""
}
try {
	& $remove $Dir $ToolsDir $ShortcutDirs $BunCache $TempDirs $KeepIn $RemoveProjects $KeepProjects $Yes
} catch {
	if (-not $Pause) { throw }
	Write-Host $_
}
if ($Pause) { Read-Host $(if ((Get-UICulture).TwoLetterISOLanguageName -eq "id") { "Tekan Enter untuk menutup" } else { "Press Enter to close" }) | Out-Null }
