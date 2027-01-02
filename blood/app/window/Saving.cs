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
	/// <summary>How far each is, since when, and whether the log has that it stands still.</summary>
	readonly Dictionary<CoreWebView2DownloadOperation, (long Bytes, DateTime Since, bool IsTold)> far = new Dictionary<CoreWebView2DownloadOperation, (long, DateTime, bool)>();
	readonly Timer look = new Timer { Interval = 1000 };
	CoreWebView2Environment environment;

	/// <summary>Those that did not come, in words for the person, until they are told.</summary>
	readonly List<(DateTime When, string Words)> failed = new List<(DateTime, string)>();
	/// <summary>Who closes the window so soon after one failed has not seen it in the browser's own list.</summary>
	static readonly TimeSpan Just = TimeSpan.FromSeconds(30);

	public bool HasFailed => failed.Count > 0;
	public void ForgetOld() => failed.RemoveAll(one => DateTime.UtcNow - one.When > Just);
	public string TakeFailed()
	{
		string words = string.Join("\n", failed.Select(one => one.Words));
		failed.Clear();
		return words;
	}
	/// <summary>Whether one is on its way. Each is looked at: the word that one is done does not always come.</summary>
	public bool IsGoing
	{
		get
		{
			foreach (CoreWebView2DownloadOperation one in going.ToArray()) Changed(one);
			return going.Count > 0;
		}
	}

	static string LastFolder => Path.Combine(Program.Data, "window-saved-in.txt");

	public Saving(Form window, Func<string, bool> isOurs)
	{
		this.window = window;
		this.isOurs = isOurs;
		look.Tick += (_, __) => Look();
	}

	public async Task Serve(CoreWebView2 core, CoreWebView2Environment environment)
	{
		this.environment = environment;
		going.Clear();
		far.Clear();
		core.DownloadStarting += Begins;
		core.WebMessageReceived += Asked;
		await core.AddScriptToExecuteOnDocumentCreatedAsync(Can);
	}

	void Begins(object from, CoreWebView2DownloadStartingEventArgs e)
	{
		CoreWebView2DownloadOperation one = e.DownloadOperation;
		going.Add(one);
		far[one] = (-1, DateTime.UtcNow, false);
		look.Start();
		Program.Log($"Download to {one.ResultFilePath} begins, {one.TotalBytesToReceive} bytes");
		one.StateChanged += (_, __) => Changed(one);
		Changed(one);
		// The page held the window until now.
		((CoreWebView2)from).PostWebMessageAsString("download begins");
	}

	/// <summary>Says in the log of one that stands still how far it came.</summary>
	void Look()
	{
		if (!IsGoing) look.Stop();
		foreach (CoreWebView2DownloadOperation one in going)
		{
			(long bytes, DateTime since, bool isTold) = far[one];
			if (one.BytesReceived != bytes) far[one] = (one.BytesReceived, DateTime.UtcNow, false);
			else if (!isTold && DateTime.UtcNow - since > TimeSpan.FromSeconds(5))
			{
				far[one] = (bytes, since, true);
				Program.Log($"Download to {one.ResultFilePath} stands still at {bytes} of {one.TotalBytesToReceive} bytes");
			}
		}
	}

	void Changed(CoreWebView2DownloadOperation one)
	{
		if (one.State == CoreWebView2DownloadState.InProgress || !going.Remove(one)) return;
		far.Remove(one);
		Program.Log($"Download to {one.ResultFilePath}: {one.State}{(one.State == CoreWebView2DownloadState.Interrupted ? $", {one.InterruptReason}" : "")}");
		if (one.State != CoreWebView2DownloadState.Interrupted || one.InterruptReason == CoreWebView2DownloadInterruptReason.UserCanceled) return;
		string name = Path.GetFileName(one.ResultFilePath);
		string why = one.InterruptReason == CoreWebView2DownloadInterruptReason.FileNoSpace ? Program.Say(" There is no room on the disk.", " Tidak ada ruang di disk.") : "";
		failed.Add((DateTime.UtcNow, Program.Say($"{name} was not saved.{why}", $"{name} tidak tersimpan.{why}")));
	}

	[DataContract]
	sealed class Wish
	{
		[DataMember] public string ask = "";
		[DataMember] public int id = 0;
		[DataMember] public string name = "";
		[DataMember] public string ending = "";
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
					// The page finds an empty file there, as the browser's own window leaves one.
					if (!File.Exists(box.FileName)) File.Create(box.FileName).Dispose();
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
		string answer = $"{{\"saves\":{wish.id},\"chosen\":{chosen}}}";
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
