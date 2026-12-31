using System;
using System.IO;
using System.Threading.Tasks;
using System.Web;
using System.Web.Script.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;

// One fixed operation per private view. No remote debugging port or caller-supplied scripts.
static class Agent {
    // A UTF-16 unit needs at most three UTF-8 bytes. Reserve at most 1 MiB
    // of rendered text per MCP session even for non-ASCII documents.
    const int TextLimit = 1048576 / 3;
    static readonly JavaScriptSerializer serializer = new JavaScriptSerializer { MaxJsonLength = 7600000 };
    internal static string Json(object data) { return serializer.Serialize(data); }
    static bool Watch(string url, string id) {
        if (!Browser.Web(url)) return false;
        var u = new Uri(url);
        return u.Scheme=="https" && u.IsDefaultPort && u.Host=="www.youtube.com" && u.AbsolutePath=="/watch" &&
            HttpUtility.ParseQueryString(u.Query)["v"] == id;
    }
    static async Task<string> Read(CoreWebView2 c, string js) {
        return serializer.Deserialize<string>(await c.ExecuteScriptAsync(js)) ?? "";
    }
    static string Prefix(string value, int limit) {
        int end = Math.Min(value.Length,limit);
        if (end > 0 && Char.IsHighSurrogate(value[end-1])) --end;
        return value.Substring(0,end);
    }
    public static async Task<string> Run(CoreWebView2 core, string[] args) {
        bool together = args[0]=="--video";
        bool listen = args[0]=="--listen" || together;
        bool video = listen || args[0]=="--watch";
        int at = 0, ms = 0;
        bool textOnly = args[0]=="--text" || args[0]=="--research";
        if (args.Length != 4 || !(video || textOnly || args[0]=="--inspect") || !Browser.Web(args[1]) || args[1].Length>8192 ||
            !Int32.TryParse(args[2],out at) || at<0 || at>86400000 || !Int32.TryParse(args[3],out ms) || ms<1 || ms>30000)
            throw new Exception("Expected an HTTP(S) URL and a bounded time range");
        string id = HttpUtility.ParseQueryString(new Uri(args[1]).Query)["v"];
        if (video && (!Regex.IsMatch(id ?? "", @"\A[A-Za-z0-9_-]{11}\z") || !Watch(args[1],id)))
            throw new Exception("Invalid YouTube URL");
        var ready = new TaskCompletionSource<bool>();
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsWebMessageEnabled = false;
        core.Settings.AreDefaultScriptDialogsEnabled = false;
        core.NewWindowRequested += (s,e) => e.Handled = true;
        core.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
        core.DownloadStarting += (s,e) => e.Cancel = true;
        core.LaunchingExternalUriScheme += (s,e) => e.Cancel = true;
        core.NavigationStarting += (s,e) => { if (!Browser.Web(e.Uri) || (video && !Watch(e.Uri,id))) e.Cancel = true; };
        core.DOMContentLoaded += (s,e) => ready.TrySetResult(true);
        core.NavigationCompleted += (s,e) => { if (!e.IsSuccess) ready.TrySetException(new Exception("Navigation failed: "+e.WebErrorStatus)); };
        core.Navigate(args[1]);
        await ready.Task;
        await Task.Yield();
        if (!video) {
            await Task.Delay(850);
            // Read one extra UTF-16 unit to detect a cut before sending text to Kon.
            string body = await Read(core,textOnly ? "(document.body?.innerText || '').slice(0," + (TextLimit+1) + ")" : "(document.body?.innerText || '').slice(0,12000)");
            string url = core.Source;
            if (args[0]=="--research") {
                for (int retry=0; retry<4 && body.Trim().Length<64; ++retry) {
                    await Task.Delay(250);
                    body = await Read(core,"(document.body?.innerText || '').slice(0," + (TextLimit+1) + ")");
                }
                var titles = await core.ExecuteScriptAsync("Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6')).slice(0,256).filter(h=>h.getClientRects().length).map(h=>h.innerText.trim()).filter(t=>t.length>0&&t.length<=192)");
                return Json(new { source=core.Source,title=Prefix(core.DocumentTitle,256),text=Prefix(body,TextLimit),truncated=body.Length>TextLimit,sections=serializer.Deserialize<string[]>(titles) });
            }
            if (textOnly)
                return Json(new { source=url,title=Prefix(core.DocumentTitle,256),text=Prefix(body,TextLimit),truncated=body.Length>TextLimit });
            return Json(new { source=url,title=core.DocumentTitle,text=body }) + "\n" + await Png(core);
        }
        string code = Browser.Resource("player").Replace("__START__",at.ToString()).Replace("__LENGTH__",ms.ToString()).Replace("__LISTEN__",listen?"true":"false").Replace("__VIDEO__",together?"true":"false");
        string status = "";
        for (int i=0; i<240; ++i) {
            if (!Watch(core.Source,id)) throw new Exception("Player navigated away");
            status = await Read(core,code);
            if (status.StartsWith("error:")) throw new Exception(status);
            if (!listen && status.StartsWith("frame:")) {
                var frame = status.Split(new[]{':'},3);
                int actual = Int32.Parse(frame[1]);
                if (actual<at || actual>at+500) throw new Exception("Frame outside requested time");
                return Json(new { source=core.Source,title=core.DocumentTitle,frame_ms=actual }) + "\n" + frame[2];
            }
            if (listen && status.StartsWith(together?"video:":"pcm:")) {
                var media = status.Split(new[]{':'},together?4:2);
                byte[] pcm = Convert.FromBase64String(media[media.Length-1]);
                if (pcm.Length<2 || pcm.Length>ms*32 || (pcm.Length&1)!=0) throw new Exception("Invalid PCM");
                if (together) {
                    var times = Array.ConvertAll(media[1].Split(','),Int32.Parse);
                    if (times.Length>12 || media.Length!=4) throw new Exception("Invalid video strip");
                    int last=at-1;
                    foreach (int t in times) {
                        if (t<=last || t>=at+pcm.Length/32) throw new Exception("Frame outside recorded audio");
                        last=t;
                    }
                    return Json(new { source=core.Source,title=core.DocumentTitle,at_ms=at,duration_ms=pcm.Length/32,sample_rate=16000,channels=1,frame_ms=times,columns=Math.Min(3,times.Length) }) + "\n" + media[2] + "\n" + Wav(pcm);
                }
                return Json(new { source=core.Source,title=core.DocumentTitle,at_ms=at,duration_ms=pcm.Length/32,sample_rate=16000,channels=1 }) + "\n" + Wav(pcm);
            }
            await Task.Delay(200);
        }
        throw new Exception("YouTube did not deliver the requested media: " + status.Substring(0,Math.Min(100,status.Length)));
    }
    internal static async Task<string> Png(CoreWebView2 c) {
        using (var stream = new MemoryStream()) {
            await c.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            if (stream.Length > 4194304) throw new Exception("Image too large");
            return Convert.ToBase64String(stream.ToArray());
        }
    }
    static string Wav(byte[] pcm) {
        using (var ms = new MemoryStream())
        using (var w = new BinaryWriter(ms)) {
            w.Write(0x46464952); w.Write(pcm.Length+36); w.Write(0x45564157); w.Write(0x20746d66); w.Write(16);
            w.Write((short)1); w.Write((short)1); w.Write(16000); w.Write(32000); w.Write((short)2); w.Write((short)16);
            w.Write(0x61746164); w.Write(pcm.Length); w.Write(pcm);
            return Convert.ToBase64String(ms.ToArray());
        }
    }
}
