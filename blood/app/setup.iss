; The editor as a program that Windows installs: one file, a page with what it needs, a bar, and a button that opens it.
; For one person, without special rights. Inno Setup 6.7 makes it out of the folder of pack.mjs:
;
;   ISCC.exe /DPacked=<folder with bopcut-next> /DOut=<folder> setup.iss
;
; When that folder has bopcut.exe, the window of the editor (window/), the shortcuts and the last button open it. One that
; is open is closed as a person closes it, so it asks when something goes on in it. Without bopcut.exe they start the
; editor itself, which opens in the browser.
;
; Versions of the editor lie in {app}\versions, and the starter in {app}\app chooses one (starter.js). A setup brings one,
; and an update another beside it. An older copy has the editor itself in {app}\app\blood: that goes.
;
; It is a trial: nothing signs it, so Windows warns about it. It is made and tried on GitHub (check/app/setup.ps1) and
; not kept there.
;
; FFmpeg and yt-dlp are not in it and it does not fetch them. It writes down what the person said about them in
; tools-wanted.json beside the projects, and the editor goes by that.
;
;   /projects     for the uninstaller: deletes the projects too. It never asks about them: without this word they stay, and
;                 it says where they are

#ifndef Packed
	#error /DPacked is missing: the folder with bopcut-next
#endif
#ifndef Out
	#define Out "."
#endif
; Another name than the present editor's, whose shortcut would be written over.
#define Name "bopcut-next"
#define Node "{app}\app\node.exe"
#define HasWindow FileExists(Packed + "\bopcut-next\bopcut.exe")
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
UninstallDisplayIcon={app}\app\bopcut.ico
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
en.ConfirmUninstall=Remove bopcut from this computer? Your projects stay.
en.UninstalledAll=bopcut is gone from this computer.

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
en.Runs=bopcut is open
en.RunsNote=It has to close first. What you did is saved. If an export is still going on, it asks you first.
en.RunsAlone=It is open in your browser, and has to close first. What you did is saved, but an export that is still going on stops.
en.CloseIt=Close it and go on
en.StillRuns=bopcut did not close. Close its window yourself, then try again.
en.Projects=Your projects stay on this computer: %1, in%n%2%n%nInstall bopcut again and they are all there.
en.Keys=The keys for speech that you put in stay too, in%n%1
id.What=Editor video yang jalan di komputermu sendiri
id.Stay=Video kamu tetap di sini.
id.Tools=Alat dari pembuat lain. Di-download setelah editornya terbuka:
id.Ffmpeg=FFmpeg, membuka semua jenis video dan suara (sekitar 105 MB)
id.Ytdlp=yt-dlp, mengambil video dari link (24 MB)
id.HasFfmpeg=FFmpeg sudah ada di komputer ini
id.HasYtdlp=yt-dlp sudah ada di komputer ini
id.Later=Yang tidak dicentang ditanya lagi waktu kamu perlu.
id.Space=Butuh ruang sekitar %1 MB.
id.More=Pilihan lain
id.Less=Tutup pilihan
id.Where=Dipasang di
id.Change=Ubah
id.PickFolder=bopcut mau ditaruh di mana? Nanti dapat folder sendiri di situ.
id.Icon=Shortcut di desktop
id.Open=Buka bopcut
id.Runs=bopcut lagi terbuka
id.RunsNote=Harus ditutup dulu. Yang sudah kamu kerjakan tersimpan. Kalau export masih jalan, kamu ditanya dulu.
id.RunsAlone=Editornya terbuka di browser, dan harus ditutup dulu. Yang sudah kamu kerjakan tersimpan, tapi export yang masih jalan berhenti.
id.CloseIt=Tutup dan lanjut
id.StillRuns=bopcut belum tertutup. Tutup sendiri jendelanya, lalu coba lagi.
id.Projects=Proyek kamu tetap ada di komputer ini: %1, di%n%2%n%nPasang bopcut lagi, semuanya ada di situ.
id.Keys=API key untuk suara yang kamu masukkan juga tetap ada, di%n%1

[InstallDelete]
; The editor of an older copy, where the versions had no folders of their own. Its shortcut leads there: one that is
; wanted is made anew. The folder that tells it is an older copy goes last.
Type: files; Name: "{autodesktop}\{#Name}.lnk"; Check: IsOlder('blood')
Type: filesandordirs; Name: "{app}\app\notices"; Check: IsOlder('notices')
Type: filesandordirs; Name: "{app}\app\blood"; Check: IsOlder('blood')

; What an update of the window left, when it still took the place of this one.
Type: files; Name: "{app}\bopcut.exe.*old*"
Type: files; Name: "{app}\*.dll.old*"

[UninstallDelete]
Type: files; Name: "{app}\bopcut.exe.*"
Type: files; Name: "{app}\*.dll.old*"
Type: files; Name: "{app}\*.dll.new"

[Files]
Source: "{#Packed}\bopcut-next\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs ignoreversion
Source: "{#Packed}\bopcut-next\versions\*"; Excludes: "\current.json"; DestDir: "{app}\versions"; Flags: recursesubdirs ignoreversion
; What starts is named when all of it is there.
Source: "{#Packed}\bopcut-next\versions\current.json"; DestDir: "{app}\versions"; Flags: ignoreversion

#if HasWindow
Source: "{#Packed}\bopcut-next\bopcut.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Packed}\bopcut-next\*.dll"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "{#Packed}\bopcut-next\bopcut.exe.config"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
#endif

[Icons]
#if HasWindow
; The name by which Windows puts the window of each version beside them (window/Program.cs).
Name: "{autoprograms}\{#Name}"; Filename: "{app}\bopcut.exe"; WorkingDir: "{app}"; IconFilename: "{app}\app\bopcut.ico"; AppUserModelID: "bopcut.next"
Name: "{autodesktop}\{#Name}"; Filename: "{app}\bopcut.exe"; WorkingDir: "{app}"; IconFilename: "{app}\app\bopcut.ico"; AppUserModelID: "bopcut.next"; Check: WantsIcon
#else
Name: "{autoprograms}\{#Name}"; Filename: "{#Node}"; Parameters: """{app}\app\start.js"""; WorkingDir: "{app}"; IconFilename: "{app}\app\bopcut.ico"; Flags: runminimized
Name: "{autodesktop}\{#Name}"; Filename: "{#Node}"; Parameters: """{app}\app\start.js"""; WorkingDir: "{app}"; IconFilename: "{app}\app\bopcut.ico"; Flags: runminimized; Check: WantsIcon
#endif

[Run]
#if HasWindow
Filename: "{app}\bopcut.exe"; WorkingDir: "{app}"; Description: "{cm:Open}"; Flags: postinstall nowait skipifsilent
#else
Filename: "{#Node}"; Parameters: """{app}\app\start.js"""; WorkingDir: "{app}"; Description: "{cm:Open}"; Flags: postinstall nowait skipifsilent runhidden
#endif

[Code]
const
	LinkFlag = $400;
	CloseMessage = $10;
	Owner = 4;

{ The windows of Windows itself, one after the other, and whose each is. }
function NextWindow(Parent, After: HWND; ClassName, Title: LongInt): HWND;
external 'FindWindowExW@user32.dll stdcall';
function ProgramOf(Window: HWND; var Id: LongWord): LongWord;
external 'GetWindowThreadProcessId@user32.dll stdcall';
function IsSeen(Window: HWND): Boolean;
external 'IsWindowVisible@user32.dll stdcall';
function Related(Window: HWND; How: LongWord): HWND;
external 'GetWindow@user32.dll stdcall';

var
	First: TWizardPage;
	Ffmpeg, Ytdlp, Icon: TNewCheckBox;
	More, Change: TNewButton;
	Where: TNewStaticText;
	Everything, IsThere: Boolean;

function DataFolder: String;
begin
	Result := GetEnv('BOPCUT_NEXT_DATA');
	if Result = '' then Result := ExpandConstant('{localappdata}\bopcut-next');
end;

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

{ Whether somebody has their projects somewhere in a folder. }
function HasProjects(Path: String): Boolean;
var
	Found: TFindRec;
begin
	Result := False;
	if not FindFirst(Path + '\*', Found) then Exit;
	repeat
		if ((Found.Attributes and FILE_ATTRIBUTE_DIRECTORY) <> 0) and (Found.Name <> '.') and (Found.Name <> '..') then
			Result := (CompareText(Found.Name, 'projects') = 0) or (((Found.Attributes and LinkFlag) = 0) and HasProjects(Path + '\' + Found.Name));
	until Result or not FindNext(Found);
	FindClose(Found);
end;

{ Whether a folder in app is there from an older copy, and nobody's projects are in it. }
function IsOlder(Name: String): Boolean;
var
	Folder: String;
begin
	Folder := ExpandConstant('{app}\app\');
	Result := FileExists(Folder + 'blood\app\app.js') and not IsLink(Folder + Name) and not HasProjects(Folder + Name);
end;

function WantsIcon: Boolean;
begin
	Result := Icon.Checked;
end;

{ Which programs of this name in a folder run, as ' /PID 12 /PID 34', or ''. Windows is asked and not the editor: an
  older one would take the question for a start. }
function Running(Folder, Name: String): String;
var
	Locator, Service, Found, One: Variant;
	Path: String;
	I, Id: Integer;
begin
	Result := '';
	try
		Locator := CreateOleObject('WbemScripting.SWbemLocator');
		Service := Locator.ConnectServer('.', 'root\CIMV2');
		Found := Service.ExecQuery('SELECT ExecutablePath, ProcessId FROM Win32_Process WHERE Name = "' + Name + '"');
		for I := 0 to Found.Count - 1 do begin
			One := Found.ItemIndex(I);
			{ Of somebody else's program Windows does not say where it is. }
			if not VarIsNull(One.ExecutablePath) then begin
				Path := One.ExecutablePath;
				if CompareText(Copy(Path, 1, Length(Folder) + 1), Folder + '\') = 0 then begin
					Id := One.ProcessId;
					Result := Result + ' /PID ' + IntToStr(Id);
				end;
			end;
		end;
	except
		{ Then nobody is asked, and it is ended all the same. }
	end;
end;

function RunsIn(Folder: String): Boolean;
begin
	Result := Running(Folder, 'bopcut.exe') + Running(Folder, 'node.exe') <> '';
end;

{ Closes the windows a person sees of these programs, as the button of each does. Not taskkill: that closes what lies
  behind them too, and the window could not ask any more. }
procedure CloseWindows(Programs: String);
var
	Window: HWND;
	Id: LongWord;
begin
	Window := NextWindow(0, 0, 0, 0);
	while Window <> 0 do begin
		if IsSeen(Window) and (Related(Window, Owner) = 0) then begin
			ProgramOf(Window, Id);
			if Pos(' /PID ' + IntToStr(Id) + ' ', Programs + ' ') > 0 then PostMessage(Window, CloseMessage, 0, 0);
		end;
		Window := NextWindow(0, Window, 0, 0);
	end;
end;

{ Closes the window as its own button does, and waits so many seconds: it asks when something goes on in it. Then ends
  an editor that runs without a window, and waits until it is gone. }
procedure StopEditor(Seconds: Integer);
var
	Answer, I: Integer;
	Window, Starter: String;
begin
	Window := Running(ExpandConstant('{app}'), 'bopcut.exe');
	if Window <> '' then begin
		CloseWindows(Window);
		for I := 1 to Seconds * 2 do if Running(ExpandConstant('{app}'), 'bopcut.exe') <> '' then Sleep(500);
		{ Somebody keeps it open. }
		if Running(ExpandConstant('{app}'), 'bopcut.exe') <> '' then Exit;
	end;
	Starter := ExpandConstant('{app}\app\start.js');
	{ An older copy. }
	if not FileExists(Starter) then Starter := ExpandConstant('{app}\app\blood\app\start.js');
	if FileExists(Starter) then
		Exec(ExpandConstant('{#Node}'), '"' + Starter + '" --stop', '', SW_HIDE, ewWaitUntilTerminated, Answer);
	{ A file of a program that is still ending can't be written over. }
	for I := 1 to 20 do if RunsIn(ExpandConstant('{app}')) then Sleep(500);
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
	{ A newer version goes where the one is that is there: another place would leave that one behind. }
	Change.Visible := Shown and not IsThere;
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
	{ Who threw the shortcut away does not get it back with a newer version. }
	IsThere := FileExists(AddBackslash(WizardDirValue) + 'app\node.exe');
	if IsThere then Icon.Checked := FileExists(ExpandConstant('{autodesktop}\{#Name}.lnk'));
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

{ What is said before the editor is closed. Only its own window can ask about what goes on in it. }
function RunsNote(Folder: String): String;
begin
	if Running(Folder, 'bopcut.exe') <> '' then Result := CustomMessage('RunsNote') else Result := CustomMessage('RunsAlone');
end;

{ While the editor is open nobody ends it without a word. }
function NextButtonClick(Page: Integer): Boolean;
begin
	Result := True;
	if (Page <> First.ID) or WizardSilent or not RunsIn(RemoveBackslash(WizardDirValue)) then Exit;
	Result := TaskDialogMsgBox(CustomMessage('Runs'), RunsNote(RemoveBackslash(WizardDirValue)), mbConfirmation, MB_OKCANCEL, [CustomMessage('CloseIt'), SetupMessage(msgButtonCancel)], 0) = IDOK;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
	StopEditor(60);
	Result := '';
	if RunsIn(ExpandConstant('{app}')) then Result := CustomMessage('StillRuns');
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

{ Its list does not have the versions that came later: the starter deletes each by the version's own. }
procedure RemoveVersions;
var
	Answer: Integer;
begin
	Exec(ExpandConstant('{#Node}'), ExpandConstant('"{app}\app\start.js" --remove'), '', SW_HIDE, ewWaitUntilTerminated, Answer);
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

{ What the window keeps for itself: a browser's folder, and nothing of the person's. That browser ends a little later. }
procedure RemoveWindow(Folder: String);
var
	I: Integer;
begin
	if IsLink(Folder) or not (DirExists(Folder + '\EBWebView') or FileExists(Folder + '\Local State')) then Exit;
	for I := 1 to 20 do if DirExists(Folder) then begin
		DelTree(Folder, True, True, True);
		if DirExists(Folder) then Sleep(500);
	end;
end;

{ Deletes all of a folder but what has one of these names, written as '|name|name|'. Answers whether it is so now. }
function DeleteBut(Folder, Kept: String): Boolean;
var
	Found: TFindRec;
begin
	Result := True;
	if not FindFirst(Folder + '\*', Found) then Exit;
	repeat
		if (Found.Name <> '.') and (Found.Name <> '..') and (Pos('|' + Lowercase(Found.Name) + '|', Kept) = 0) then
			if not DelTree(Folder + '\' + Found.Name, (Found.Attributes and FILE_ATTRIBUTE_DIRECTORY) <> 0, True, True) then Result := False;
	until not FindNext(Found);
	FindClose(Found);
end;

{ The same, but recordings that are in no project yet stay: the page keeps them there (web/voice/keep.js), and offers them
  when somebody installs it again. That browser finds them by the address of the page, so the port stays too. }
function KeepRecordings(Folder: String): Boolean;
var
	Inside: String;
	I: Integer;
begin
	Inside := Folder + '\EBWebView';
	Result := not IsLink(Folder) and DirExists(Inside + '\Default\IndexedDB');
	if not Result then Exit;
	for I := 1 to 20 do
		if DeleteBut(Folder, '|ebwebview|') and DeleteBut(Inside, '|default|') and DeleteBut(Inside + '\Default', '|indexeddb|webstorage|') then Exit
		else Sleep(500);
end;

{ Without questions it does not wait for an answer either. Else who keeps the window open keeps the editor. }
procedure CloseForGood;
var
	Answer: Integer;
	Window: String;
begin
	if UninstallSilent then begin
		StopEditor(10);
		Window := Running(ExpandConstant('{app}'), 'bopcut.exe');
		if Window = '' then Exit;
		Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T' + Window, '', SW_HIDE, ewWaitUntilTerminated, Answer);
		StopEditor(10);
		Exit;
	end;
	if RunsIn(ExpandConstant('{app}')) and (Running(ExpandConstant('{app}'), 'bopcut.exe') = '') then
		if MsgBox(CustomMessage('RunsAlone'), mbConfirmation, MB_OKCANCEL) <> IDOK then Abort;
	repeat
		StopEditor(60);
		if not RunsIn(ExpandConstant('{app}')) then Exit;
	until MsgBox(CustomMessage('StillRuns'), mbError, MB_RETRYCANCEL) <> IDRETRY;
	Abort;
end;

{ A folder by a part of its name: DelTree takes only files that way. }
procedure RemoveDeleted(Projects: String);
var
	Found: TFindRec;
begin
	if not FindFirst(Projects + '\.deleted-*', Found) then Exit;
	repeat
		if ((Found.Attributes and FILE_ATTRIBUTE_DIRECTORY) <> 0) and ((Found.Attributes and LinkFlag) = 0) then DelTree(Projects + '\' + Found.Name, True, True, True);
	until not FindNext(Found);
	FindClose(Found);
end;

procedure RemoveData;
var
	Data, Projects: String;
begin
	Data := DataFolder;
	{ Without projects there is none they could go into. }
	if Everything or (CountProjects = 0) or not KeepRecordings(Data + '\window') then begin
		RemoveWindow(Data + '\window');
		DeleteFile(Data + '\port');
	end;
	Projects := Data + '\projects';
	{ By name: who picked the folder of the data may have a folder "tools" of their own there. }
	DelTree(Data + '\tools\.ffmpeg', True, True, True);
	DeleteFile(Data + '\tools\ffmpeg.exe');
	DeleteFile(Data + '\tools\ffprobe.exe');
	DeleteFile(Data + '\tools\yt-dlp.exe');
	DeleteFile(Data + '\tools\yt-dlp.exe.part');
	if not IsLink(Data + '\tools') then RemoveDir(Data + '\tools');
	DeleteFile(Data + '\window-log.txt');
	DeleteFile(Data + '\window-place.txt');
	DeleteFile(Data + '\window-saved-in.txt');
	DeleteFile(Data + '\window-exports.txt');
	DeleteFile(Data + '\log.txt');
	DeleteFile(Data + '\log.txt.old');
	DeleteFile(Data + '\tools-wanted.json');
	DeleteFile(Data + '\updates.json');
	if Everything then
		DelTree(Projects, True, True, True)
	else if not IsLink(Projects) then begin
		DelTree(Projects + '\.models', True, True, True);
		DelTree(Projects + '\.fetch', True, True, True);
		{ Small copies of videos, which are made again, and what is left of projects that were deleted. }
		DelTree(Projects + '\.small', True, True, True);
		RemoveDeleted(Projects);
		RemoveDir(Projects);
	end;
	{ Only when nothing is left in it. }
	if not IsLink(Data) then RemoveDir(Data);
end;

{ What is still on this computer, for the person to read. }
function WhatStays: String;
var
	Keys: String;
begin
	Result := '';
	if CountProjects > 0 then Result := FmtMessage(CustomMessage('Projects'), [IntToStr(CountProjects), DataFolder + '\projects']);
	Keys := DataFolder + '\projects\.keys';
	if not FileExists(Keys + '\speech.key') and not FileExists(Keys + '\words.key') then Exit;
	if Result <> '' then Result := Result + #13#10#13#10;
	Result := Result + FmtMessage(CustomMessage('Keys'), [Keys]);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
	if Step = usUninstall then begin
		Everything := IsAsked('/projects');
		CloseForGood;
		RemoveVersions;
		RemoveWindow(ExpandConstant('{app}\bopcut.exe.WebView2'));
	end;
	if Step = usPostUninstall then begin
		RemoveData;
		if not UninstallSilent and (WhatStays <> '') then MsgBox(WhatStays, mbInformation, MB_OK);
	end;
end;
