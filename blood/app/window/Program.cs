// The editor as a window of its own on Windows. It starts the editor beside it (app\start.js) without a console, shows its
// page with the WebView2 that Windows has, and ends the editor when it is closed. README.md says how it is built.
//
//   bopcut.exe [--data FOLDER]     opens the window, or brings the one that is there to the front
//   bopcut.exe --browser           as on a computer without WebView2: the editor opens in the browser
//
// Shortcuts lead to the one beside the folder "app", which nothing but a setup ever replaces. Each version brings a window
// of its own: when that is another one, the first starts it and ends. So an update swaps no program that somebody starts.
//   bopcut.exe --home FOLDER …     that one of a version: the editor is in FOLDER
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("bopcut")]
[assembly: AssemblyProduct("bopcut")]
[assembly: AssemblyVersion("1.0.0.0")]
// By this Windows Forms knows that it may take the size of each screen (bopcut.exe.config).
[assembly: TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")]

static class Program
{
	/// <summary>The folder with "app" and "versions" in it.</summary>
	public static string Home { get; private set; }
	/// <summary>Where the projects are, as app/place.js says it.</summary>
	public static string Data { get; private set; }
	/// <summary>The folder as it was named to this program, or null.</summary>
	public static string Named { get; private set; }
	/// <summary>Until the page says which language it has, that of Windows.</summary>
	public static bool Indonesian = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "id";
	/// <summary>The page says it, as "en" or "id".</summary>
	public static void Speak(string language)
	{
		if (!string.IsNullOrEmpty(language)) Indonesian = language == "id";
	}
	public static string Say(string english, string indonesian) => Indonesian ? indonesian : english;

	public static string Node => Path.Combine(Home, "app", "node.exe");
	public static string Starter => Path.Combine(Home, "app", "start.js");

	[STAThread]
	static int Main(string[] args)
	{
		Application.EnableVisualStyles();
		Application.SetCompatibleTextRenderingDefault(false);
		Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
		Application.ThreadException += (_, e) => Log($"The window: {e.Exception}");

		string home = FolderAfter("--home", args);
		Home = (home ?? AppDomain.CurrentDomain.BaseDirectory).TrimEnd('\\');
		Named = FolderAfter("--data", args);
		string own = Named ?? Environment.GetEnvironmentVariable("BOPCUT_NEXT_DATA");
		Data = string.IsNullOrEmpty(own) ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "bopcut-next") : Path.GetFullPath(own);

		if (!File.Exists(Node) || !File.Exists(Starter))
		{
			Tell(Say("Take the whole folder out of the zip file first, then open bopcut.exe there.", "Keluarkan dulu seluruh foldernya dari file zip, lalu buka bopcut.exe di sana."));
			return 1;
		}
		try
		{
			Directory.CreateDirectory(Data);
		}
		catch (Exception error)
		{
			Tell($"{Say("The folder of your projects can't be made.", "Folder proyekmu tidak bisa dibuat.")}\n\n{error.Message}");
			return 1;
		}

		if (home == null && OfVersion(args.Contains("--browser"))) return 0;
		// Windows puts it beside the shortcut, whichever version it is of (setup.iss).
		if (home != null) Native.SetCurrentProcessExplicitAppUserModelID("bopcut.next");

		string mark = MarkOf(Data);
		uint front = Native.RegisterWindowMessage($"bopcut-next-front-{mark}");
		using (var seen = new EventWaitHandle(false, EventResetMode.AutoReset, $@"Local\bopcut-next-seen-{mark}"))
		using (var one = new Mutex(false, $@"Local\bopcut-next-window-{mark}"))
		{
			if (!TakeOrShow(one, seen, front)) return 0;
			try
			{
				if (args.Contains("--browser") || !HasWebView())
				{
					InBrowser();
					return 0;
				}
				Native.NoSlowing(Process.GetCurrentProcess().Handle);
				using (var editor = new Editor())
				using (var window = new MainWindow(editor, front, seen))
				{
					Application.Run(window);
					editor.Stop();
					window.Finish();
				}
			}
			finally
			{
				one.ReleaseMutex();
			}
		}
		return 0;
	}

	/// <summary>A backslash before the quote at the end of a folder takes the quote along, and what follows it.</summary>
	static string FolderAfter(string name, string[] args)
	{
		int at = Array.IndexOf(args, name);
		return at >= 0 && at + 1 < args.Length ? Path.GetFullPath(args[at + 1].Split('"')[0].Trim()) : null;
	}

	/// <summary>
	/// Starts the window of the version that runs, when it is another program than this one. One that has yet to come up is
	/// not gone by (app/choose.js). False when this one is as good, or that one can't be started.
	/// </summary>
	static bool OfVersion(bool inBrowser)
	{
		try
		{
			string said = File.ReadAllText(Path.Combine(Home, "versions", "current.json"));
			string name = Regex.IsMatch(said, "\"good\"\\s*:\\s*false") ? "before" : "now";
			Match id = Regex.Match(said, $"\"{name}\"\\s*:\\s*\"(\\d+-[0-9a-f]{{12}})\"");
			if (!id.Success) return false;
			string other = Path.Combine(Home, "versions", id.Groups[1].Value, "window", "bopcut.exe");
			if (!File.Exists(other) || File.ReadAllBytes(other).SequenceEqual(File.ReadAllBytes(Application.ExecutablePath))) return false;
			// What the person just opened may bring its window to the front, and hands that on.
			Native.AllowSetForegroundWindow(-1);
			Process.Start(new ProcessStartInfo(other, $"--home {Quoted(Home)}{(Named == null ? "" : $" --data {Quoted(Named)}")}{(inBrowser ? " --browser" : "")}") { UseShellExecute = false, WorkingDirectory = Data })?.Dispose();
			return true;
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException || error is System.ComponentModel.Win32Exception)
		{
			Log($"The window of the version does not start: {error.Message}");
			return false;
		}
	}

	/// <summary>True when this is the only one. Else the one that is there comes to the front; one that is ending is waited for.</summary>
	static bool TakeOrShow(Mutex one, EventWaitHandle seen, uint front)
	{
		for (int tries = 0; tries < 60; tries++)
		{
			try
			{
				if (one.WaitOne(0)) return true;
			}
			catch (AbandonedMutexException)
			{
				return true;
			}
			// Windows lets only the program the person just used bring a window to the front.
			Native.AllowSetForegroundWindow(-1);
			Native.PostMessage(Native.Everybody, front, IntPtr.Zero, IntPtr.Zero);
			if (seen.WaitOne(300)) return false;
		}
		return false;
	}

	/// <summary>An older one can't show the editor.</summary>
	public const string OldestWebView = "110.0.1587.40";

	/// <summary>A folder as it is given to another program: a backslash at the end would take the quote along.</summary>
	public static string Quoted(string folder) => $"\"{folder}{new string('\\', folder.Length - folder.TrimEnd('\\').Length)}\"";

	static bool HasWebView()
	{
		try
		{
			string version = CoreWebView2Environment.GetAvailableBrowserVersionString();
			return !string.IsNullOrEmpty(version) && CoreWebView2Environment.CompareBrowserVersions(version, OldestWebView) >= 0;
		}
		catch (WebView2RuntimeNotFoundException)
		{
			return false;
		}
	}

	/// <summary>As "Open the editor.cmd" does it.</summary>
	static void InBrowser()
	{
		Tell(Say("This computer has no WebView2 that is new enough, so the editor opens in your browser.", "Komputer ini tidak punya WebView2 yang cukup baru, jadi editornya dibuka di browser."));
		Process.Start(new ProcessStartInfo(Node, $"\"{Starter}\"{(Named == null ? "" : $" --data {Quoted(Named)}")}") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Data });
	}

	public static void Tell(string text) => MessageBox.Show(text, "bopcut", MessageBoxButtons.OK, MessageBoxIcon.Information);

	/// <summary>One for each folder of projects, however it is written.</summary>
	static string MarkOf(string folder)
	{
		using (var sum = SHA256.Create())
			return BitConverter.ToString(sum.ComputeHash(Encoding.UTF8.GetBytes(folder.TrimEnd('\\').ToLowerInvariant()))).Replace("-", "").Substring(0, 32);
	}

	/// <summary>Into a log of its own: the editor's is open in the editor.</summary>
	public static void Log(string line)
	{
		try
		{
			string path = Path.Combine(Data, "window-log.txt");
			if (File.Exists(path) && new FileInfo(path).Length > 1 << 20) File.Delete(path);
			File.AppendAllText(path, $"{DateTime.UtcNow:o} {line}\r\n");
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			// Nothing waits for a log.
		}
	}
}
