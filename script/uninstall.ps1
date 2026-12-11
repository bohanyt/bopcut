# Removes what script/install.ps1 set up on Windows: the bopcut folder, the tools it downloaded, its
# shortcuts, and the download cache and temporary files bopcut left behind.
#
#   irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/uninstall.ps1 | iex
#
# It stops bopcut first and asks before removing anything. Projects are kept by default: they are moved
# out of the bopcut folder to the Documents folder. Nothing outside what bopcut made is touched.
param(
	# Where bopcut was set up. Found from its shortcuts when bopcut is not in this folder.
	[string]$Dir = $(if ($env:BOPCUT_DIR) { $env:BOPCUT_DIR } else { Join-Path $env:USERPROFILE "bopcut" }),
	# Where the installer downloaded its tools.
	[string]$ToolsDir = $(if ($env:BOPCUT_TOOLS) { $env:BOPCUT_TOOLS } else { Join-Path $env:LOCALAPPDATA "bopcut\tools" }),
	# Folders that may hold a bopcut shortcut. The default is the desktop and the Start menu.
	[string[]]$ShortcutDirs,
	# Bun's download cache, removed only when bopcut downloaded Bun itself.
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
	[switch]$Yes
)

& {
	param($Dir, $ToolsDir, $ShortcutDirs, $BunCache, $TempDirs, $KeepIn, $RemoveProjects, $KeepProjects, $Yes)
	$ErrorActionPreference = "Stop"
	$ProgressPreference = "SilentlyContinue"

	$indonesian = (Get-UICulture).TwoLetterISOLanguageName -eq "id"
	$words = if ($indonesian) {
		@{
			title = "Mencopot bopcut"
			notFound = "bopcut tidak ditemukan di {0}, dan tidak ada shortcut bopcut yang menunjuk ke folder lain."
			notBopcut = "{0} bukan folder bopcut (script\bopcut.cmd tidak ada di sana). Tidak ada yang dihapus."
			willRemove = "Yang akan dihapus:"
			folder = "  - folder bopcut: {0}"
			tools = "  - alat hasil unduhan (Git, Bun, ffmpeg, yt-dlp): {0}"
			shortcutItem = "  - shortcut: {0}"
			cacheItem = "  - cache unduhan Bun: {0}"
			tempItem = "  - berkas sementara bopcut"
			projectsFound = "Proyekmu ada di {0}."
			projectsAsk = "Simpan proyeknya? Ketik S untuk simpan (dipindah ke {0}), atau H untuk ikut dihapus [S]"
			projectsKept = "  Proyek dipindah ke {0}"
			projectsRemoved = "  Proyek ikut dihapus."
			moveFailed = "Proyek tidak bisa dipindah ke {0} ({1}). Tidak ada yang dihapus."
			confirm = "Ketik Y lalu Enter untuk mencopot bopcut"
			cancelled = "Dibatalkan. Tidak ada yang dihapus."
			stopping = "Menghentikan bopcut yang masih berjalan..."
			removing = "Menghapus..."
			removed = "  Terhapus: {0}"
			left = "  Tidak bisa dihapus: {0}. Tutup program yang memakainya (atau mulai ulang komputer), lalu hapus foldernya."
			done = "bopcut sudah dicopot. Ruang yang kembali: sekitar {0} GB."
			browser = "Data bopcut di browser (alamat 127.0.0.1:3000) masih ada. Untuk menghapusnya: buka alamat itu, klik ikon di kiri alamat, lalu Site settings > Delete data."
			elsewhere = "Folder yang diatur di pengaturan bopcut tidak ikut dihapus: {0}"
		}
	} else {
		@{
			title = "Removing bopcut"
			notFound = "bopcut was not found in {0}, and no bopcut shortcut points to another folder."
			notBopcut = "{0} is not a bopcut folder (it has no script\bopcut.cmd). Nothing was removed."
			willRemove = "This will be removed:"
			folder = "  - the bopcut folder: {0}"
			tools = "  - the downloaded tools (Git, Bun, ffmpeg, yt-dlp): {0}"
			shortcutItem = "  - shortcut: {0}"
			cacheItem = "  - Bun's download cache: {0}"
			tempItem = "  - bopcut's temporary files"
			projectsFound = "Your projects are in {0}."
			projectsAsk = "Keep them? Type K to keep them (moved to {0}), or R to remove them too [K]"
			projectsKept = "  Projects moved to {0}"
			projectsRemoved = "  Projects removed too."
			moveFailed = "The projects could not be moved to {0} ({1}). Nothing was removed."
			confirm = "Type Y and press Enter to remove bopcut"
			cancelled = "Cancelled. Nothing was removed."
			stopping = "Stopping bopcut where it still runs..."
			removing = "Removing..."
			removed = "  Removed: {0}"
			left = "  Could not remove {0}. Close the program that uses it (or restart the computer), then delete the folder."
			done = "bopcut is removed. Space freed: about {0} GB."
			browser = "bopcut's data in your browser (at 127.0.0.1:3000) is still there. To delete it, open that address, click the icon left of it, then Site settings > Delete data."
			elsewhere = "Folders set in bopcut's settings were left alone: {0}"
		}
	}

	function Get-FullPath($path) { [IO.Path]::GetFullPath($path).TrimEnd("\") }
	function Test-Inside($path, $root) {
		$p = Get-FullPath $path; $r = Get-FullPath $root
		$p -eq $r -or $p.StartsWith($r + "\", [StringComparison]::OrdinalIgnoreCase)
	}
	function Test-Bopcut($folder) { $folder -and (Test-Path -LiteralPath (Join-Path $folder "script\bopcut.cmd")) -and (Test-Path -LiteralPath (Join-Path $folder "apps\web")) }

	# Removes a folder whole. rd removes links (junctions) without going into them, and the \\?\ form
	# reaches the long paths under node_modules.
	function Remove-Tree($path) {
		if (-not (Test-Path -LiteralPath $path)) { return $true }
		$full = Get-FullPath $path
		& cmd.exe /d /c "rd /s /q `"\\?\$full`"" 2>$null | Out-Null
		if (Test-Path -LiteralPath $full) {
			Start-Sleep -Seconds 2
			& cmd.exe /d /c "rd /s /q `"\\?\$full`"" 2>$null | Out-Null
		}
		return -not (Test-Path -LiteralPath $full)
	}

	if (-not $ShortcutDirs) {
		$ShortcutDirs = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))
	}
	$shell = New-Object -ComObject WScript.Shell
	# The shortcuts the installer made: a bopcut.lnk that starts script\bopcut.cmd.
	$shortcuts = @(foreach ($folder in $ShortcutDirs) {
		$file = Join-Path $folder "bopcut.lnk"
		if (-not (Test-Path -LiteralPath $file)) { continue }
		$target = $shell.CreateShortcut($file).TargetPath
		if ($target -and $target.EndsWith("\script\bopcut.cmd", [StringComparison]::OrdinalIgnoreCase)) {
			[pscustomobject]@{ File = $file; Dir = Split-Path (Split-Path $target -Parent) -Parent }
		}
	})
	if (-not (Test-Path -LiteralPath $Dir)) {
		$linked = $shortcuts | Where-Object { Test-Bopcut $_.Dir } | Select-Object -First 1
		if ($linked) { $Dir = $linked.Dir }
	}

	Write-Host ""
	Write-Host $words.title
	Write-Host ""
	$hasDir = Test-Path -LiteralPath $Dir
	if ($hasDir) {
		$Dir = Get-FullPath $Dir
		# Never the profile folder itself or a drive: only a folder that is bopcut.
		if (-not (Test-Bopcut $Dir) -or $Dir -eq (Get-FullPath $env:USERPROFILE) -or $Dir.Length -le 3) {
			throw ($words.notBopcut -f $Dir)
		}
	}
	# Its own shortcuts, and those left pointing at a bopcut folder that is gone.
	$shortcuts = @($shortcuts | Where-Object { -not (Test-Path -LiteralPath $_.Dir) -or ($hasDir -and (Test-Inside $_.Dir $Dir)) })
	$hasTools = Test-Path -LiteralPath $ToolsDir
	# Bun's cache came with bopcut when bopcut downloaded Bun and there is no Bun set up of its own.
	$ownBun = Test-Path -LiteralPath (Join-Path $env:USERPROFILE ".bun\bin\bun.exe")
	$hasCache = (Test-Path -LiteralPath (Join-Path $ToolsDir "bun\bun.exe")) -and -not $ownBun -and (Test-Path -LiteralPath $BunCache)
	$temps = @(foreach ($folder in $TempDirs) {
		if ($folder -and (Test-Path -LiteralPath $folder)) {
			Get-ChildItem -LiteralPath $folder -Force -ErrorAction SilentlyContinue |
				Where-Object { $_.Name -like ".bopencut-tool-jobs*" -or $_.Name -like "bopcut-verify-*" -or $_.Name -like "bopcut-words-*" -or $_.Name -like "bopcut-timeline-*" -or $_.Name -like "oc-gif-*" }
		}
	})
	if (-not $hasDir -and -not $hasTools -and $shortcuts.Count -eq 0) {
		Write-Host ($words.notFound -f $Dir)
		Write-Host ""
		return
	}

	Write-Host $words.willRemove
	if ($hasDir) { Write-Host ($words.folder -f $Dir) }
	if ($hasTools) { Write-Host ($words.tools -f $ToolsDir) }
	foreach ($shortcut in $shortcuts) { Write-Host ($words.shortcutItem -f $shortcut.File) }
	if ($hasCache) { Write-Host ($words.cacheItem -f $BunCache) }
	if ($temps.Count) { Write-Host $words.tempItem }
	Write-Host ""

	# Projects: kept unless asked otherwise.
	$workspace = Join-Path $Dir "workspace"
	$hasProjects = $hasDir -and (Test-Path -LiteralPath $workspace) -and (Get-ChildItem -LiteralPath $workspace -Force | Select-Object -First 1)
	$keep = $true
	if ($hasProjects) {
		Write-Host ($words.projectsFound -f $workspace)
		$destination = Join-Path $KeepIn "bopcut-workspace"
		if (Test-Path -LiteralPath $destination) { $destination = Join-Path $KeepIn ("bopcut-workspace-" + (Get-Date -Format "yyyyMMdd-HHmmss")) }
		if ($RemoveProjects) { $keep = $false }
		elseif (-not $KeepProjects -and -not $Yes) {
			$answer = Read-Host ($words.projectsAsk -f $destination)
			$keep = -not ($answer -match "^\s*[hHrR]")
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

	$before = (Get-PSDrive -Name ($env:SystemDrive.TrimEnd(":"))).Free

	# Stop bopcut: programs run from its tools, and its window, server, tools and hidden browser working
	# in its folder. Other programs that only have a file of it open (an editor) are left alone.
	$roots = @(@($Dir, $ToolsDir) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | ForEach-Object { Get-FullPath $_ })
	$names = @("cmd.exe", "node.exe", "bun.exe", "git.exe", "ffmpeg.exe", "ffprobe.exe", "yt-dlp.exe", "chrome.exe", "msedge.exe")
	$mine = @($PID, (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId)
	$running = @(Get-CimInstance Win32_Process | Where-Object {
		$process = $_
		$mine -notcontains $process.ProcessId -and ($roots | Where-Object {
			($process.ExecutablePath -and (Test-Inside $process.ExecutablePath $_)) -or
			($names -contains $process.Name.ToLowerInvariant() -and $process.CommandLine -and
				# The folder itself, not another whose name starts the same (bopcut-old).
				[regex]::IsMatch($process.CommandLine, [regex]::Escape($_) + '(?=[\\"\s]|$)', "IgnoreCase"))
		})
	})
	if ($running.Count) {
		Write-Host $words.stopping
		foreach ($process in $running) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
		Start-Sleep -Seconds 2
	}
	# Out of the folders before they go.
	Set-Location $env:USERPROFILE

	Write-Host $words.removing
	$settings = Join-Path $Dir "apps\web\.env.local"
	$elsewhere = @()
	if ($hasDir -and (Test-Path -LiteralPath $settings)) {
		# Folders set to places outside bopcut stay where they are.
		foreach ($line in Get-Content -LiteralPath $settings) {
			if ($line -match '^\s*(BOPENCUT_DATA|AGENT_WORKSPACE|AGENT_FILES_ROOT)\s*=\s*"?([^"#]+?)"?\s*$') {
				$value = $Matches[2]
				$full = if ([IO.Path]::IsPathRooted($value)) { $value } else { Join-Path (Join-Path $Dir "apps\web") $value }
				if (-not (Test-Inside $full $Dir)) { $elsewhere += $full }
			}
		}
	}
	if ($hasProjects) {
		if ($keep) {
			try {
				Move-Item -LiteralPath $workspace -Destination $destination
			} catch {
				throw ($words.moveFailed -f $destination, $_.Exception.Message)
			}
			Write-Host ($words.projectsKept -f $destination)
		} else {
			Write-Host $words.projectsRemoved
		}
	}
	$left = @()
	foreach ($folder in @($(if ($hasDir) { $Dir }), $(if ($hasTools) { $ToolsDir }), $(if ($hasCache) { $BunCache })) | Where-Object { $_ }) {
		if (Remove-Tree $folder) { Write-Host ($words.removed -f $folder) } else { $left += $folder; Write-Host ($words.left -f $folder) }
	}
	# The tools' parent folder and Bun's, when nothing else is left in them.
	foreach ($folder in @((Split-Path $ToolsDir -Parent), (Split-Path (Split-Path $BunCache -Parent) -Parent))) {
		if ($folder -and (Split-Path $folder -Leaf) -in @("bopcut", ".bun") -and (Test-Path -LiteralPath $folder)) {
			$rest = @(Get-ChildItem -LiteralPath $folder -Recurse -Force -File -ErrorAction SilentlyContinue)
			if ($rest.Count -eq 0) { Remove-Tree $folder | Out-Null }
		}
	}
	foreach ($shortcut in $shortcuts) {
		Remove-Item -LiteralPath $shortcut.File -Force -ErrorAction SilentlyContinue
		Write-Host ($words.removed -f $shortcut.File)
	}
	foreach ($item in $temps) {
		if ($item.PSIsContainer) { Remove-Tree $item.FullName | Out-Null } else { Remove-Item -LiteralPath $item.FullName -Force -ErrorAction SilentlyContinue }
	}

	$after = (Get-PSDrive -Name ($env:SystemDrive.TrimEnd(":"))).Free
	Write-Host ""
	Write-Host ($words.done -f ([Math]::Round([Math]::Max(0, $after - $before) / 1GB, 1)))
	if ($elsewhere.Count) { Write-Host ($words.elsewhere -f ($elsewhere -join ", ")) }
	Write-Host $words.browser
	Write-Host ""
} $Dir $ToolsDir $ShortcutDirs $BunCache $TempDirs $KeepIn $RemoveProjects $KeepProjects $Yes
