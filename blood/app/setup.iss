; The editor as a program that Windows installs: one file, a page with what it needs, a bar, and a button that opens it.
; For one person, without special rights. Inno Setup 6.7 makes it out of the folder of pack.mjs:
;
;   ISCC.exe /DPacked=<folder with bopcut-next> /DOut=<folder> setup.iss
;
; It is a trial: nothing signs it, so Windows warns about it. It is made and tried on GitHub (check/app/setup.ps1) and
; not kept there.
;
; FFmpeg and yt-dlp are not in it and it does not fetch them. It writes down what the person said about them in
; tools-wanted.json beside the projects, and the editor goes by that.
;
;   /projects     for the uninstaller without questions (/VERYSILENT): deletes the projects too

#ifndef Packed
	#error /DPacked is missing: the folder with bopcut-next
#endif
#ifndef Out
	#define Out "."
#endif
; Another name than the present editor's, whose shortcut would be written over.
#define Name "bopcut-next"
#define Node "{app}\app\node.exe"
; What is said about the space, in MB: the program, FFmpeg with ffprobe, and yt-dlp. check/app/setup.ps1 measures them.
#define ProgramSize 140
#define FfmpegSize 220
#define YtdlpSize 25

[Setup]
AppId={{B0C7A1E2-5D43-4E0B-9C57-3E1F6A2D8B94}
AppName={#Name}
AppVersion=0.1
AppVerName={#Name}
AppPublisher=bopcut
DefaultDirName={localappdata}\Programs\{#Name}
PrivilegesRequired=lowest
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
CloseApplications=no
ShowLanguageDialog=no
WizardStyle=modern
SetupIconFile=bopcut.ico
WizardSmallImageFile=setup-corner.png
WizardImageFile=setup-side.png
UninstallDisplayIcon={app}\app\blood\app\bopcut.ico
Compression=lzma2/max
SolidCompression=yes
OutputDir={#Out}
OutputBaseFilename=bopcut-setup

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "id"; MessagesFile: "compiler:Default.isl,setup-id.isl"

[Messages]
en.SetupWindowTitle=Install bopcut
en.WizardInstalling=Installing
en.InstallingLabel=
en.StatusExtractFiles=Copying files
en.FinishedHeadingLabel=bopcut is ready
en.FinishedLabel=From now on, open it from the icon on your desktop or in the Start menu.
en.ClickFinish=
en.ConfirmUninstall=Remove bopcut from this computer?

[CustomMessages]
en.What=A video editor that runs on your own computer
en.Stay=Your videos stay here.
en.Tools=Tools by other makers. They are downloaded once the editor is open:
en.Ffmpeg=FFmpeg, opens every kind of video and sound (about 105 MB)
en.Ytdlp=yt-dlp, gets videos from links (24 MB)
en.HasFfmpeg=FFmpeg is on this computer already
en.HasYtdlp=yt-dlp is on this computer already
en.Later=What you leave out is asked again when you need it.
en.Space=Needs about %1 MB of space.
en.More=More options
en.Less=Fewer options
en.Where=Installed in
en.Change=Change
en.PickFolder=Where should bopcut go? It gets a folder of its own there.
en.Icon=Shortcut on the desktop
en.Open=Open bopcut
en.Projects=Delete your projects too? There are %1, in%n%2%n%nYes: they are gone for good, with the files in them.%nNo: they stay there.
id.What=Editor video yang jalan di laptop kamu sendiri
id.Stay=Video kamu tetap di sini.
id.Tools=Alat dari pembuat lain. Diunduh setelah editornya terbuka:
id.Ffmpeg=FFmpeg, membuka semua jenis video dan suara (sekitar 105 MB)
id.Ytdlp=yt-dlp, mengambil video dari link (24 MB)
id.HasFfmpeg=FFmpeg sudah ada di komputer ini
id.HasYtdlp=yt-dlp sudah ada di komputer ini
id.Later=Yang tidak dicentang ditanya lagi waktu kamu perlu.
id.Space=Butuh ruang sekitar %1 MB.
id.More=Pilihan lain
id.Less=Tutup pilihan
id.Where=Dipasang di
id.Change=Ganti
id.PickFolder=bopcut mau ditaruh di mana? Nanti dapat folder sendiri di situ.
id.Icon=Pintasan di desktop
id.Open=Buka bopcut
id.Projects=Hapus proyek kamu juga? Ada %1, di%n%2%n%nYa: hilang selamanya, dengan file di dalamnya.%nTidak: tetap ada di situ.

[InstallDelete]
; An older version of this program may have files that this one does not.
Type: filesandordirs; Name: "{app}\app"; Check: IsOurs

[Files]
Source: "{#Packed}\bopcut-next\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{#Node}"; Parameters: """{app}\app\blood\app\start.js"""; WorkingDir: "{app}"; IconFilename: "{app}\app\blood\app\bopcut.ico"; Flags: runminimized
Name: "{autodesktop}\{#Name}"; Filename: "{#Node}"; Parameters: """{app}\app\blood\app\start.js"""; WorkingDir: "{app}"; IconFilename: "{app}\app\blood\app\bopcut.ico"; Flags: runminimized; Check: WantsIcon

[Run]
Filename: "{#Node}"; Parameters: """{app}\app\blood\app\start.js"""; WorkingDir: "{app}"; Description: "{cm:Open}"; Flags: postinstall nowait skipifsilent runhidden

[Code]
const
	LinkFlag = $400;

var
	First: TWizardPage;
	Ffmpeg, Ytdlp, Icon: TNewCheckBox;
	More, Change: TNewButton;
	Where: TNewStaticText;
	Everything: Boolean;

function DataFolder: String;
begin
	Result := GetEnv('BOPCUT_NEXT_DATA');
	if Result = '' then Result := ExpandConstant('{localappdata}\bopcut-next');
end;

function IsOurs: Boolean;
begin
	Result := FileExists(ExpandConstant('{app}\app\blood\app\app.js'));
end;

function WantsIcon: Boolean;
begin
	Result := Icon.Checked;
end;

{ Ends the editor that runs, and waits until it is gone. }
procedure StopEditor;
var
	Answer: Integer;
begin
	if FileExists(ExpandConstant('{app}\app\blood\app\start.js')) then
		Exec(ExpandConstant('{#Node}'), ExpandConstant('"{app}\app\blood\app\start.js" --stop'), '', SW_HIDE, ewWaitUntilTerminated, Answer);
end;

function HasTool(Name: String): Boolean;
begin
	Result := FileSearch(Name, DataFolder + '\tools;' + GetEnv('PATH')) <> '';
end;

function AddText(Text: String; Top: Integer): TNewStaticText;
begin
	Result := TNewStaticText.Create(First);
	Result.Parent := First.Surface;
	Result.Top := Top;
	Result.Width := First.SurfaceWidth;
	Result.AutoSize := False;
	Result.WordWrap := True;
	Result.Caption := Text;
	Result.AdjustHeight;
end;

function AddCheck(Text: String; Top: Integer): TNewCheckBox;
begin
	Result := TNewCheckBox.Create(First);
	Result.Parent := First.Surface;
	Result.Top := Top;
	Result.Width := First.SurfaceWidth;
	Result.Height := ScaleY(20);
	Result.Caption := Text;
	Result.Checked := True;
end;

function AddTool(Name, Asked, Has: String; Top: Integer): TNewCheckBox;
begin
	if HasTool(Name) then begin
		Result := AddCheck(Has, Top);
		Result.Enabled := False;
	end else
		Result := AddCheck(Asked, Top);
end;

procedure ShowMore(Shown: Boolean);
begin
	Where.Visible := Shown;
	Change.Visible := Shown;
	Icon.Visible := Shown;
	if Shown then More.Caption := CustomMessage('Less') else More.Caption := CustomMessage('More');
end;

procedure ShowWhere;
begin
	Where.Caption := CustomMessage('Where') + #13#10 + MinimizePathName(WizardDirValue, Where.Font, Where.Width);
end;

procedure PressMore(Sender: TObject);
begin
	ShowMore(not Where.Visible);
end;

procedure PressChange(Sender: TObject);
var
	Folder: String;
begin
	Folder := ExtractFileDir(WizardDirValue);
	if not BrowseForFolder(CustomMessage('PickFolder'), Folder, True) then Exit;
	{ Always a folder of its own: the uninstaller and the next version take away what is in it. }
	WizardForm.DirEdit.Text := AddBackslash(Folder) + '{#Name}';
	ShowWhere;
end;

procedure InitializeWizard;
var
	Note: TNewStaticText;
	Top, Space: Integer;
begin
	First := CreateCustomPage(wpWelcome, SetupMessage(msgSetupWindowTitle), CustomMessage('What') + '. ' + CustomMessage('Stay'));
	Note := AddText(CustomMessage('Tools'), 0);
	Top := Note.Height + ScaleY(6);
	Ffmpeg := AddTool('ffmpeg.exe', CustomMessage('Ffmpeg'), CustomMessage('HasFfmpeg'), Top);
	Ytdlp := AddTool('yt-dlp.exe', CustomMessage('Ytdlp'), CustomMessage('HasYtdlp'), Top + ScaleY(24));
	Note.Visible := Ffmpeg.Enabled or Ytdlp.Enabled;
	Note := AddText(CustomMessage('Later'), Top + ScaleY(50));
	Note.Visible := Ffmpeg.Enabled or Ytdlp.Enabled;
	Space := {#ProgramSize};
	if Ffmpeg.Enabled then Space := Space + {#FfmpegSize};
	if Ytdlp.Enabled then Space := Space + {#YtdlpSize};
	Note := AddText(FmtMessage(CustomMessage('Space'), [IntToStr(Space)]), Note.Top + Note.Height + ScaleY(8));

	More := TNewButton.Create(First);
	More.Parent := First.Surface;
	More.Top := Note.Top + Note.Height + ScaleY(12);
	More.Width := ScaleX(110);
	More.Height := ScaleY(23);
	More.OnClick := @PressMore;

	Where := AddText('', More.Top + More.Height + ScaleY(10));
	Where.Width := First.SurfaceWidth - ScaleX(90);
	Where.Height := ScaleY(32);
	Change := TNewButton.Create(First);
	Change.Parent := First.Surface;
	Change.Top := Where.Top;
	Change.Left := First.SurfaceWidth - ScaleX(80);
	Change.Width := ScaleX(80);
	Change.Height := ScaleY(23);
	Change.Caption := CustomMessage('Change');
	Change.OnClick := @PressChange;
	Icon := AddCheck(CustomMessage('Icon'), Where.Top + ScaleY(38));
	ShowMore(False);
	{ The path of each file says nothing to a person. }
	WizardForm.FilenameLabel.Visible := False;
end;

procedure CurPageChanged(Page: Integer);
begin
	if Page = First.ID then begin
		ShowWhere;
		WizardForm.NextButton.Caption := SetupMessage(msgButtonInstall);
	end;
	if Page = wpFinished then begin
		WizardForm.RunList.Visible := False;
		WizardForm.NextButton.Caption := CustomMessage('Open');
		{ The only button, where the last one of the other pages stands. }
		WizardForm.NextButton.Width := ScaleX(110);
		WizardForm.NextButton.Left := WizardForm.CancelButton.Left + WizardForm.CancelButton.Width - WizardForm.NextButton.Width;
	end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
	StopEditor;
	Result := '';
end;

function YesOrNo(Box: TNewCheckBox): String;
begin
	if Box.Checked then Result := 'true' else Result := 'false';
end;

{ Without questions nothing was asked, so nothing is written down. }
procedure CurStepChanged(Step: TSetupStep);
begin
	if (Step <> ssPostInstall) or WizardSilent then Exit;
	ForceDirectories(DataFolder);
	SaveStringToFile(DataFolder + '\tools-wanted.json', '{"ffmpeg": ' + YesOrNo(Ffmpeg) + ', "yt-dlp": ' + YesOrNo(Ytdlp) + '}'#10, False);
end;

{ --- The uninstaller --- }

{ Whether a folder is a link to another one: what lies behind it is not the editor's. }
function IsLink(Path: String): Boolean;
var
	Found: TFindRec;
begin
	Result := False;
	if FindFirst(Path, Found) then begin
		Result := (Found.Attributes and LinkFlag) <> 0;
		FindClose(Found);
	end;
end;

function CountProjects: Integer;
var
	Found: TFindRec;
begin
	Result := 0;
	if not FindFirst(DataFolder + '\projects\*', Found) then Exit;
	repeat
		if ((Found.Attributes and FILE_ATTRIBUTE_DIRECTORY) <> 0) and (Copy(Found.Name, 1, 1) <> '.') then Result := Result + 1;
	until not FindNext(Found);
	FindClose(Found);
end;

function IsAsked(Asked: String): Boolean;
var
	I: Integer;
begin
	Result := False;
	for I := 1 to ParamCount do if CompareText(ParamStr(I), Asked) = 0 then Result := True;
end;

procedure RemoveData;
var
	Data, Projects: String;
begin
	Data := DataFolder;
	Projects := Data + '\projects';
	{ By name: who picked the folder of the data may have a folder "tools" of their own there. }
	DelTree(Data + '\tools\.ffmpeg', True, True, True);
	DeleteFile(Data + '\tools\ffmpeg.exe');
	DeleteFile(Data + '\tools\ffprobe.exe');
	DeleteFile(Data + '\tools\yt-dlp.exe');
	DeleteFile(Data + '\tools\yt-dlp.exe.part');
	if not IsLink(Data + '\tools') then RemoveDir(Data + '\tools');
	DeleteFile(Data + '\log.txt');
	DeleteFile(Data + '\log.txt.old');
	DeleteFile(Data + '\port');
	DeleteFile(Data + '\tools-wanted.json');
	if Everything then
		DelTree(Projects, True, True, True)
	else if not IsLink(Projects) then begin
		DelTree(Projects + '\.models', True, True, True);
		DelTree(Projects + '\.fetch', True, True, True);
		RemoveDir(Projects);
	end;
	{ Only when nothing is left in it. }
	if not IsLink(Data) then RemoveDir(Data);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
	Count: Integer;
begin
	if Step = usUninstall then begin
		Everything := IsAsked('/projects');
		Count := CountProjects;
		if not UninstallSilent and (Count > 0) then
			Everything := MsgBox(FmtMessage(CustomMessage('Projects'), [IntToStr(Count), DataFolder + '\projects']), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
		StopEditor;
	end;
	if Step = usPostUninstall then RemoveData;
end;
