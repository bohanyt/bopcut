; A setup as it was before the versions had folders of their own, for the check of a setup over it (setup.ps1):
;   ISCC.exe /DPacked=<folder with bopcut-next, laid out as it was then> /DOut=<folder> setup-older.iss
#define Name "bopcut-next"
#define Node "{app}\app\node.exe"

[Setup]
AppId={{B0C7A1E2-5D43-4E0B-9C57-3E1F6A2D8B94}
AppName={#Name}
AppVersion=0.1
AppVerName={#Name}
DefaultDirName={localappdata}\Programs\{#Name}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
CloseApplications=no
Compression=lzma2/fast
OutputDir={#Out}
OutputBaseFilename=bopcut-setup-older

[Files]
Source: "{#Packed}\bopcut-next\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{#Node}"; Parameters: """{app}\app\blood\app\start.js"""; WorkingDir: "{app}"; Flags: runminimized
Name: "{autodesktop}\{#Name}"; Filename: "{#Node}"; Parameters: """{app}\app\blood\app\start.js"""; WorkingDir: "{app}"; Flags: runminimized
