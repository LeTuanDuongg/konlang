using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Browser : Form {
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr window, int key, ref int value, int size);
    [DllImport("user32.dll")]
    static extern bool DestroyIcon(IntPtr icon);
    [DllImport("user32.dll")]
    static extern uint GetDpiForWindow(IntPtr window);
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        int dark = 1;
        DwmSetWindowAttribute(Handle,20,ref dark,4);
    }
    static Icon Brand() {
        using (var bmp = new Bitmap(64,64))
        using (var g = Graphics.FromImage(bmp))
        using (var b = new SolidBrush(Color.FromArgb(101,226,209))) {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.FillEllipse(Brushes.MidnightBlue,0,0,64,64);
            g.FillRectangle(b,14,12,9,40);
            g.FillPolygon(b,new [] { new Point(25,32),new Point(43,12),new Point(54,12),new Point(36,32),new Point(53,52),new Point(41,52) });
            g.FillPolygon(Brushes.PeachPuff,new [] { new Point(26,12),new Point(38,12),new Point(26,25) });
            var handle = bmp.GetHicon();
            try { return (Icon)Icon.FromHandle(handle).Clone(); }
            finally { DestroyIcon(handle); }
        }
    }
    readonly Panel surface = new Panel { Dock = DockStyle.Fill };
    readonly FlowLayoutPanel tabs = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 42, WrapContents = false, Padding = new Padding(10,6,0,0) };
    readonly Panel bar = new Panel { Dock = DockStyle.Top, Height = 53, BackColor = Color.White };
    readonly TextBox address = new TextBox { BorderStyle = BorderStyle.None, Font = new Font("Segoe UI", 11) };
    readonly ToolTip tip = new ToolTip();
    readonly List<WebView2> pages = new List<WebView2>();
    readonly Color ink = Color.FromArgb(236,241,250), mist = Color.FromArgb(18,24,37), active = Color.FromArgb(35,44,62);
    readonly Stack<string> closed = new Stack<string>();
    readonly string bookmarks = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"KonBrowser","bookmarks.txt");
    readonly Button star;
    float dpi = 96;
    int Dip(int n) { return (int)Math.Round(n*dpi/96f); }
    static void Round(Control c, int radius, bool topOnly) {
        if (c.Width < 2*radius || c.Height < 2*radius) return;
        using (var p = new System.Drawing.Drawing2D.GraphicsPath()) {
            int d = 2*radius;
            p.AddArc(0,0,d,d,180,90); p.AddArc(c.Width-d,0,d,d,270,90);
            if (topOnly) p.AddLine(c.Width,c.Height,0,c.Height);
            else { p.AddArc(c.Width-d,c.Height-d,d,d,0,90); p.AddArc(0,c.Height-d,d,d,90,90); }
            p.CloseFigure();
            var old = c.Region;
            c.Region = new Region(p);
            if (old != null) old.Dispose();
        }
    }
    readonly Button plus, back, forward, refresh, site;
    readonly string[] args;
    readonly bool agent;
    CoreWebView2Environment env;
    WebView2 current;
    readonly Timer timeout = new Timer { Interval = 55000 };
    bool done;
    [STAThread] static int Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var app = new Browser(args)) Application.Run(app);
        return Environment.ExitCode;
    }
    internal static string Resource(string key) {
        using (var r = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(key))) return r.ReadToEnd();
    }
    internal static bool Web(string value) {
        Uri uri;
        return Uri.TryCreate(value, UriKind.Absolute, out uri) && (uri.Scheme == "https" || uri.Scheme == "http") && uri.UserInfo == "" && !value.Contains("\\");
    }
    Button IconButton(string icon, string hint, Action action) {
        var b = new Button { Text = icon, Font = new Font("Segoe MDL2 Assets", 11), AccessibleName = hint, Width = 36, Height = 34,
            FlatStyle = FlatStyle.Flat, ForeColor = ink, BackColor = Color.Transparent, TabStop = false, Cursor = Cursors.Hand, Margin = Padding.Empty };
        b.FlatAppearance.BorderSize = 0;
        b.FlatAppearance.MouseOverBackColor = Color.FromArgb(58,74,99);
        b.FlatAppearance.MouseDownBackColor = Color.FromArgb(75,93,115);
        b.Click += delegate { action(); };
        tip.SetToolTip(b, hint);
        return b;
    }
    void Go(string input) {
        if (current == null || current.CoreWebView2 == null) return;
        var s = input.Trim();
        if (s == "" || s == "kon://home") current.NavigateToString(Resource("home"));
        else {
            if (!Web(s)) s = (s.Contains(".") && !s.Contains(" ") && !s.Contains("://")) ? "https://" + s : "https://www.google.com/search?q=" + Uri.EscapeDataString(s);
            if (Web(s)) current.CoreWebView2.Navigate(s);
        }
        current.Focus();
    }
    Browser(string[] args) {
        this.args = args;
        agent = args.Length > 0 && args[0].StartsWith("--");
        Icon = Brand();
        Font = new Font("Segoe UI", 10);
        Text = agent ? "Kon Browser · AI" : "Kon Browser";
        AutoScaleMode = AutoScaleMode.None;
        dpi = GetDpiForWindow(Handle);
        if (dpi < 96) dpi = 96;
        BackColor = tabs.BackColor = mist;
        bar.BackColor = active;
        tabs.Height = Dip(42);
        tabs.Padding = new Padding(Dip(9),Dip(6),0,0);
        bar.Height = Dip(51);
        var area = Screen.PrimaryScreen.WorkingArea;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = agent ? new Size(Dip(960), Dip(600)) : new Size(Math.Min(Dip(1200),area.Width-50), Math.Min(Dip(780),area.Height-78));
        MinimumSize = new Size(650, 440);
        if (agent) { ShowInTaskbar = false; FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.Manual; Location = new Point(-8000,-8000); }
        Controls.Add(surface);
        plus = IconButton("\uE710","Tab mới (Ctrl+T)", delegate { Open(""); });
        tabs.Controls.Add(plus);
        back = IconButton("\uE72B","Quay lại (Alt+←)", delegate { if (current != null && current.CanGoBack) current.GoBack(); });
        forward = IconButton("\uE72A","Tiến (Alt+→)", delegate { if (current != null && current.CanGoForward) current.GoForward(); });
        refresh = IconButton("\uE72C","Tải lại (Ctrl+R)", delegate { if (current != null) current.Reload(); });
        var home = IconButton("\uE80F","Trang chủ", delegate { Go(""); });
        var menu = IconButton("\uE712","Tùy chọn", delegate { MenuForPage(); });
        var box = new Panel { Height = Dip(35), BackColor = mist, Left = Dip(161), Top = Dip(7) };
        box.Resize += delegate { Round(box,Dip(16),false); };
        star = IconButton("\uE734","Dấu trang (Ctrl+D)",ToggleBookmark);
        star.Size = new Size(Dip(36),Dip(34));
        box.Controls.Add(star);
        site = IconButton("\uE774","Chọn địa chỉ (Ctrl+L)", FocusAddress);
        site.Size = new Size(Dip(37),Dip(35));
        site.ForeColor = Color.FromArgb(139,214,218);
        box.Controls.Add(site);
        address.Location = new Point(Dip(40),Math.Max(1,(box.Height-address.PreferredHeight)/2));
        address.AccessibleName = "Địa chỉ";
        address.ForeColor = ink;
        address.BackColor = box.BackColor;
        box.Controls.Add(address);
        address.KeyDown += delegate(object s, KeyEventArgs e) { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; Go(address.Text); } };
        bar.Controls.Add(box);
        int x = 8;
        foreach (var b in new [] { back, forward, refresh, home }) { b.Size = new Size(Dip(36),Dip(34)); b.Location = new Point(Dip(x),Dip(8)); bar.Controls.Add(b); x += 36; }
        plus.Size = menu.Size = new Size(Dip(36),Dip(34));
        bar.Controls.Add(menu);
        Action layout = delegate { menu.Location = new Point(bar.Width-Dip(46),Dip(8)); box.Width = Math.Max(140,bar.Width-Dip(216)); address.Width = box.Width-Dip(85); star.Left=box.Width-Dip(39); };
        bar.Resize += delegate { layout(); };
        tabs.Resize += delegate { LayoutTabs(); };
        if (!agent) { Controls.Add(bar); Controls.Add(tabs); }
        Shown += async delegate {
            layout();
            try {
                if (agent) { timeout.Tick += delegate { Fail("browser timeout"); }; timeout.Start(); }
                var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"KonBrowser",agent ? "Agent" : "Personal");
                var options = new CoreWebView2EnvironmentOptions(agent ? "--autoplay-policy=no-user-gesture-required" : "");
                env = await CoreWebView2Environment.CreateAsync(null,profile,options);
                if (agent) {
                    var page = new WebView2 { Dock = DockStyle.Fill };
                    surface.Controls.Add(page);
                    var opt = env.CreateCoreWebView2ControllerOptions();
                    opt.IsInPrivateModeEnabled = true;
                    await page.EnsureCoreWebView2Async(env,opt);
                    if (args[0] == "--test-home") {
                        var ready = new TaskCompletionSource<bool>();
                        page.CoreWebView2.NavigationCompleted += (s,e) => ready.TrySetResult(e.IsSuccess);
                        page.NavigateToString(Resource("home"));
                        if (!await ready.Task) throw new Exception("Home navigation failed");
                        await Task.Yield();
                        var state = await page.CoreWebView2.ExecuteScriptAsync("({pixels:document.querySelector('canvas').width,width:innerWidth,ratio:devicePixelRatio,links:document.links.length})");
                        Finish(state + "\n" + await Agent.Png(page.CoreWebView2),0);
                        return;
                    }
                    var result = await Agent.Run(page.CoreWebView2,args);
                    Finish(result,0);
                } else Open(args.Length > 0 ? args[0] : "");
            } catch (Exception ex) { Fail(ex.Message); }
        };
    }
    void Finish(string result, int code) {
        if (done) return;
        done = true;
        timeout.Stop();
        Environment.ExitCode = code;
        using (var writer = new StreamWriter(Console.OpenStandardOutput(),new System.Text.UTF8Encoding(false))) writer.WriteLine(result);
        Close();
    }
    void Fail(string why) {
        if (agent) Finish(Agent.Json(new { error = why }),1);
        else MessageBox.Show(this,why,"Kon Browser",MessageBoxButtons.OK,MessageBoxIcon.Warning);
    }
    void FocusAddress() { address.Focus(); address.SelectAll(); }
    List<string> Saved() {
        var urls = new List<string>();
        try { if (File.Exists(bookmarks)) foreach (var s in File.ReadAllLines(bookmarks)) if (Web(s)) urls.Add(s); }
        catch (IOException) {}
        catch (UnauthorizedAccessException) {}
        return urls;
    }
    void ToggleBookmark() {
        if (current == null || current.Source == null || !Web(current.Source.AbsoluteUri)) return;
        string url = current.Source.AbsoluteUri;
        var saved = Saved();
        if (!saved.Remove(url)) saved.Insert(0,url);
        try { File.WriteAllLines(bookmarks,saved); UpdateBar(); }
        catch (Exception ex) { Fail(ex.Message); }
    }
    void MenuForPage() {
        if (current == null || current.CoreWebView2 == null) return;
        var m = new ContextMenuStrip();
        m.Items.Add("Tab mới     Ctrl+T",null,delegate { Open(""); });
        if (closed.Count>0) m.Items.Add("Mở lại tab đã đóng    Ctrl+Shift+T",null,delegate { Open(closed.Pop()); });
        var saved = new ToolStripMenuItem("Dấu trang");
        foreach (var entry in Saved()) {
            string target = entry;
            var label = entry.Length > 55 ? entry.Substring(0,52)+"…" : entry;
            saved.DropDownItems.Add(label.Replace("&","&&"),null,delegate { Go(target); });
        }
        saved.Enabled = saved.DropDownItems.Count>0;
        m.Items.Add(saved);
        m.Items.Add("Phóng to",null,delegate { current.ZoomFactor = Math.Min(4,current.ZoomFactor*1.1); });
        m.Items.Add("Thu nhỏ",null,delegate { current.ZoomFactor = Math.Max(0.4,current.ZoomFactor/1.1); });
        m.Items.Add("Đặt lại 100%",null,delegate { current.ZoomFactor = 1; });
        m.Items.Add(current.CoreWebView2.IsMuted ? "Bật âm thanh" : "Tắt âm thanh",null,delegate { current.CoreWebView2.IsMuted = !current.CoreWebView2.IsMuted; });
        m.Items.Add("Đóng tab    Ctrl+W",null,delegate { Remove(current); });
        m.Closed += delegate { m.Dispose(); };
        m.Show(bar,new Point(bar.Width-Dip(8),Dip(46)),ToolStripDropDownDirection.BelowLeft);
    }
    void LayoutTabs() {
        int width = Math.Min(Dip(234), Math.Max(Dip(88),(tabs.Width-Dip(66))/Math.Max(1,pages.Count)-Dip(4)));
        if (width*pages.Count+Dip(4)*pages.Count+Dip(60)>tabs.Width) {
            tabs.AutoScroll=true;
            tabs.Height=Dip(42)+SystemInformation.HorizontalScrollBarHeight;
        } else { tabs.AutoScroll=false; tabs.Height=Dip(42); }
        foreach (var page in pages) ((Panel)page.Tag).Width = width;
    }
    void UpdateBar() {
        if (current == null) return;
        var url = current.Source == null ? "about:blank" : current.Source.AbsoluteUri;
        address.Text = url == "about:blank" ? "kon://home" : url;
        star.Visible = Web(url);
        star.Text = star.Visible && Saved().Contains(url) ? "\uE735" : "\uE734";
        site.Text = url.StartsWith("https:") ? "\uE72E" : "\uE774";
        back.Enabled = current.CanGoBack;
        forward.Enabled = current.CanGoForward;
        Text = (current.CoreWebView2 == null ? "" : current.CoreWebView2.DocumentTitle + "  —  ") + "Kon Browser";
    }
    void SelectPage(WebView2 page) {
        current = page;
        foreach (var p in pages) {
            p.Visible = p == page;
            ((Panel)p.Tag).BackColor = p == page ? active : mist;
        }
        page.BringToFront();
        tabs.ScrollControlIntoView((Panel)page.Tag);
        UpdateBar();
        page.Focus();
    }
    void Remove(WebView2 page) {
        int i = pages.IndexOf(page);
        if (i < 0) return;
        if (page.Source != null && Web(page.Source.AbsoluteUri)) closed.Push(page.Source.AbsoluteUri);
        pages.RemoveAt(i);
        ((Panel)page.Tag).Dispose();
        page.Dispose();
        if (pages.Count == 0) { Close(); return; }
        if (page == current) SelectPage(pages[Math.Min(i,pages.Count-1)]);
        LayoutTabs();
    }
    async void Open(string url) {
        if (env == null || pages.Count >= 32) return;
        var head = new Panel { Height = Dip(36), Width = Dip(225), Margin = new Padding(0,0,Dip(4),0) };
        head.Resize += delegate { Round(head,Dip(10),true); };
        Round(head,Dip(10),true);
        var p = new WebView2 { Dock = DockStyle.Fill, Tag = head };
        var label = new Label { Text = "Tab mới", ForeColor = ink, TextAlign = ContentAlignment.MiddleLeft, Dock = DockStyle.Fill, Padding = new Padding(12,0,0,0), AutoEllipsis = true, Cursor = Cursors.Hand };
        label.Click += delegate { SelectPage(p); };
        label.MouseUp += delegate(object s, MouseEventArgs ev) { if (ev.Button == MouseButtons.Middle) Remove(p); };
        var close = IconButton("\uE711","Đóng tab",delegate { Remove(p); });
        close.Font = new Font("Segoe MDL2 Assets",8);
        close.Dock = DockStyle.Right;
        close.Width = Dip(31);
        head.Controls.Add(label);
        head.Controls.Add(close);
        tabs.Controls.Add(head);
        tabs.Controls.SetChildIndex(plus,tabs.Controls.Count-1);
        pages.Add(p);
        LayoutTabs();
        surface.Controls.Add(p);
        SelectPage(p);
        try {
            await p.EnsureCoreWebView2Async(env);
            if (p.IsDisposed) return;
            var core = p.CoreWebView2;
            p.KeyDown += delegate(object sender,KeyEventArgs e) {
                if (!e.Control) return;
                var keys = e.KeyData;
                if (e.KeyCode != Keys.L && e.KeyCode != Keys.T && e.KeyCode != Keys.W && e.KeyCode != Keys.Tab && e.KeyCode != Keys.D) return;
                e.Handled = true;
                BeginInvoke(new Action(delegate { var m = new Message(); ProcessCmdKey(ref m,keys); }));
            };
            core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) {
                if (!Web(e.Uri) && e.Uri != "about:blank" && !e.Uri.StartsWith("data:text/html")) e.Cancel = true;
            };
            core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled = true;
                if (e.IsUserInitiated && Web(e.Uri)) Open(e.Uri);
            };
            core.DocumentTitleChanged += delegate {
                label.Text = String.IsNullOrEmpty(core.DocumentTitle) ? "Tab mới" : core.DocumentTitle.Replace("&","&&");
                if (current == p) UpdateBar();
            };
            core.HistoryChanged += delegate { if (current == p) UpdateBar(); };
            core.SourceChanged += delegate { if (current == p) UpdateBar(); };
            if (url.Length == 0) p.NavigateToString(Resource("home"));
            else if (Web(url)) core.Navigate(url);
            else if (p == current) Go(url);
        } catch (Exception ex) { if (!p.IsDisposed) Fail(ex.Message); }
    }
    protected override bool ProcessCmdKey(ref Message msg, Keys key) {
        if (!agent && current != null) {
            if (key == (Keys.Control|Keys.L)) FocusAddress();
            else if (key == (Keys.Control|Keys.D)) ToggleBookmark();
            else if (key == (Keys.Control|Keys.Shift|Keys.T) && closed.Count > 0) Open(closed.Pop());
            else if (key == (Keys.Control|Keys.T)) Open("");
            else if (key == (Keys.Control|Keys.W)) Remove(current);
            else if (key == (Keys.Control|Keys.R) || key == Keys.F5) refresh.PerformClick();
            else if (key == (Keys.Control|Keys.Tab)) SelectPage(pages[(pages.IndexOf(current)+1)%pages.Count]);
            else if (key == (Keys.Alt|Keys.Left)) back.PerformClick();
            else if (key == (Keys.Alt|Keys.Right)) forward.PerformClick();
            else return base.ProcessCmdKey(ref msg,key);
            return true;
        }
        return base.ProcessCmdKey(ref msg,key);
    }
    protected override void Dispose(bool disposing) {
        if (disposing) { timeout.Dispose(); tip.Dispose(); }
        base.Dispose(disposing);
    }
}
