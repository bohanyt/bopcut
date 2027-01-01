// Stands in for bopcut.exe, the window of the editor, as long as the packed folder has none (stand-in.ps1 makes it). It
// does what the setup, the shortcuts and the newcomer's test ask of that program, and no more:
//
//   bopcut.exe            starts the editor without a window of a console. One that is open already comes to the front
//   bopcut.exe --close    ends the one that runs, with its editor, and comes back when both are gone
//
// BOPCUT_NEXT_WINDOW=edge: it shows the editor too, in a window of Edge that has nothing of a browser around it, with a
// folder of its own, `window` in the data folder, and with what WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS says. When that
// window is closed the editor ends. Without it the editor opens the person's browser, as it did before.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;

static class StandIn {
	static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
	static readonly bool HasWindow = Environment.GetEnvironmentVariable("BOPCUT_NEXT_WINDOW") == "edge";

	static string Data() {
		string own = Environment.GetEnvironmentVariable("BOPCUT_NEXT_DATA");
		return !String.IsNullOrEmpty(own) ? own : Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "bopcut-next");
	}

	static void RunEditor(string how) {
		ProcessStartInfo start = new ProcessStartInfo(Path.Combine(Home, "app\\node.exe"), "\"" + Path.Combine(Home, "app\\start.js") + "\" " + how);
		start.UseShellExecute = false;
		start.CreateNoWindow = true;
		start.WorkingDirectory = Home;
		if (HasWindow) start.EnvironmentVariables["BROWSER"] = "none";
		using (Process run = Process.Start(start)) run.WaitForExit();
	}

	/** Where the editor answers, or null when it does not within half a minute. */
	static string Address() {
		for (DateTime end = DateTime.Now.AddSeconds(30); DateTime.Now < end; Thread.Sleep(100)) {
			try {
				string at = "http://127.0.0.1:" + File.ReadAllText(Path.Combine(Data(), "port")).Trim();
				HttpWebRequest ask = (HttpWebRequest)WebRequest.Create(at + "/alive");
				ask.Timeout = 1000;
				ask.Proxy = null;
				using (ask.GetResponse()) return at;
			} catch (Exception) { }
		}
		return null;
	}

	static void Show(string at, EventWaitHandle close) {
		string edge = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\Edge\\Application\\msedge.exe");
		string more = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
		ProcessStartInfo start = new ProcessStartInfo(edge, "--app=" + at + "/ \"--user-data-dir=" + Path.Combine(Data(), "window") + "\" --window-size=1300,860 --no-first-run --no-default-browser-check --disable-background-mode " + more);
		start.UseShellExecute = false;
		using (Process window = Process.Start(start)) {
			while (!window.WaitForExit(200)) {
				if (!close.WaitOne(0)) continue;
				window.CloseMainWindow();
				if (!window.WaitForExit(5000)) window.Kill();
			}
		}
	}

	[STAThread]
	static int Main(string[] args) {
		bool isNew;
		using (EventWaitHandle close = new EventWaitHandle(false, EventResetMode.AutoReset, "bopcut-next-stand-in-close"))
		using (Mutex only = new Mutex(false, "bopcut-next-stand-in")) {
			if (args.Length > 0 && args[0] == "--close") {
				try { isNew = only.WaitOne(0); } catch (AbandonedMutexException) { isNew = true; }
				if (!isNew) {
					close.Set();
					try { only.WaitOne(15000); } catch (AbandonedMutexException) { }
				}
				RunEditor("--stop");
				return 0;
			}
			RunEditor("");
			if (!HasWindow) return 0;
			try { isNew = only.WaitOne(0); } catch (AbandonedMutexException) { isNew = true; }
			if (!isNew) return 0;
			string at = Address();
			if (at == null) return 1;
			Show(at, close);
			RunEditor("--stop");
			only.ReleaseMutex();
			return 0;
		}
	}
}
