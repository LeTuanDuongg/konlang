using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Browser : Form {
    [DllImport("user32.dll")]
    static extern uint GetDpiForWindow(IntPtr window);
    float dpi = 96;
    int Dip(int n) { return (int)Math.Round(n*dpi/96f); }
    readonly Timer timeout = new Timer { Interval = 55000 };
    bool done;
    [STAThread] static int Main(string[] args) {
        if (!(args.Length == 1 && args[0] == "--test-home") &&
            !(args.Length == 4 && (args[0] == "--text" || args[0] == "--research" || args[0] == "--inspect" || args[0] == "--watch" || args[0] == "--listen" || args[0] == "--video"))) {
            Console.Error.WriteLine("Kon Browser is an MCP worker. Use kon_reader or kon_browser.");
            return 2;
        }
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
    Browser(string[] args) {
        // WebView2 needs a host window for rendering and capture.
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(-8000,-8000);
        AutoScaleMode = AutoScaleMode.None;
        dpi = Math.Max(96u,GetDpiForWindow(Handle));
        ClientSize = new Size(Dip(960), Dip(600));
        Shown += async delegate {
            try {
                timeout.Tick += delegate { Fail("browser timeout"); };
                timeout.Start();
                var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"KonBrowser","Agent");
                WebView2 page;
                for (int attempt = 0; ; ++attempt) {
                    page = new WebView2 { Dock = DockStyle.Fill };
                    try {
                        var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
                        var env = await CoreWebView2Environment.CreateAsync(null,profile,options);
                        Controls.Add(page);
                        var opt = env.CreateCoreWebView2ControllerOptions();
                        opt.IsInPrivateModeEnabled = true;
                        await page.EnsureCoreWebView2Async(env,opt);
                        break;
                    } catch (Exception ex) {
                        page.Dispose();
                        // The preceding private view may still be releasing the profile.
                        // Retry ERROR_BUSY only before navigation, never a page request.
                        if (ex.GetBaseException().HResult != unchecked((int)0x800700AA) || attempt >= 4) throw;
                    }
                    await Task.Delay(100 << attempt);
                }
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
        Finish(Agent.Json(new { error = why }),1);
    }
    protected override void Dispose(bool disposing) {
        if (disposing) timeout.Dispose();
        base.Dispose(disposing);
    }
}
