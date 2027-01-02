// What Windows has and .NET does not say.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;

static class Native
{
	public static readonly IntPtr Everybody = new IntPtr(0xffff);

	[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern uint RegisterWindowMessage(string name);
	[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr a, IntPtr b);
	[DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int process);
	[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
	[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
	public const int Restore = 9;
	[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string name);
	[DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr window);

	[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool MoveFileEx(string from, string to, uint how);
	/// <summary>Puts a file in the place of another in one go. False when that one is open in a program: both stay then.</summary>
	public static bool Replace(string from, string to) => MoveFileEx(from, to, 1);

	[DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int what, ref int value, int size);
	const int DarkOfOld = 19, Dark = 20, Caption = 35;

	/// <summary>The title bar as dark as the editor. Before Windows 11 it is Windows' own dark.</summary>
	public static void DarkTitle(IntPtr window, Color color)
	{
		int yes = 1;
		if (DwmSetWindowAttribute(window, Dark, ref yes, 4) != 0) DwmSetWindowAttribute(window, DarkOfOld, ref yes, 4);
		int bar = ColorTranslator.ToWin32(color);
		DwmSetWindowAttribute(window, Caption, ref bar, 4);
	}

	[DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint rights, bool inherit, int process);
	[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
	[StructLayout(LayoutKind.Sequential)] struct Throttling { public uint Version, Control, State; }
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool SetProcessInformation(IntPtr process, int what, ref Throttling value, int size);
	const int PowerThrottling = 4;
	const uint ExecutionSpeed = 1, IgnoreTimers = 4, SetInformation = 0x0200;

	/// <summary>Windows gives a program behind another window slow cores and late clocks: not this one, an export goes on there.</summary>
	public static void NoSlowing(IntPtr process)
	{
		var how = new Throttling { Version = 1, Control = ExecutionSpeed | IgnoreTimers, State = 0 };
		// Windows 10 does not know the one about clocks.
		if (SetProcessInformation(process, PowerThrottling, ref how, Marshal.SizeOf(how))) return;
		how.Control = ExecutionSpeed;
		SetProcessInformation(process, PowerThrottling, ref how, Marshal.SizeOf(how));
	}

	public static void NoSlowing(int id)
	{
		IntPtr process = OpenProcess(SetInformation, false, id);
		if (process == IntPtr.Zero) return;
		NoSlowing(process);
		CloseHandle(process);
	}

	[DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(int process);
	[DllImport("kernel32.dll")] static extern bool FreeConsole();
	[DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool GenerateConsoleCtrlEvent(uint what, uint group);

	/// <summary>Ctrl+C in the console of a program, which nobody sees: it ends as it would there.</summary>
	public static bool Interrupt(int process)
	{
		if (!AttachConsole(process)) return false;
		try
		{
			SetConsoleCtrlHandler(IntPtr.Zero, true);
			return GenerateConsoleCtrlEvent(0, 0);
		}
		finally
		{
			FreeConsole();
		}
	}
}

/// <summary>What is in it ends with this program, however that ends.</summary>
sealed class Job : IDisposable
{
	[StructLayout(LayoutKind.Sequential)]
	struct Basic
	{
		public long PerProcessTime, PerJobTime;
		public uint Flags;
		public UIntPtr Smallest, Largest;
		public uint Most;
		public UIntPtr Affinity;
		public uint Priority, Scheduling;
	}
	[StructLayout(LayoutKind.Sequential)]
	struct Extended
	{
		public Basic Basic;
		public ulong Reads, Writes, Others, ReadBytes, WrittenBytes, OtherBytes;
		public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
	}
	[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr security, string name);
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, ref Extended value, int size);
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
	[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

	IntPtr handle = CreateJobObject(IntPtr.Zero, null);

	public Job()
	{
		var how = new Extended();
		// The end of the job is the end of what is in it.
		how.Basic.Flags = 0x2000;
		if (!SetInformationJobObject(handle, 9, ref how, Marshal.SizeOf(how))) Program.Log($"No job: {Marshal.GetLastWin32Error()}");
	}

	public void Add(Process process)
	{
		if (!AssignProcessToJobObject(handle, process.Handle)) Program.Log($"The editor is not in the job: {Marshal.GetLastWin32Error()}");
	}

	public void Dispose()
	{
		if (handle != IntPtr.Zero) CloseHandle(handle);
		handle = IntPtr.Zero;
	}
}
