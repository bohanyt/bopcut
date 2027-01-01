// Files that leave the editor. A download holds the window until it is on the disk, and where an export goes the person
// chooses in Windows' own window: the browser's is called "this site can see edits you make", as if it were a virus.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

sealed class Saving
{
	/// <summary>The page knows by it what this window can (web/in-window.js).</summary>
	const string Can = "window.bopcutWindow = { saves: true };";

	readonly Form window;
	readonly Func<string, bool> isOurs;
	readonly List<CoreWebView2DownloadOperation> going = new List<CoreWebView2DownloadOperation>();
	CoreWebView2Environment environment;

	/// <summary>Those that did not come, in words for the person, since they were asked for last.</summary>
	public readonly List<string> Failed = new List<string>();
	/// <summary>Whether one is on its way. Each is looked at: the word that one is done does not always come.</summary>
	public bool IsGoing
	{
		get
		{
			foreach (CoreWebView2DownloadOperation one in going.ToArray()) Changed(one);
			return going.Count > 0;
		}
	}

	/// <summary>A file an export goes to: when this window made it, empty, and whether nothing lay beside it where the browser writes until the film is whole.</summary>
	sealed class Begun
	{
		public long Made;
		public bool IsAlone;
		public string Path;
	}
	static string BegunList => Path.Combine(Program.Data, "window-exports.txt");
	readonly List<Begun> begun = new List<Begun>();

	static string LastFolder => Path.Combine(Program.Data, "window-saved-in.txt");

	public Saving(Form window, Func<string, bool> isOurs)
	{
		this.window = window;
		this.isOurs = isOurs;
		// What an end without a word left.
		try
		{
			foreach (string[] said in File.ReadAllLines(BegunList).Select((line) => line.Split(new[] { '|' }, 3)).Where((said) => said.Length == 3))
				if (long.TryParse(said[0], out long made)) begun.Add(new Begun { Made = made, IsAlone = said[1] == "1", Path = said[2] });
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			// There is none.
		}
		Clean();
	}

	/// <summary>
	/// Takes away what exports left that were cut off. Called when no page is there that could still write one. A film that was
	/// there before stays as it was: until the new one is whole the browser writes beside it.
	/// </summary>
	public void Clean()
	{
		if (begun.Count == 0) return;
		foreach (Begun one in begun.ToArray())
			try
			{
				if (one.IsAlone) File.Delete(Beside(one.Path));
				var file = new FileInfo(one.Path);
				if (one.Made != 0 && file.Exists && file.Length == 0 && file.CreationTimeUtc.Ticks == one.Made)
				{
					file.Delete();
					Program.Log($"An export did not end, and its empty file went: {one.Path}");
				}
				begun.Remove(one);
			}
			catch (DirectoryNotFoundException)
			{
				begun.Remove(one);
			}
			catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
			{
				Program.Log($"What an export left stays for now: {error.Message}");
			}
		KeepBegun();
	}

	static string Beside(string path) => $"{path}.crswap";

	void KeepBegun()
	{
		try
		{
			if (begun.Count == 0) File.Delete(BegunList);
			else File.WriteAllLines(BegunList, begun.Select((one) => $"{one.Made}|{(one.IsAlone ? 1 : 0)}|{one.Path}"));
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			Program.Log($"The exports were not written down: {error.Message}");
		}
	}

	/// <summary>The page finds an empty file there, as the browser's own window leaves one. Answers whether it was made for it.</summary>
	bool Ready(string path)
	{
		bool isNew = !File.Exists(path);
		if (isNew) File.Create(path).Dispose();
		begun.RemoveAll((one) => string.Equals(one.Path, path, StringComparison.OrdinalIgnoreCase));
		begun.Add(new Begun { Made = isNew ? File.GetCreationTimeUtc(path).Ticks : 0, IsAlone = !File.Exists(Beside(path)), Path = path });
		KeepBegun();
		return isNew;
	}

	public async Task Serve(CoreWebView2 core, CoreWebView2Environment environment)
	{
		this.environment = environment;
		going.Clear();
		core.DownloadStarting += Begins;
		core.WebMessageReceived += Asked;
		await core.AddScriptToExecuteOnDocumentCreatedAsync(Can);
	}

	void Begins(object from, CoreWebView2DownloadStartingEventArgs e)
	{
		CoreWebView2DownloadOperation one = e.DownloadOperation;
		going.Add(one);
		Program.Log($"Download to {one.ResultFilePath} begins, {one.TotalBytesToReceive} bytes");
		one.StateChanged += (_, __) => Changed(one);
		Changed(one);
		// The page held the window until now.
		((CoreWebView2)from).PostWebMessageAsString("download begins");
	}

	/// <summary>Until it is whole a download has another name on the disk. The browser does not always say that it is done.</summary>
	static bool IsWhole(CoreWebView2DownloadOperation one)
	{
		try
		{
			ulong? all = one.TotalBytesToReceive;
			var file = new FileInfo(one.ResultFilePath);
			return all > 0 && file.Exists && (ulong)file.Length == all;
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException || error is ArgumentException || error is COMException)
		{
			return false;
		}
	}

	void Changed(CoreWebView2DownloadOperation one)
	{
		bool isThere = one.State == CoreWebView2DownloadState.InProgress && IsWhole(one);
		if (one.State == CoreWebView2DownloadState.InProgress && !isThere || !going.Remove(one)) return;
		Program.Log($"Download to {one.ResultFilePath}: {(isThere ? "the file is there" : one.State.ToString())}{(one.State == CoreWebView2DownloadState.Interrupted ? $", {one.InterruptReason}" : "")}");
		if (one.State != CoreWebView2DownloadState.Interrupted || one.InterruptReason == CoreWebView2DownloadInterruptReason.UserCanceled) return;
		string name = Path.GetFileName(one.ResultFilePath);
		string why = one.InterruptReason == CoreWebView2DownloadInterruptReason.FileNoSpace ? Program.Say(" There is no room on the disk.", " Tidak ada ruang di disk.") : "";
		Failed.Add(Program.Say($"{name} was not saved.{why}", $"{name} tidak tersimpan.{why}"));
	}

	[DataContract]
	sealed class Wish
	{
		[DataMember] public string ask = "";
		[DataMember] public int id = 0;
		[DataMember] public string name = "";
		[DataMember] public string ending = "";
		[DataMember] public string lang = "";
	}

	void Asked(object from, CoreWebView2WebMessageReceivedEventArgs e)
	{
		if (!isOurs(e.Source)) return;
		Wish wish;
		try
		{
			using (var text = new MemoryStream(Encoding.UTF8.GetBytes(e.WebMessageAsJson)))
				wish = (Wish)new DataContractJsonSerializer(typeof(Wish)).ReadObject(text);
		}
		catch (SerializationException)
		{
			return;
		}
		// A box must not come up inside of this: the view would stand still under it.
		if (wish?.ask == "save") window.BeginInvoke((Action)(() => Choose((CoreWebView2)from, wish)));
	}

	void Choose(CoreWebView2 core, Wish wish)
	{
		string chosen = "null";
		bool isNew = false;
		Program.Speak(wish.lang);
		var files = new List<object>();
		try
		{
			string ending = new string((wish.ending ?? "").Where(char.IsLetterOrDigit).ToArray());
			string name = string.Concat((wish.name ?? "").Split(Path.GetInvalidFileNameChars()));
			using (var box = new SaveFileDialog
			{
				Title = Program.Say("Save the export", "Simpan hasil ekspor"),
				FileName = name,
				DefaultExt = ending,
				AddExtension = true,
				OverwritePrompt = true,
				Filter = $"{ending.ToUpperInvariant()} (*.{ending})|*.{ending}",
				InitialDirectory = FolderNow(),
			})
			{
				if (box.ShowDialog(window) == DialogResult.OK)
				{
					isNew = Ready(box.FileName);
					files.Add(environment.CreateWebFileSystemFileHandle(box.FileName, CoreWebView2FileSystemHandlePermission.ReadWrite));
					chosen = "true";
					Remember(Path.GetDirectoryName(box.FileName));
				}
				else chosen = "false";
			}
		}
		catch (Exception error) when (error is COMException || error is NotImplementedException || error is ArgumentException || error is InvalidOperationException || error is IOException || error is UnauthorizedAccessException)
		{
			// The page asks the browser for its own window then.
			Program.Log($"No window to save in: {error}");
			chosen = "null";
			files.Clear();
		}
		string answer = $"{{\"saves\":{wish.id},\"chosen\":{chosen},\"made\":{(isNew ? "true" : "false")}}}";
		if (files.Count > 0) core.PostWebMessageAsJson(answer, files);
		else core.PostWebMessageAsJson(answer);
	}

	/// <summary>The one from last time, and the videos of the person the first time.</summary>
	static string FolderNow()
	{
		try
		{
			string last = File.ReadAllText(LastFolder).Trim();
			if (Directory.Exists(last)) return last;
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			// The first time.
		}
		return Environment.GetFolderPath(Environment.SpecialFolder.MyVideos);
	}

	static void Remember(string folder)
	{
		try
		{
			File.WriteAllText(LastFolder, folder);
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			Program.Log($"The folder was not remembered: {error.Message}");
		}
	}
}
