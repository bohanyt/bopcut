// Where a file lies that the person dropped on the page or chose: a browser does not tell its page. The editor keeps it beside what
// it made of the file, so that it can be made again (web/in-window.js, `fileAt`).
using System;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

static class Where
{
	const string Can = "window.bopcutWindow = { ...window.bopcutWindow, finds: true };";
	const string Begin = "{\"ask\":\"where\",\"id\":";

	public static async Task Serve(CoreWebView2 core, Func<string, bool> isOurs)
	{
		core.WebMessageReceived += (from, e) =>
		{
			if (!isOurs(e.Source)) return;
			string said = e.WebMessageAsJson;
			if (!said.StartsWith(Begin, StringComparison.Ordinal) || !int.TryParse(new string(said.Substring(Begin.Length).TakeWhile(char.IsDigit).ToArray()), out int id)) return;
			string path = "";
			try
			{
				path = e.AdditionalObjects.OfType<CoreWebView2File>().FirstOrDefault()?.Path ?? "";
			}
			catch (Exception error) when (error is COMException || error is NotImplementedException || error is InvalidCastException)
			{
				Program.Log($"Where a file lies is not known: {error.Message}");
			}
			core.PostWebMessageAsJson($"{{\"where\":{id},\"path\":\"{path.Replace("\\", "\\\\").Replace("\"", "")}\"}}");
		};
		await core.AddScriptToExecuteOnDocumentCreatedAsync(Can);
	}
}
