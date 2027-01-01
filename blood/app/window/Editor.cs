// The editor itself: app\start.js --here in a console that nobody sees. It stays there over an update, and ends with the
// window. One that runs already with the same projects is used as it is, and not ended.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

sealed class Editor : IDisposable
{
	/// <summary>It answers at this address. Said again after an update.</summary>
	public event Action<string> Up;
	/// <summary>It ended by itself: why, and whether it had been up.</summary>
	public event Action<string, bool> Down;

	/// <summary>So long may it take to end, in milliseconds. Every step is on the disk before that.</summary>
	const int Patience = 6000;
	static readonly Regex Says = new Regex(@"(The editor is|It runs already) at (http://127\.0\.0\.1:\d+)/");

	readonly Queue<string> last = new Queue<string>();
	Job job;
	Process child;
	bool isOther, wasUp, isEnding;

	/// <summary>Whether it runs, as far as anybody knows.</summary>
	public bool IsAlive => child != null && (isOther || !child.HasExited);

	public void Start()
	{
		last.Clear();
		isOther = wasUp = false;
		job?.Dispose();
		job = new Job();
		string data = Program.Named == null ? "" : $" --data {Program.Quoted(Program.Named)}";
		var how = new ProcessStartInfo(Program.Node, $"\"{Program.Starter}\" --here{data}")
		{
			UseShellExecute = false,
			CreateNoWindow = true,
			RedirectStandardInput = true,
			RedirectStandardOutput = true,
			RedirectStandardError = true,
			StandardOutputEncoding = Encoding.UTF8,
			StandardErrorEncoding = Encoding.UTF8,
			// Not the program's own folder: an update could not move it.
			WorkingDirectory = Program.Data,
		};
		how.EnvironmentVariables["BROWSER"] = "none";
		foreach (string name in new[] { "BOPCUT_NEXT_STAYS", "BOPCUT_NEXT_WATCHED", "BOPCUT_NEXT_AGAIN" }) how.EnvironmentVariables.Remove(name);
		var mine = new Process { StartInfo = how, EnableRaisingEvents = true };
		child = mine;
		mine.OutputDataReceived += (_, e) => Heard(mine, e.Data);
		mine.ErrorDataReceived += (_, e) => Heard(mine, e.Data);
		mine.Exited += (_, __) => Ended(mine);
		mine.Start();
		job.Add(mine);
		Native.NoSlowing(mine.Handle);
		mine.BeginOutputReadLine();
		mine.BeginErrorReadLine();
	}

	void Heard(Process from, string line)
	{
		if (line == null || from != child) return;
		lock (last)
		{
			last.Enqueue(line);
			if (last.Count > 40) last.Dequeue();
		}
		Match found = Says.Match(line);
		if (!found.Success) return;
		isOther = found.Groups[1].Value == "It runs already";
		wasUp = true;
		Up?.Invoke(found.Groups[2].Value);
		if (isOther) Watch(from, found.Groups[2].Value);
	}

	/// <summary>Nobody tells when the one that ran already ends: it is asked, and then one of the window's own takes its place.</summary>
	async void Watch(Process from, string address)
	{
		for (int missed = 0; missed < 2;)
		{
			await Task.Delay(3000).ConfigureAwait(false);
			if (from != child || isEnding) return;
			missed = await Task.Run(() => Answers(address)).ConfigureAwait(false) ? 0 : missed + 1;
		}
		Down?.Invoke("", true);
	}

	static bool Answers(string address)
	{
		try
		{
			var ask = WebRequest.CreateHttp($"{address}/alive");
			ask.Timeout = ask.ReadWriteTimeout = 2000;
			ask.Proxy = null;
			using (ask.GetResponse()) return true;
		}
		catch (Exception error) when (error is WebException || error is IOException)
		{
			return false;
		}
	}

	void Ended(Process from)
	{
		// What it said last may still be on its way.
		Thread.Sleep(300);
		if (from != child || isEnding || isOther) return;
		string[] lines;
		lock (last) lines = last.ToArray();
		string why = lines.LastOrDefault((line) => Regex.IsMatch(line, @"^\w*Error: ")) ?? lines.LastOrDefault((line) => line.Trim() != "") ?? "";
		Down?.Invoke(Regex.Replace(why, @"^\w*Error: ", ""), wasUp);
	}

	/// <summary>Ends the one that was started here, and waits for it.</summary>
	public void Stop()
	{
		isEnding = true;
		if (child != null && !isOther)
		{
			try
			{
				if (!child.HasExited && Native.Interrupt(child.Id)) child.WaitForExit(Patience);
			}
			catch (Exception error) when (error is InvalidOperationException || error is System.ComponentModel.Win32Exception)
			{
				Program.Log($"The editor was ended hard: {error.Message}");
			}
		}
		job?.Dispose();
		job = null;
	}

	public void Dispose() => Stop();
}
