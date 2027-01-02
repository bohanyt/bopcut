// Closing the window loses nothing: the page is asked what goes on (web/before-close.js), and what goes on is waited for, or
// the person says what is to become of it.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

sealed class Closing
{
	/// <summary>Steps, a take and a file are waited for so long, in milliseconds, before the person is asked.</summary>
	const int Moment = 4000;
	/// <summary>When Windows ends, it waits no longer than five seconds for an answer.</summary>
	const int Short = 3500;

	static readonly Dictionary<string, (string, string)> Words = new Dictionary<string, (string, string)>
	{
		["export"] = ("An export is still going on.", "Ekspornya belum selesai."),
		["recording"] = ("The recording is not kept yet.", "Rekamannya belum tersimpan."),
		["download"] = ("A file is still being saved.", "File-nya masih disimpan."),
		["file"] = ("A file is still on its way.", "Masih ada file yang sedang masuk."),
		["typed"] = ("What you typed is not saved yet.", "Tulisanmu belum tersimpan."),
		["steps"] = ("Your last steps are not saved yet.", "Langkah terakhirmu belum tersimpan."),
		["busy"] = ("Something is still going on.", "Masih ada yang berjalan."),
		["silent"] = ("The editor doesn't answer.", "Editornya tidak menjawab."),
	};
	/// <summary>These end by themselves, so the window can wait for them out of sight.</summary>
	static readonly string[] EndsAlone = { "export", "download", "file", "busy" };

	readonly Form window;
	readonly Func<WebView2> page;
	readonly Saving saving;
	bool isAsking, isWaiting, isShuttingDown, mayGo;
	/// <summary>What was waited for last, for the log.</summary>
	string waitedFor = "";

	/// <summary>`page` is the view while it shows the editor, else null.</summary>
	public Closing(Form window, Func<WebView2> page, Saving saving)
	{
		this.window = window;
		this.saving = saving;
		this.page = page;
	}

	/// <summary>Whether the window may close now. If not, it closes later by itself, or the person keeps it.</summary>
	public bool MayClose(bool isWindowsEnding)
	{
		if (mayGo || page() == null) return true;
		if (isWindowsEnding) return MayShutDown();
		if (!isAsking) Ask();
		// It waits out of sight, and is closed from the taskbar: the person gets it back, and can close it again.
		else if (isWaiting) Native.ShowWindow(window.Handle, Native.Restore);
		return false;
	}

	/// <summary>The person brought the window back: they want it to stay.</summary>
	public void Back() => isWaiting = false;

	async void Ask()
	{
		isAsking = true;
		try
		{
			saving.ForgetOld();
			string what = await Going(true);
			for (var clock = Stopwatch.StartNew(); what != "" && what != "export" && what != Lost && clock.ElapsedMilliseconds < Moment; what = await Going(false)) await Task.Delay(100);
			if (what == "" || what == Lost)
			{
				GoUnlessLost();
				return;
			}
			Choice choice;
			using (var box = new Question(Program.Say(Words[what].Item1, Words[what].Item2), EndsAlone.Contains(what)))
			{
				// It is over while the box is there: the box goes too.
				var look = new Timer { Interval = 500 };
				look.Tick += async (_, __) =>
				{
					if (!await IsOver() || !box.Visible) return;
					look.Stop();
					box.Choice = Choice.Now;
					box.Close();
				};
				look.Start();
				box.ShowDialog(window);
				look.Dispose();
				choice = box.Choice;
			}
			if (choice == Choice.Keep) return;
			if (choice == Choice.WhenDone && !await WaitOutOfSight()) return;
			GoUnlessLost();
		}
		finally
		{
			isAsking = false;
		}
	}

	/// <summary>The window goes down until all is done. False when the person brought it back.</summary>
	async Task<bool> WaitOutOfSight()
	{
		window.WindowState = FormWindowState.Minimized;
		isWaiting = true;
		while (isWaiting)
		{
			if (await IsOver()) return true;
			await Task.Delay(500);
		}
		return false;
	}

	/// <summary>Whether nothing goes on any more. Asked twice: between the end of one thing and the next there may be a moment.</summary>
	async Task<bool> IsOver()
	{
		for (int i = 0; i < 2; i++)
		{
			string what = await Going(false);
			if (what != waitedFor) Program.Log(what == "" ? "Nothing goes on any more" : $"It waits to close: {what}");
			waitedFor = what;
			if (what == Lost) return true;
			if (what != "") return false;
			await Task.Delay(300);
		}
		return true;
	}

	/// <summary>A file that did not get to the disk keeps the window open, and is told of.</summary>
	void GoUnlessLost()
	{
		if (!saving.HasFailed)
		{
			Go();
			return;
		}
		if (window.WindowState == FormWindowState.Minimized) Native.ShowWindow(window.Handle, Native.Restore);
		MessageBox.Show(window, saving.TakeFailed(), "bopcut", MessageBoxButtons.OK, MessageBoxIcon.Warning);
	}

	void Go()
	{
		mayGo = true;
		if (!window.IsDisposed) window.Close();
	}

	/// <summary>What `Going` answers when all is over and a download failed.</summary>
	const string Lost = "lost";

	/// <summary>What goes on in the page and with the files that leave it, or "". "silent" when it does not answer. A take is ended and kept when it `isEnding`.</summary>
	async Task<string> Going(bool isEnding)
	{
		string what = await GoingInPage(isEnding);
		// The page's answer comes inside of a call of the browser, and until that is over nothing else of the browser comes: no
		// other answer, and no word that a download is done. A box that was opened in it waited for both for ever.
		await Task.Yield();
		bool isSaving = saving.IsGoing;
		return what != "" ? what : isSaving ? "download" : saving.HasFailed ? Lost : "";
	}

	async Task<string> GoingInPage(bool isEnding)
	{
		WebView2 view = page();
		if (view?.CoreWebView2 == null) return "";
		// An editor from before this window, which runs with the same projects, says it only as it does to a browser.
		const string Older = "dispatchEvent(new Event('beforeunload', { cancelable: true })) ? '' : 'busy'";
		Task<string> asked = view.ExecuteScriptAsync($"document.documentElement.lang + ' ' + (window.beforeClose ? window.beforeClose({(isEnding ? "true" : "false")}) : {Older})");
		if (await Task.WhenAny(asked, Task.Delay(3000)) != asked) return "silent";
		try
		{
			string[] said = (await asked).Trim('"').Split(' ');
			if (said.Length < 2) return "";
			Program.Speak(said[0]);
			// A newer page may know of more than this window.
			return said[1] == "" || Words.ContainsKey(said[1]) ? said[1] : "busy";
		}
		catch (Exception error) when (error is InvalidOperationException || error is COMException)
		{
			// The page went meanwhile.
			return "";
		}
	}

	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool ShutdownBlockReasonCreate(IntPtr window, string reason);
	[DllImport("user32.dll")] static extern bool ShutdownBlockReasonDestroy(IntPtr window);

	/// <summary>
	/// Windows ends, and wants to know now. What is over in a moment is waited for. Else Windows shows why it has to wait, and
	/// the person chooses there; when all is done the window closes, and Windows goes on.
	/// </summary>
	bool MayShutDown()
	{
		string what = null;
		async void Look()
		{
			string now = await Going(true);
			while (now != "" && now != "export" && now != "silent" && now != Lost)
			{
				what = null;
				await Task.Delay(100);
				now = await Going(false);
			}
			what = now;
		}
		Look();
		for (var clock = Stopwatch.StartNew(); what == null && clock.ElapsedMilliseconds < Short; System.Threading.Thread.Sleep(10)) Application.DoEvents();
		if (what == "" || what == "silent" || what == Lost) return true;
		ShutdownBlockReasonCreate(window.Handle, Program.Say(Words[what ?? "file"].Item1, Words[what ?? "file"].Item2));
		WaitThenGo();
		return false;
	}

	async void WaitThenGo()
	{
		if (isShuttingDown) return;
		isShuttingDown = true;
		while (isShuttingDown && !await IsOver()) await Task.Delay(300);
		ShutdownBlockReasonDestroy(window.Handle);
		if (!isShuttingDown) return;
		isShuttingDown = false;
		GoUnlessLost();
	}

	/// <summary>The person told Windows to stay.</summary>
	public void Stays() => isShuttingDown = false;
}

enum Choice { Keep, WhenDone, Now }

/// <summary>One sentence, and what is to become of it.</summary>
sealed class Question : Form
{
	public Choice Choice = Choice.Keep;

	public Question(string text, bool endsAlone)
	{
		Text = "bopcut";
		BackColor = Color.FromArgb(0x17, 0x17, 0x17);
		ForeColor = Color.FromArgb(0xde, 0xde, 0xde);
		Font = new Font("Segoe UI", 9.75f);
		FormBorderStyle = FormBorderStyle.FixedDialog;
		MaximizeBox = MinimizeBox = ShowInTaskbar = false;
		StartPosition = FormStartPosition.CenterParent;
		AutoSize = true;
		AutoSizeMode = AutoSizeMode.GrowAndShrink;
		Padding = new Padding(20, 18, 20, 16);
		var rows = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.TopDown, WrapContents = false, Dock = DockStyle.Fill };
		rows.Controls.Add(new Label { Text = text, AutoSize = true, Margin = new Padding(0, 0, 0, 18), MaximumSize = new Size(460, 0) });
		var buttons = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, Margin = Padding.Empty };
		Button first = null;
		if (endsAlone) first = Add(buttons, Program.Say("Close when it is done", "Tutup kalau sudah selesai"), Choice.WhenDone, true);
		Button keep = Add(buttons, Program.Say("Keep it open", "Biarkan terbuka"), Choice.Keep, first == null);
		Add(buttons, Program.Say("Close now", "Tutup sekarang"), Choice.Now, false);
		rows.Controls.Add(buttons);
		Controls.Add(rows);
		AcceptButton = first ?? keep;
		CancelButton = keep;
		ActiveControl = first ?? keep;
	}

	Button Add(Control to, string text, Choice choice, bool isMain)
	{
		var button = new Button { Text = text, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlatStyle = FlatStyle.Flat, Padding = new Padding(10, 4, 10, 4), Margin = new Padding(0, 0, 8, 0), BackColor = isMain ? Color.FromArgb(0x0b, 0x6f, 0xa4) : Color.FromArgb(0x2a, 0x2a, 0x2a), ForeColor = Color.White };
		button.FlatAppearance.BorderSize = 0;
		button.Click += (_, __) =>
		{
			Choice = choice;
			Close();
		};
		to.Controls.Add(button);
		return button;
	}

	protected override void OnHandleCreated(EventArgs e)
	{
		base.OnHandleCreated(e);
		Native.DarkTitle(Handle, BackColor);
	}
}
