// Where the window was, and the full screen of the preview.
using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Windows.Forms;

sealed class Place
{
	static string Kept => Path.Combine(Program.Data, "window-place.txt");

	/// <summary>How it was before the preview took the whole screen, or null.</summary>
	(Rectangle bounds, FormWindowState state)? before;

	/// <summary>Puts it where it was, when that is on a screen, and else in the middle of the first one.</summary>
	public void Restore(Form window)
	{
		window.StartPosition = FormStartPosition.Manual;
		Rectangle room = Screen.PrimaryScreen.WorkingArea;
		var usual = new Size(Math.Min(room.Width, Math.Max(1280, room.Width * 4 / 5)), Math.Min(room.Height, Math.Max(800, room.Height * 4 / 5)));
		var bounds = new Rectangle(room.X + (room.Width - usual.Width) / 2, room.Y + (room.Height - usual.Height) / 2, usual.Width, usual.Height);
		bool isLarge = false;
		try
		{
			int[] said = File.ReadAllText(Kept).Split(' ').Select(int.Parse).ToArray();
			var was = new Rectangle(said[0], said[1], said[2], said[3]);
			isLarge = said[4] == 1;
			if (CanBeHeld(was)) bounds = was;
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException || error is FormatException || error is OverflowException || error is IndexOutOfRangeException)
		{
			// The first time, or a file that says nothing.
		}
		window.Bounds = bounds;
		if (isLarge) window.WindowState = FormWindowState.Maximized;
	}

	/// <summary>Whether enough of the title bar is on a screen to take hold of it.</summary>
	static bool CanBeHeld(Rectangle bounds)
	{
		if (bounds.Width < 200 || bounds.Height < 150) return false;
		var bar = new Rectangle(bounds.X, bounds.Y, bounds.Width, 32);
		return Screen.AllScreens.Any((screen) =>
		{
			Rectangle seen = Rectangle.Intersect(screen.WorkingArea, bar);
			return seen.Width >= 120 && seen.Height >= 16;
		});
	}

	public void Keep(Form window)
	{
		FormWindowState state = before?.state ?? window.WindowState;
		Rectangle bounds = before?.bounds ?? (window.WindowState == FormWindowState.Normal ? window.Bounds : window.RestoreBounds);
		try
		{
			File.WriteAllText(Kept, $"{bounds.X} {bounds.Y} {bounds.Width} {bounds.Height} {(state == FormWindowState.Maximized ? 1 : 0)}");
		}
		catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
		{
			Program.Log($"The place of the window was not kept: {error.Message}");
		}
	}

	/// <summary>The preview takes the whole screen, or gives it back.</summary>
	public void Full(Form window, bool isFull)
	{
		if (isFull == before.HasValue) return;
		if (isFull)
		{
			before = (window.WindowState == FormWindowState.Normal ? window.Bounds : window.RestoreBounds, window.WindowState);
			Rectangle screen = Screen.FromControl(window).Bounds;
			window.WindowState = FormWindowState.Normal;
			window.FormBorderStyle = FormBorderStyle.None;
			window.Bounds = screen;
			return;
		}
		(Rectangle bounds, FormWindowState state) = before.Value;
		before = null;
		window.FormBorderStyle = FormBorderStyle.Sizable;
		window.Bounds = bounds;
		window.WindowState = state;
	}
}
