// The window: the editor's page, and until that is there its sign on the editor's dark ground.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class MainWindow : Form
{
	/// <summary>The ground of the first page (web/home.css).</summary>
	public static readonly Color Ground = Color.FromArgb(0x0d, 0x0d, 0x0d);

	/// <summary>
	/// A page that is not in front works on: an export, a recording, what another program does in the project. With the third
	/// alone the page stays empty when a window comes back that was down for a while, so the fourth goes with it: nobody works
	/// out whether the window is covered.
	/// </summary>
	const string Unslowed = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=CalculateNativeWinOcclusion";
	/// <summary>What the page may without a question, and no other page at all.</summary>
	static readonly HashSet<CoreWebView2PermissionKind> Allowed = new HashSet<CoreWebView2PermissionKind>
	{
		CoreWebView2PermissionKind.Microphone, CoreWebView2PermissionKind.ClipboardRead, CoreWebView2PermissionKind.FileReadWrite,
		CoreWebView2PermissionKind.MultipleAutomaticDownloads, CoreWebView2PermissionKind.Autoplay, CoreWebView2PermissionKind.LocalFonts,
	};
	/// <summary>What stays of the browser's own menu in a field of text.</summary>
	static readonly HashSet<string> ForText = new HashSet<string> { "undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll" };

	readonly Editor editor;
	readonly uint front;
	readonly EventWaitHandle seen;
	readonly Waiting waiting = new Waiting();
	readonly Place place = new Place();
	readonly Closing closing;
	readonly Saving saving;
	WebView2 web;
	CoreWebView2Environment environment;
	/// <summary>Where the editor is, as "http://127.0.0.1:4870".</summary>
	string at;
	bool isShown, isAskedToEnd, wasDown;
	/// <summary>The program of the browser behind the view.</summary>
	int behind;
	/// <summary>When the editor was started again by itself, so that one that always falls over is not started for ever.</summary>
	readonly Queue<DateTime> starts = new Queue<DateTime>();

	public MainWindow(Editor editor, uint front, EventWaitHandle seen)
	{
		this.editor = editor;
		this.front = front;
		this.seen = seen;
		Text = "bopcut";
		BackColor = Ground;
		AutoScaleMode = AutoScaleMode.Dpi;
		MinimumSize = new Size(480, 360);
		try
		{
			Icon = new Icon(Path.Combine(Program.Home, "app", "bopcut.ico"));
		}
		catch (Exception error) when (error is IOException || error is ArgumentException)
		{
			Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
		}
		waiting.Dock = DockStyle.Fill;
		waiting.Again += Again;
		Controls.Add(waiting);
		place.Restore(this);
		saving = new Saving(this, IsOurs);
		closing = new Closing(this, () => isShown ? web : null, saving);
		editor.Up += (address) => Later(() => IsUp(address));
		editor.Down += (why, wasUp) => Later(() => IsDown(why, wasUp));
	}

	void Later(Action does)
	{
		if (IsHandleCreated && !IsDisposed) BeginInvoke(does);
	}

	protected override void OnHandleCreated(EventArgs e)
	{
		base.OnHandleCreated(e);
		Native.DarkTitle(Handle, Ground);
	}

	protected override void OnShown(EventArgs e)
	{
		base.OnShown(e);
		Update();
		Begin();
		StartWeb();
	}

	async void StartWeb()
	{
		try
		{
			await OpenWeb();
		}
		catch (Exception error)
		{
			Program.Log($"WebView2: {error}");
			waiting.Trouble(Program.Say("The window can't show the editor.", "Jendela ini tidak bisa menampilkan editornya."), error.Message);
		}
	}

	/// <summary>The person tries again what did not start: the editor, the view, or both.</summary>
	void Again()
	{
		waiting.Wait();
		if (!editor.IsAlive) Begin();
		if (web?.CoreWebView2 != null) return;
		if (web != null)
		{
			Controls.Remove(web);
			web.Dispose();
			web = null;
		}
		environment = null;
		StartWeb();
	}

	void Begin()
	{
		waiting.Wait();
		try
		{
			editor.Start();
		}
		catch (Exception error)
		{
			Program.Log($"The editor: {error}");
			waiting.Trouble(Program.Say("The editor did not start.", "Editornya tidak mau jalan."), error.Message);
		}
	}

	void IsUp(string address)
	{
		bool isOther = at != address;
		at = address;
		// After an update the page comes back by itself.
		if (isOther || !isShown) Show(address);
	}

	void Show(string address)
	{
		if (web?.CoreWebView2 != null) web.CoreWebView2.Navigate($"{address}/");
	}

	void IsDown(string why, bool wasUp)
	{
		Program.Log($"The editor ended: {why}");
		DateTime now = DateTime.UtcNow;
		while (starts.Count > 0 && now - starts.Peek() > TimeSpan.FromMinutes(2)) starts.Dequeue();
		if (wasUp && starts.Count < 3)
		{
			// The page waits for it, as after an update.
			starts.Enqueue(now);
			editor.Start();
			return;
		}
		isShown = false;
		waiting.BringToFront();
		waiting.Show();
		waiting.Trouble(Program.Say("The editor did not start.", "Editornya tidak mau jalan."), why);
	}

	async Task OpenWeb()
	{
		if (environment == null)
		{
			string more = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
			// An older WebView2 than that of the day this was built will do.
			var options = new CoreWebView2EnvironmentOptions($"{Unslowed} {more}".Trim(), null, Program.OldestWebView);
			environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Data, "window"), options);
			environment.ProcessInfosChanged += (_, __) => KeepAwake();
		}
		var made = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Ground, BackColor = Ground };
		Controls.Add(made);
		// Over it until the page is there.
		waiting.BringToFront();
		web = made;
		await made.EnsureCoreWebView2Async(environment);
		CoreWebView2 core = made.CoreWebView2;
		behind = (int)core.BrowserProcessId;
		CoreWebView2Settings settings = core.Settings;
		settings.AreBrowserAcceleratorKeysEnabled = false;
		settings.IsZoomControlEnabled = false;
		settings.IsPinchZoomEnabled = false;
		settings.IsSwipeNavigationEnabled = false;
		settings.IsStatusBarEnabled = false;
		settings.IsPasswordAutosaveEnabled = false;
		settings.IsGeneralAutofillEnabled = false;
		settings.IsBuiltInErrorPageEnabled = false;
		core.PermissionRequested += MayIt;
		core.ContextMenuRequested += MenuFor;
		core.NewWindowRequested += Opens;
		core.NavigationStarting += Goes;
		core.NavigationCompleted += Came;
		core.DocumentTitleChanged += (_, __) => Text = string.IsNullOrWhiteSpace(core.DocumentTitle) ? "bopcut" : core.DocumentTitle;
		core.ContainsFullScreenElementChanged += (_, __) => place.Full(this, core.ContainsFullScreenElement);
		await saving.Serve(core, environment);
		await Where.Serve(core, IsOurs);
		core.ProcessFailed += Fell;
		KeepAwake();
		if (at != null) Show(at);
	}

	/// <summary>
	/// The page can stay empty when its window was down for a while, though it goes on: another size has the view draw all of
	/// it. That helps only a moment after the window is back. To hide and show the view would end what plays.
	/// </summary>
	async void ShowAgain()
	{
		foreach (int wait in new[] { 300, 600 })
		{
			await Task.Delay(wait);
			if (web == null || IsDisposed || WindowState == FormWindowState.Minimized) return;
			web.Dock = DockStyle.None;
			web.Height -= 1;
			await Task.Delay(60);
			if (web == null || IsDisposed) return;
			web.Dock = DockStyle.Fill;
		}
		if (ActiveForm == this) FocusPage();
	}

	/// <summary>The keys are for the page. The view takes them only when it did not have them, as far as Windows Forms knows: so they go to the window first.</summary>
	void FocusPage()
	{
		if (!isShown || web == null || IsDisposed) return;
		ActiveControl = null;
		Native.SetFocus(Handle);
		web.Focus();
	}

	/// <summary>When all is closed: an export that was cut off leaves nothing. The browser may still hold its files for a moment.</summary>
	public void Finish()
	{
		try
		{
			if (behind != 0) Process.GetProcessById(behind).WaitForExit(5000);
		}
		catch (Exception error) when (error is ArgumentException || error is InvalidOperationException || error is System.ComponentModel.Win32Exception)
		{
			// It is gone.
		}
		// One on a disk that does not answer is tried again at the next start.
		saving.Clean().Wait(5000);
	}

	void KeepAwake()
	{
		foreach (CoreWebView2ProcessInfo one in environment.GetProcessInfos()) Native.NoSlowing(one.ProcessId);
	}

	/// <summary>Whether an address is the editor's.</summary>
	bool IsOurs(string address) => at != null && Uri.TryCreate(address, UriKind.Absolute, out Uri one) && one.GetLeftPart(UriPartial.Authority) == at;

	void MayIt(object _, CoreWebView2PermissionRequestedEventArgs e)
	{
		e.State = IsOurs(e.Uri) && Allowed.Contains(e.PermissionKind) ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
		Program.Log($"{e.PermissionKind} for {e.Uri}: {e.State}");
	}

	void MenuFor(object _, CoreWebView2ContextMenuRequestedEventArgs e)
	{
		// The page has menus of its own where there is something to do.
		if (!e.ContextMenuTarget.IsEditable && !e.ContextMenuTarget.HasSelection)
		{
			e.Handled = true;
			return;
		}
		for (int i = e.MenuItems.Count - 1; i >= 0; i--)
			if (!ForText.Contains(e.MenuItems[i].Name)) e.MenuItems.RemoveAt(i);
		e.Handled = e.MenuItems.Count == 0;
	}

	/// <summary>Another site belongs into the person's browser.</summary>
	static void InBrowser(string address)
	{
		if (!Uri.TryCreate(address, UriKind.Absolute, out Uri one) || !new[] { "http", "https", "mailto" }.Contains(one.Scheme)) return;
		try
		{
			Process.Start(new ProcessStartInfo(one.AbsoluteUri) { UseShellExecute = true });
		}
		catch (System.ComponentModel.Win32Exception error)
		{
			Program.Log($"No browser for {one.Host}: {error.Message}");
		}
	}

	void Opens(object _, CoreWebView2NewWindowRequestedEventArgs e)
	{
		e.Handled = true;
		// There is one window: a page of the editor opens in the place of the one before.
		if (IsOurs(e.Uri)) web.CoreWebView2.Navigate(e.Uri);
		else InBrowser(e.Uri);
	}

	void Goes(object _, CoreWebView2NavigationStartingEventArgs e)
	{
		if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out Uri one) || !(one.Scheme == "http" || one.Scheme == "https") || IsOurs(e.Uri)) return;
		e.Cancel = true;
		InBrowser(e.Uri);
	}

	async void Came(object _, CoreWebView2NavigationCompletedEventArgs e)
	{
		if (at == null || !IsOurs(web.Source?.AbsoluteUri)) return;
		if (!e.IsSuccess && e.HttpStatusCode == 0)
		{
			// A page that went on to another one, and not one that is not there.
			if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
			Program.Log($"The page did not come: {e.WebErrorStatus}");
			await Task.Delay(1000);
			if (!IsDisposed) web?.CoreWebView2?.Reload();
			return;
		}
		// The page that was there before writes no film any more.
		_ = saving.Clean();
		try
		{
			Program.Speak((await web.CoreWebView2.ExecuteScriptAsync("document.documentElement.lang")).Trim('"'));
		}
		catch (Exception error) when (error is InvalidOperationException || error is System.Runtime.InteropServices.COMException)
		{
			// It went meanwhile.
			return;
		}
		if (isShown || IsDisposed) return;
		isShown = true;
		// Its first picture.
		await Task.Delay(60);
		waiting.Hide();
		web.Focus();
	}

	async void Fell(object _, CoreWebView2ProcessFailedEventArgs e)
	{
		Program.Log($"WebView2 lost a program: {e.ProcessFailedKind}, {e.Reason}");
		if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
		{
			web.CoreWebView2.Reload();
			return;
		}
		if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited) return;
		string was = web.Source?.AbsoluteUri;
		Controls.Remove(web);
		web.Dispose();
		web = null;
		isShown = false;
		environment = null;
		waiting.Wait();
		waiting.Show();
		try
		{
			await OpenWeb();
			if (IsOurs(was)) web.CoreWebView2.Navigate(was);
		}
		catch (Exception error)
		{
			Program.Log($"WebView2: {error}");
			waiting.Trouble(Program.Say("The window can't show the editor.", "Jendela ini tidak bisa menampilkan editornya."), error.Message);
		}
	}

	protected override void OnActivated(EventArgs e)
	{
		base.OnActivated(e);
		if (isShown) web?.Focus();
	}

	protected override void WndProc(ref Message message)
	{
		if (front != 0 && message.Msg == front)
		{
			seen.Set();
			if (WindowState == FormWindowState.Minimized) Native.ShowWindow(Handle, Native.Restore);
			Activate();
			Native.SetForegroundWindow(Handle);
			BeginInvoke((Action)FocusPage);
			return;
		}
		// WM_QUERYENDSESSION. Windows Forms goes on calling every later close an end of Windows, so it is kept here.
		if (message.Msg == 0x11)
		{
			isAskedToEnd = true;
			base.WndProc(ref message);
			isAskedToEnd = false;
			return;
		}
		// WM_ENDSESSION without an end.
		if (message.Msg == 0x16 && message.WParam == IntPtr.Zero) closing.Stays();
		base.WndProc(ref message);
	}

	protected override void OnFormClosing(FormClosingEventArgs e)
	{
		base.OnFormClosing(e);
		if (!e.Cancel && !closing.MayClose(isAskedToEnd)) e.Cancel = true;
		if (!e.Cancel) place.Keep(this);
	}

	protected override void OnSizeChanged(EventArgs e)
	{
		base.OnSizeChanged(e);
		if (WindowState != FormWindowState.Minimized) closing?.Back();
		if (wasDown && WindowState != FormWindowState.Minimized) ShowAgain();
		wasDown = WindowState == FormWindowState.Minimized;
	}
}
