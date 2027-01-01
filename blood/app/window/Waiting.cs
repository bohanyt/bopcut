// What the window shows until the page is there: the sign and one word, or what went wrong.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Windows.Forms;

sealed class Waiting : Panel
{
	public event Action Again;

	static readonly Color Ink = Color.FromArgb(0xde, 0xde, 0xde), Quiet = Color.FromArgb(0x8a, 0x8a, 0x8a), Soft = Color.FromArgb(0x24, 0x24, 0x24);
	readonly Font large = new Font("Segoe UI Semibold", 12f), plain = new Font("Segoe UI", 9.75f);
	readonly Button again, log;
	readonly Bitmap sign;
	string title = Program.Say("Opening", "Membuka"), why = "";

	public Waiting()
	{
		DoubleBuffered = true;
		ResizeRedraw = true;
		BackColor = MainWindow.Ground;
		try
		{
			using (var icon = new Icon(Path.Combine(Program.Home, "app", "bopcut.ico"), 256, 256)) sign = icon.ToBitmap();
		}
		catch (Exception error) when (error is IOException || error is ArgumentException)
		{
			Program.Log($"No sign: {error.Message}");
		}
		again = Made(Program.Say("Try again", "Coba lagi"), () => Again?.Invoke());
		log = Made(Program.Say("Open the log", "Buka catatan"), OpenLog);
	}

	Button Made(string text, Action does)
	{
		var button = new Button { Text = text, Font = plain, ForeColor = Ink, BackColor = Soft, FlatStyle = FlatStyle.Flat, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(10, 4, 10, 4), Visible = false };
		button.FlatAppearance.BorderSize = 0;
		button.Click += (_, __) => does();
		Controls.Add(button);
		return button;
	}

	static void OpenLog()
	{
		foreach (string name in new[] { "log.txt", "window-log.txt" })
		{
			string path = Path.Combine(Program.Data, name);
			if (!File.Exists(path)) continue;
			Process.Start("notepad.exe", $"\"{path}\"");
			return;
		}
	}

	public void Wait() => Show(Program.Say("Opening", "Membuka"), "", false);

	public void Trouble(string what, string reason) => Show(what, reason, true);

	void Show(string what, string reason, bool isTrouble)
	{
		title = what;
		why = reason;
		again.Visible = log.Visible = isTrouble;
		PerformLayout();
		Invalidate();
		if (isTrouble) again.Focus();
	}

	float Scale1 => DeviceDpi / 96f;
	int Middle => Height / 2 - (int)(40 * Scale1);

	protected override void OnLayout(LayoutEventArgs e)
	{
		base.OnLayout(e);
		if (again == null || log == null) return;
		int gap = (int)(8 * Scale1);
		int y = Middle + (int)(170 * Scale1);
		again.Location = new Point((Width - again.Width - gap - log.Width) / 2, y);
		log.Location = new Point(again.Right + gap, y);
	}

	protected override void OnPaint(PaintEventArgs e)
	{
		base.OnPaint(e);
		int side = (int)(72 * Scale1);
		if (sign != null)
		{
			e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
			e.Graphics.DrawImage(sign, new Rectangle((Width - side) / 2, Middle - side / 2, side, side));
		}
		const TextFormatFlags How = TextFormatFlags.HorizontalCenter | TextFormatFlags.Top | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix;
		int wide = Math.Min(Width - 40, (int)(560 * Scale1));
		var box = new Rectangle((Width - wide) / 2, Middle + side / 2 + (int)(16 * Scale1), wide, (int)(30 * Scale1));
		bool isTrouble = again.Visible;
		TextRenderer.DrawText(e.Graphics, title, isTrouble ? large : plain, box, isTrouble ? Ink : Quiet, How);
		if (why != "") TextRenderer.DrawText(e.Graphics, why, plain, new Rectangle(box.X, box.Bottom + (int)(4 * Scale1), wide, (int)(80 * Scale1)), Quiet, How | TextFormatFlags.EndEllipsis);
	}
}
