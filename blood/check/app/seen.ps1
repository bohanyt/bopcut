# [Seen]::Now(): every window a person can see, with its program, as "program | title". One that is minimized to the
# taskbar says so.
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Seen {
	delegate bool Each(IntPtr window, IntPtr more);
	[DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
	[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
	[DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
	public static string[] Now() {
		List<string> all = new List<string>();
		EnumWindows(delegate(IntPtr window, IntPtr more) {
			if (!IsWindowVisible(window)) return true;
			uint process;
			GetWindowThreadProcessId(window, out process);
			string name = "?";
			try { name = System.Diagnostics.Process.GetProcessById((int)process).ProcessName; } catch { }
			StringBuilder title = new StringBuilder(200);
			GetWindowText(window, title, 200);
			all.Add(name + " | " + title + (IsIconic(window) ? " (minimized)" : ""));
			return true;
		}, IntPtr.Zero);
		return all.ToArray();
	}
}
"@
