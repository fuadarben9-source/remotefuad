using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

/// <summary>
/// FarDesk Engine
/// Menangkap layar dan menyuntikkan event mouse/keyboard di Windows.
/// Komunikasi baris perintah lewat stdin/stdout:
///   START fps maxWidth quality | STOP
///   MOVE x y | BTN left|right|middle down|up [x y] | WHEEL delta
///   KEY vk down|up | UNI codepoint down|up | TEXT base64 | RELEASEALL
///   PING | EXIT
/// Keluaran: READY, PONG, INFO w h cw ch, FRAME:base64
/// </summary>
internal static class Program
{
    private static readonly object OutputLock = new object();
    private static readonly int InputSize = Marshal.SizeOf(typeof(INPUT));

    private static volatile bool _running;
    private static volatile bool _exiting;
    private static volatile int _fps = 12;
    private static volatile int _maxWidth = 1600;
    private static volatile int _quality = 60;
    private static volatile int _screenWidth = 1280;
    private static volatile int _screenHeight = 720;
    private static volatile int _captureWidth = 1280;
    private static volatile int _captureHeight = 720;

    private static ImageCodecInfo _jpegCodec;
    private static EncoderParameters _encoderParams;

    // ----------------------------------------------------------------
    // Masuk
    // ----------------------------------------------------------------

    private static void Main()
    {
        try { Console.InputEncoding = new UTF8Encoding(false); } catch { }
        try { Console.OutputEncoding = new UTF8Encoding(false); } catch { }

        EnableDpiAwareness();

        try
        {
            Rectangle bounds = Screen.PrimaryScreen.Bounds;
            _screenWidth = bounds.Width;
            _screenHeight = bounds.Height;
        }
        catch
        {
            // nilai default dipakai
        }

        UpdateCaptureSize();

        _jpegCodec = FindJpegCodec();
        _encoderParams = new EncoderParameters(1);
        _encoderParams.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 60L);

        Thread captureThread = new Thread(CaptureLoop);
        captureThread.IsBackground = true;
        captureThread.Name = "fardesk-capture";
        captureThread.Priority = ThreadPriority.AboveNormal;
        captureThread.Start();

        WriteLine("READY");

        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            line = line.Trim();
            if (line.Length == 0) continue;
            if (line.Equals("EXIT", StringComparison.OrdinalIgnoreCase)) break;
            try
            {
                HandleCommand(line);
            }
            catch
            {
                // perintah rusak diabaikan
            }
        }

        _running = false;
        _exiting = true;
        Thread.Sleep(80);
    }

    // ----------------------------------------------------------------
    // Perintah
    // ----------------------------------------------------------------

    private static void HandleCommand(string line)
    {
        string[] parts = line.Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0) return;

        switch (parts[0].ToUpperInvariant())
        {
            case "START":
                if (parts.Length >= 4)
                {
                    _fps = Clamp(ParseInt(parts[1], 12), 1, 30);
                    _maxWidth = Clamp(ParseInt(parts[2], 1600), 320, 3840);
                    _quality = Clamp(ParseInt(parts[3], 60), 20, 95);
                }
                UpdateScreenSize();
                UpdateCaptureSize();
                _running = true;
                WriteInfo();
                break;

            case "STOP":
                _running = false;
                break;

            case "MOVE":
                if (parts.Length >= 3)
                {
                    MoveCursor(ParseInt(parts[1], 0), ParseInt(parts[2], 0));
                }
                break;

            case "BTN":
                if (parts.Length >= 3)
                {
                    if (parts.Length >= 5)
                    {
                        MoveCursor(ParseInt(parts[3], 0), ParseInt(parts[4], 0));
                    }
                    MouseButton(parts[1], IsDown(parts[2]));
                }
                break;

            case "WHEEL":
                if (parts.Length >= 2)
                {
                    MouseWheel(Clamp(ParseInt(parts[1], 0), -6000, 6000));
                }
                break;

            case "KEY":
                if (parts.Length >= 3)
                {
                    KeyVirtual(ParseInt(parts[1], 0), IsDown(parts[2]));
                }
                break;

            case "UNI":
                if (parts.Length >= 3)
                {
                    KeyUnicode(ParseInt(parts[1], 0), IsDown(parts[2]));
                }
                break;

            case "TEXT":
                if (parts.Length >= 2)
                {
                    string text = Encoding.UTF8.GetString(Convert.FromBase64String(parts[1]));
                    TypeText(text);
                }
                break;

            case "RELEASEALL":
                ReleaseAll();
                break;

            case "PING":
                WriteLine("PONG");
                break;

            case "SCREEN":
                UpdateScreenSize();
                UpdateCaptureSize();
                WriteInfo();
                break;
        }
    }

    private static bool IsDown(string value)
    {
        return string.Equals(value, "down", StringComparison.OrdinalIgnoreCase);
    }

    private static int ParseInt(string value, int fallback)
    {
        int result;
        if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out result))
        {
            return result;
        }
        return fallback;
    }

    private static int Clamp(int value, int min, int max)
    {
        if (value < min) return min;
        if (value > max) return max;
        return value;
    }

    // ----------------------------------------------------------------
    // Capture
    // ----------------------------------------------------------------

    private static void UpdateScreenSize()
    {
        try
        {
            Rectangle bounds = Screen.PrimaryScreen.Bounds;
            _screenWidth = bounds.Width;
            _screenHeight = bounds.Height;
        }
        catch
        {
            // abaikan
        }
    }

    private static void UpdateCaptureSize()
    {
        int sw = Math.Max(1, _screenWidth);
        int sh = Math.Max(1, _screenHeight);
        int maxWidth = _maxWidth;
        if (maxWidth > sw) maxWidth = sw;
        if (maxWidth < 320) maxWidth = 320;

        double scale = (double)maxWidth / sw;
        _captureWidth = Math.Max(2, (int)Math.Round(sw * scale));
        _captureHeight = Math.Max(2, (int)Math.Round(sh * scale));
    }

    private static ImageCodecInfo FindJpegCodec()
    {
        foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders())
        {
            if (codec.MimeType == "image/jpeg") return codec;
        }
        return null;
    }

    private static void CaptureLoop()
    {
        Bitmap full = null;
        Bitmap scaled = null;
        Graphics fullGfx = null;
        Graphics scaledGfx = null;
        MemoryStream stream = new MemoryStream();
        System.Diagnostics.Stopwatch clock = new System.Diagnostics.Stopwatch();
        long lastResolutionCheck = 0;

        while (!_exiting)
        {
            if (!_running)
            {
                Thread.Sleep(40);
                continue;
            }

            clock.Restart();

            try
            {
                long now = Environment.TickCount;
                if (lastResolutionCheck == 0 || now - lastResolutionCheck > 2000)
                {
                    lastResolutionCheck = now;
                    Rectangle bounds = Screen.PrimaryScreen.Bounds;
                    if (bounds.Width != _screenWidth || bounds.Height != _screenHeight)
                    {
                        _screenWidth = bounds.Width;
                        _screenHeight = bounds.Height;
                        UpdateCaptureSize();
                        WriteInfo();
                    }
                }

                int sw = Math.Max(1, _screenWidth);
                int sh = Math.Max(1, _screenHeight);
                int cw = Math.Max(2, _captureWidth);
                int ch = Math.Max(2, _captureHeight);

                if (full == null || full.Width != sw || full.Height != sh)
                {
                    if (fullGfx != null) fullGfx.Dispose();
                    if (full != null) full.Dispose();
                    full = new Bitmap(sw, sh, PixelFormat.Format24bppRgb);
                    fullGfx = Graphics.FromImage(full);
                }

                fullGfx.CopyFromScreen(0, 0, 0, 0, new Size(sw, sh), CopyPixelOperation.SourceCopy);

                Bitmap output = full;

                if (cw != sw || ch != sh)
                {
                    if (scaled == null || scaled.Width != cw || scaled.Height != ch)
                    {
                        if (scaledGfx != null) scaledGfx.Dispose();
                        if (scaled != null) scaled.Dispose();
                        scaled = new Bitmap(cw, ch, PixelFormat.Format24bppRgb);
                        scaledGfx = Graphics.FromImage(scaled);
                        scaledGfx.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
                        scaledGfx.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
                        scaledGfx.CompositingQuality = System.Drawing.Drawing2D.CompositingQuality.HighQuality;
                    }
                    scaledGfx.DrawImage(full, 0, 0, cw, ch);
                    output = scaled;
                }

                EncoderParameter previous = _encoderParams.Param[0];
                _encoderParams.Param[0] = new EncoderParameter(
                    System.Drawing.Imaging.Encoder.Quality, (long)_quality);
                if (previous != null) previous.Dispose();

                stream.SetLength(0);
                stream.Position = 0;

                if (_jpegCodec != null)
                {
                    output.Save(stream, _jpegCodec, _encoderParams);
                }
                else
                {
                    output.Save(stream, ImageFormat.Jpeg);
                }

                int length = (int)stream.Length;
                string base64 = Convert.ToBase64String(stream.GetBuffer(), 0, length);
                WriteLine("FRAME:" + base64);
            }
            catch
            {
                Thread.Sleep(150);
            }

            int target = 1000 / Math.Max(1, _fps);
            int elapsed = (int)clock.ElapsedMilliseconds;
            int sleep = target - elapsed;
            if (sleep > 0) Thread.Sleep(sleep);
        }

        try { if (fullGfx != null) fullGfx.Dispose(); } catch { }
        try { if (full != null) full.Dispose(); } catch { }
        try { if (scaledGfx != null) scaledGfx.Dispose(); } catch { }
        try { if (scaled != null) scaled.Dispose(); } catch { }
        try { stream.Dispose(); } catch { }
    }

    private static void WriteInfo()
    {
        WriteLine(string.Format(
            CultureInfo.InvariantCulture,
            "INFO {0} {1} {2} {3}",
            _screenWidth,
            _screenHeight,
            _captureWidth,
            _captureHeight));
    }

    private static void WriteLine(string text)
    {
        lock (OutputLock)
        {
            try
            {
                Console.Out.WriteLine(text);
                Console.Out.Flush();
            }
            catch
            {
                _exiting = true;
            }
        }
    }

    // ----------------------------------------------------------------
    // Input
    // ----------------------------------------------------------------

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    private static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct INPUTUNION
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public INPUTUNION u;
    }

    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_UNICODE = 0x0004;

    private const uint LEFTDOWN = 0x0002;
    private const uint LEFTUP = 0x0004;
    private const uint RIGHTDOWN = 0x0008;
    private const uint RIGHTUP = 0x0010;
    private const uint MIDDLEDOWN = 0x0020;
    private const uint MIDDLEUP = 0x0040;
    private const uint WHEEL = 0x0800;

    private static void EnableDpiAwareness()
    {
        try
        {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
            {
                SetProcessDPIAware();
            }
        }
        catch
        {
            try { SetProcessDPIAware(); } catch { }
        }
    }

    private static void MoveCursor(int x, int y)
    {
        int sw = Math.Max(1, _screenWidth);
        int sh = Math.Max(1, _screenHeight);
        if (x < 0) x = 0;
        if (y < 0) y = 0;
        if (x > sw - 1) x = sw - 1;
        if (y > sh - 1) y = sh - 1;
        SetCursorPos(x, y);
    }

    private static void MouseButton(string button, bool down)
    {
        uint flag;
        if (string.Equals(button, "right", StringComparison.OrdinalIgnoreCase))
        {
            flag = down ? RIGHTDOWN : RIGHTUP;
        }
        else if (string.Equals(button, "middle", StringComparison.OrdinalIgnoreCase))
        {
            flag = down ? MIDDLEDOWN : MIDDLEUP;
        }
        else
        {
            flag = down ? LEFTDOWN : LEFTUP;
        }
        mouse_event(flag, 0, 0, 0, UIntPtr.Zero);
    }

    private static void MouseWheel(int delta)
    {
        mouse_event(WHEEL, 0, 0, delta, UIntPtr.Zero);
    }

    private static void SendKeyboard(ushort vk, ushort scan, uint flags)
    {
        INPUT input = new INPUT();
        input.type = INPUT_KEYBOARD;
        input.u.ki.wVk = vk;
        input.u.ki.wScan = scan;
        input.u.ki.dwFlags = flags;
        input.u.ki.time = 0;
        input.u.ki.dwExtraInfo = IntPtr.Zero;

        INPUT[] inputs = new INPUT[] { input };
        SendInput(1, inputs, InputSize);
    }

    private static void KeyVirtual(int vk, bool down)
    {
        if (vk <= 0 || vk > 255) return;
        SendKeyboard((ushort)vk, 0, down ? 0 : KEYEVENTF_KEYUP);
    }

    private static void SendUnicodeChar(char c, bool down)
    {
        SendKeyboard(0, (ushort)c, (down ? 0 : KEYEVENTF_KEYUP) | KEYEVENTF_UNICODE);
    }

    private static void KeyUnicode(int codepoint, bool down)
    {
        if (codepoint > 0xFFFF)
        {
            try
            {
                string pair = char.ConvertFromUtf32(codepoint);
                foreach (char c in pair) SendUnicodeChar(c, down);
            }
            catch
            {
                // codepoint tidak valid
            }
        }
        else if (codepoint >= 0)
        {
            SendUnicodeChar((char)codepoint, down);
        }
    }

    private static void TypeText(string text)
    {
        if (text == null) return;
        text = text.Replace("\r\n", "\n");
        foreach (char c in text)
        {
            if (c == '\n')
            {
                KeyVirtual(0x0D, true);
                KeyVirtual(0x0D, false);
            }
            else if (c == '\t')
            {
                KeyVirtual(0x09, true);
                KeyVirtual(0x09, false);
            }
            else if (c < 32)
            {
                continue;
            }
            else
            {
                SendUnicodeChar(c, true);
                SendUnicodeChar(c, false);
            }
            Thread.Sleep(5);
        }
    }

    private static void ReleaseAll()
    {
        int[] keys = new int[] { 0x10, 0x11, 0x12, 0x5B, 0x5C, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5 };
        for (int i = 0; i < keys.Length; i++)
        {
            KeyVirtual(keys[i], false);
        }
        mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
        mouse_event(RIGHTUP, 0, 0, 0, UIntPtr.Zero);
        mouse_event(MIDDLEUP, 0, 0, 0, UIntPtr.Zero);
    }
}
