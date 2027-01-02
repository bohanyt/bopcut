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
	const string Can = "window.bopcutWindow = { saves: true, writes: true };";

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

	/// <summary>
	/// A file an export goes to: when this window made it, empty, whether what lies beside it, where the browser writes until the
	/// film is whole, is this export's, and since when it is known here, in ticks. In this window also what the page calls it, and the film from
	/// before whose place it takes.
	/// </summary>
	sealed class Begun
	{
		public long Made, Since = DateTime.UtcNow.Ticks;
		public bool IsAlone;
		public string Path;
		public int Key;
		public string Before;
		public Task Cleaning = Task.CompletedTask;
	}
	/// <summary>The rest of an export on a disk that never comes back is forgotten after a month.</summary>
	const long Longest = 30 * TimeSpan.TicksPerDay;
	static string BegunList => Path.Combine(Program.Data, "window-exports.txt");
	/// <summary>Other threads take from it: it is locked for a moment each time, never while a disk is waited for.</summary>
	readonly List<Begun> begun = new List<Begun>();
	int lastKey;

	static string LastFolder => Path.Combine(Program.Data, "window-saved-in.txt");

	public Saving(Form window, Func<string, bool> isOurs)
	{
		this.window = window;
		this.isOurs = isOurs;
		look.Tick += (_, __) => Look();
		// What an end without a word left.
		try
		{
			foreach (string[] said in File.ReadAllLines(BegunList).Select((line) => line.Split('|')).Where((said) => said.Length >= 3))
				if (long.TryParse(said[0], out long made)) begun.Add(new Begun { Made = made, IsAlone = said[1] == "1", Path = said[2], Since = said.Length > 3 && long.TryParse(said[3], out long since) ? since : DateTime.UtcNow.Ticks });
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			// There is none.
		}
		_ = Clean();
	}

	/// <summary>
	/// Takes away what exports left that were cut off. Called when no page is there that could still write one. The window does not
	/// wait for it, and no file for another: a folder of the network that is away takes half a minute to say so.
	/// </summary>
	public Task Clean()
	{
		Begun[] those;
		lock (begun) those = begun.ToArray();
		foreach (Begun one in those)
			if (one.Cleaning.IsCompleted) one.Cleaning = Task.Run(() => Clean(one));
		return Task.WhenAll(those.Select((one) => one.Cleaning));
	}

	void Clean(Begun one)
	{
		bool isOver = true;
		try
		{
			// A stick that is not plugged in, or a folder of the network that is away, may be there the next time.
			if (IsAway(one)) isOver = false;
			else if (IsKnown(one))
			{
				if (one.IsAlone) File.Delete(Beside(one.Path));
				if (IsLeft(one))
				{
					File.Delete(one.Path);
					Program.Log($"An export did not end, and its empty file went: {one.Path}");
				}
			}
		}
		catch (DirectoryNotFoundException)
		{
			// Its folder is gone, and it too.
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			Program.Log($"What an export left stays for now: {error.Message}");
			isOver = false;
		}
		catch (Exception error)
		{
			Program.Log($"A line of {BegunList} says nothing: {error.Message}");
		}
		if (isOver || DateTime.UtcNow.Ticks - one.Since > Longest) Forget(one);
	}

	static bool IsAway(Begun one) => Path.IsPathRooted(one.Path) && !Directory.Exists(Path.GetPathRoot(one.Path));

	/// <summary>Whether its empty file is still there. Throws where nobody can say: File.Exists answers no then.</summary>
	static bool IsLeft(Begun one)
	{
		if (IsFree(one.Path)) return false;
		var file = new FileInfo(one.Path);
		return file.Length == 0 && file.CreationTimeUtc.Ticks == one.Made;
	}

	/// <summary>Whether nothing has this name. Throws where nobody can say.</summary>
	static bool IsFree(string path)
	{
		try
		{
			File.GetAttributes(path);
			return false;
		}
		catch (FileNotFoundException)
		{
			return true;
		}
	}

	bool IsKnown(Begun one)
	{
		lock (begun) return begun.Contains(one);
	}

	void Forget(Begun one)
	{
		lock (begun)
			if (begun.Remove(one)) KeepBegun();
	}

	static string Beside(string path) => $"{path}.crswap";

	void KeepBegun()
	{
		try
		{
			if (begun.Count == 0) File.Delete(BegunList);
			else File.WriteAllLines(BegunList, begun.Select((one) => $"{one.Made}|{(one.IsAlone ? 1 : 0)}|{one.Path}|{one.Since}"));
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			Program.Log($"The exports were not written down: {error.Message}");
		}
	}

	/// <summary>
	/// The page finds an empty file there, as the browser's own window leaves one. Over a film from before it writes to one beside
	/// it: that film may be open in a player, which only shows when the new one is whole and would take its place. An older page,
	/// which does not say when that is (`tells`), gets the film from before itself.
	/// </summary>
	Begun Ready(string chosen, bool tells)
	{
		string path = chosen;
		bool isMade = Makes(path);
		for (int n = 2; !isMade && tells; n++)
		{
			path = Path.Combine(Path.GetDirectoryName(chosen), $"{Path.GetFileNameWithoutExtension(chosen)} ({n}){Path.GetExtension(chosen)}");
			isMade = Makes(path);
		}
		var one = new Begun { Made = isMade ? File.GetCreationTimeUtc(path).Ticks : 0, IsAlone = !tells && !File.Exists(Beside(path)), Path = path, Before = path == chosen ? null : chosen, Key = ++lastKey };
		lock (begun)
		{
			begun.RemoveAll((other) => string.Equals(other.Path, path, StringComparison.OrdinalIgnoreCase));
			begun.Add(one);
			KeepBegun();
		}
		return one;
	}

	/// <summary>Makes an empty file. False when something has that name already, which is never touched, whoever made it and when.</summary>
	static bool Makes(string path)
	{
		try
		{
			new FileStream(path, FileMode.CreateNew).Dispose();
			return true;
		}
		// What Windows answers then: ERROR_FILE_EXISTS and ERROR_ALREADY_EXISTS.
		catch (IOException error) when ((error.HResult & 0xffff) == 80 || (error.HResult & 0xffff) == 183)
		{
			return false;
		}
		catch (UnauthorizedAccessException) when (Directory.Exists(path))
		{
			return false;
		}
	}

	/// <summary>Posts an answer to the page, with the handle of the file at `path` when there is one. False when it did not go.</summary>
	bool Tell(CoreWebView2 core, string answer, string path = null)
	{
		try
		{
			if (path == null) core.PostWebMessageAsJson(answer);
			else core.PostWebMessageAsJson(answer, new List<object> { environment.CreateWebFileSystemFileHandle(path, CoreWebView2FileSystemHandlePermission.ReadWrite) });
			return true;
		}
		catch (Exception error) when (error is COMException || error is NotImplementedException || error is ArgumentException || error is InvalidOperationException)
		{
			Program.Log($"The page was not told {answer}: {error.Message}");
			return false;
		}
	}

	/// <summary>
	/// The page is about to write: from now on what comes beside the file is this export's. Until then another program may have
	/// begun at the same name, as an export can wait for long.
	/// </summary>
	async void Writes(CoreWebView2 core, Wish wish)
	{
		Begun one;
		lock (begun) one = begun.Find((other) => other.Key == wish.key);
		if (one != null)
			await Task.Run(() =>
			{
				bool isAlone = false;
				try
				{
					isAlone = IsFree(Beside(one.Path));
				}
				catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
				{
					Program.Log($"Nobody can say what lies beside {one.Path}: {error.Message}");
				}
				lock (begun)
				{
					one.IsAlone = isAlone;
					KeepBegun();
				}
			});
		Tell(core, $"{{\"writes\":{wish.key}}}");
	}

	/// <summary>An export came to nothing. The page took its empty file away, if it could: on a disk that is gone it could not.</summary>
	void LetGo(Begun one)
	{
		bool stays = false;
		try
		{
			stays = IsAway(one) || IsLeft(one);
		}
		catch (DirectoryNotFoundException)
		{
			// Its folder is gone, and it too.
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			stays = true;
		}
		if (!stays) Forget(one);
		else
			lock (begun) KeepBegun();
	}

	/// <summary>The page writes to it no more, so nothing beside it is this window's. A whole film takes the place of the one from before.</summary>
	async void Over(CoreWebView2 core, Wish wish)
	{
		Begun one;
		lock (begun) one = begun.Find((other) => other.Key == wish.key);
		if (one != null) one.IsAlone = false;
		if (!wish.whole)
		{
			if (one != null) await Task.Run(() => LetGo(one));
			return;
		}
		if (one != null) Forget(one);
		bool isIn = false;
		// Who only looks at it, as a virus scanner does, lets go of it in a moment.
		for (int tries = 0; one?.Before != null && !isIn && tries < 10; tries++)
		{
			if (tries > 0) await Task.Delay(200);
			isIn = await Task.Run(() => Native.Replace(one.Path, one.Before));
		}
		if (one?.Before != null && !isIn) Program.Log($"The film stays at {one.Path}: {one.Before} is open in a program");
		string stays = one?.Before == null || isIn ? "" : Path.GetFileName(one.Before);
		string answer = $"{{\"over\":{wish.key},\"stays\":\"{stays}\",\"at\":\"{(isIn ? Path.GetFileName(one.Before) : "")}\"}}";
		// Without the file the page still knows that it is over, and how the film is called.
		if (!isIn || !Tell(core, answer, one.Before)) Tell(core, answer);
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
		[DataMember] public string lang = "";
		[DataMember] public int key = 0;
		[DataMember] public bool whole = false;
		/// <summary>The page says `writes` before it writes and `over` after it.</summary>
		[DataMember] public bool tells = false;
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
		if (wish?.ask == "writes") Writes((CoreWebView2)from, wish);
		if (wish?.ask == "over") Over((CoreWebView2)from, wish);
		if (wish?.ask == "save") window.BeginInvoke((Action)(() => Choose((CoreWebView2)from, wish)));
	}

	void Choose(CoreWebView2 core, Wish wish)
	{
		string chosen = "null";
		Begun one = null;
		Program.Speak(wish.lang);
		try
		{
			string ending = new string((wish.ending ?? "").Where(char.IsLetterOrDigit).ToArray());
			string name = string.Concat((wish.name ?? "").Split(Path.GetInvalidFileNameChars()));
			using (var box = new SaveFileDialog
			{
				Title = Program.Say("Save the export", "Simpan hasil export"),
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
					one = Ready(box.FileName, wish.tells);
					Remember(Path.GetDirectoryName(box.FileName));
				}
				else chosen = "false";
			}
		}
		catch (Exception error) when (error is COMException || error is NotImplementedException || error is ArgumentException || error is InvalidOperationException || error is IOException || error is UnauthorizedAccessException)
		{
			// The page asks the browser for its own window then.
			Program.Log($"No window to save in: {error}");
		}
		string Answer(string what, int key) => $"{{\"saves\":{wish.id},\"chosen\":{what},\"key\":{key}}}";
		if (one == null || !Tell(core, Answer("true", one.Key), one.Path)) Tell(core, Answer(chosen, 0));
	}

	/// <summary>The one from last time, and the videos of the person the first time.</summary>
	static string FolderNow()
	{
		try
		{
			string last = File.ReadAllText(LastFolder).Trim();
			// One of the network that is away would keep the window for half a minute.
			Task<bool> isThere = Task.Run(() => Directory.Exists(last));
			if (isThere.Wait(1000) && isThere.Result) return last;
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
