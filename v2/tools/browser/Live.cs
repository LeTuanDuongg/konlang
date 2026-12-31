using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Text;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Runtime.InteropServices;

// Display only. All document parsing, layout, glyph rendering and hit geometry
// come from the Kon executable. Save bursts coalesce into the most recent frame.
sealed class Live : Form {
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window,int key,ref int value,int size);
    readonly PictureBox page = new PictureBox { Dock=DockStyle.Fill, BackColor=Color.White, SizeMode=PictureBoxSizeMode.Normal };
    readonly Label status = new Label { Dock=DockStyle.Right, TextAlign=ContentAlignment.MiddleRight, ForeColor=Color.FromArgb(109,228,197) };
    readonly Label location = new Label { Dock=DockStyle.Fill, ForeColor=Color.FromArgb(191,209,231), TextAlign=ContentAlignment.MiddleLeft, AutoEllipsis=true };
    readonly Timer tick = new Timer { Interval=140 };
    readonly string root,src,work;
    string html, current="kon://live";
    int scroll, displayed, version;
    bool fetching;
    readonly Stack<string> prior = new Stack<string>(), later = new Stack<string>();
    readonly TextBox urlBox = new TextBox { BorderStyle=BorderStyle.None, ForeColor=Color.White, BackColor=Color.FromArgb(36,50,71) };
    string last="",built="",failedBuild="";
    bool busy;
    int sequence;
    double scale;
    class Box {
        public int x {get;set;} public int y {get;set;} public int width {get;set;} public int height {get;set;}
        public int link {get;set;}
    }
    class Tree { public List<Box> boxes {get;set;} public Dictionary<string,string> links {get;set;} }
    Tree tree;
    [STAThread] static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var live=new Live()) Application.Run(live);
    }
    int Dip(int v) { return (int)Math.Round(v*scale); }
    Live() {
        root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"..\.."));
        src = Path.Combine(root,@"v2\tools\browser\kon");
        work = Path.Combine(root,@"target\kon-native\live-"+Process.GetCurrentProcess().Id);
        html = Path.Combine(src,"live.html");
        Directory.CreateDirectory(work);
        Text="Kon Browser  ·  Native";
        StartPosition=FormStartPosition.CenterScreen;
        scale=GetDpiForWindow(Handle)/96.0;
        int dark=1;
        DwmSetWindowAttribute(Handle,20,ref dark,4);
        MinimumSize = new Size(Dip(500),Dip(300));
        var screen=Screen.PrimaryScreen.WorkingArea;
        ClientSize=new Size(Math.Min(Dip(1060),screen.Width-60),Math.Min(Dip(680),screen.Height-80));
        BackColor=Color.FromArgb(19,28,44);
        Font=new Font("Segoe UI",10);
        var bar=new Panel { Dock=DockStyle.Top,Height=Dip(49),Padding=new Padding(Dip(19),0,Dip(19),0) };
        var brand=new Label { Text="Kon",ForeColor=Color.White,Width=Dip(57),Dock=DockStyle.Left,TextAlign=ContentAlignment.MiddleLeft,Font=new Font("Segoe UI",14,FontStyle.Bold) };
        status.Width=Dip(210);
        status.Text="Đang khởi động…";
        var actions=new FlowLayoutPanel { Dock=DockStyle.Left, Width=Dip(152),WrapContents=false };
        actions.Controls.Add(NavButton("\uE72B","Quay lại",()=>History(prior,later)));
        actions.Controls.Add(NavButton("\uE72A","Tiến",()=>History(later,prior)));
        actions.Controls.Add(NavButton("\uE72C","Tải lại",()=>Navigate(current,false)));
        actions.Controls.Add(NavButton("\uE80F","Trang chủ",()=>Navigate("kon://live",true)));
        var entry=new Panel { Dock=DockStyle.Fill, BackColor=urlBox.BackColor, Padding=new Padding(Dip(12),Dip(6),Dip(12),0) };
        bar.Padding=new Padding(Dip(16),Dip(8),Dip(16),Dip(8));
        urlBox.Text=current;
        urlBox.AccessibleName="Địa chỉ trang web";
        urlBox.Font=new Font("Segoe UI",10.5f);
        urlBox.Dock=DockStyle.Fill;
        urlBox.KeyDown+=delegate(object sender,KeyEventArgs e){
            if(e.KeyCode==Keys.Enter){e.SuppressKeyPress=true;Navigate(urlBox.Text,true);}
            if(e.KeyCode==Keys.Escape){urlBox.Text=current;page.Focus();}
        };
        entry.Controls.Add(urlBox);
        bar.Controls.Add(entry);bar.Controls.Add(actions);bar.Controls.Add(brand);bar.Controls.Add(status);
        location.Dock=DockStyle.Bottom;
        location.Padding=new Padding(Dip(16),0,0,0);
        location.Height=Dip(29);
        location.Font=new Font("Segoe UI",9);
        location.Text=Hint();
        Controls.Add(page); Controls.Add(bar); Controls.Add(location);
        page.MouseMove += delegate(object s,MouseEventArgs e) {
            var url=Hit(e.X,e.Y);
            location.Text=url ?? Hint();
            page.Cursor=url==null?Cursors.Default:Cursors.Hand;
        };
        page.MouseLeave += delegate { location.Text=Hint(); };
        page.MouseClick += delegate(object s,MouseEventArgs e) {
            var url=Hit(e.X,e.Y);
            if(url==null) { ActiveControl=null; return; }
            Uri uri;
            if(Uri.TryCreate(new Uri(current),url,out uri) && Valid(uri))Navigate(uri.AbsoluteUri,true);
            else status.Text="Liên kết chưa hỗ trợ";
        };
        MouseWheel+=delegate(object s,MouseEventArgs e){MoveBy(-e.Delta);};
        KeyPreview=true;
        tick.Tick += async delegate { await RefreshPage(); };
        Shown += delegate {
            tick.Start();
            var cmd=Environment.GetCommandLineArgs();
            if(cmd.Length==2)Navigate(cmd[1],true);
        };
        FormClosed += delegate { tick.Stop(); tick.Dispose(); if(page.Image!=null)page.Image.Dispose(); };
        KeyDown += delegate(object s,KeyEventArgs e) {
            if(e.Control && e.KeyCode==Keys.L){urlBox.Focus();urlBox.SelectAll();e.SuppressKeyPress=true;}
            if(e.KeyCode==Keys.F5) { failedBuild=""; Navigate(current,false); }
            if(e.Alt && e.KeyCode==Keys.Left)History(prior,later);
            if(e.Alt && e.KeyCode==Keys.Right)History(later,prior);
            if(e.KeyCode==Keys.PageDown)MoveBy(page.Height-70);
            if(e.KeyCode==Keys.PageUp)MoveBy(70-page.Height);
        };
    }
    string Hint() { return "Kon Engine    /    HTML và CSS cơ bản    ·    Chưa hỗ trợ JavaScript và video"; }
    void MoveBy(int delta) {
        if(fetching||tree==null||tree.boxes.Count==0)return;
        var tail=tree.boxes[tree.boxes.Count-1];
        if(delta>0 && tail.y+tail.height<page.Height-68)return;
        scroll=Math.Max(0,Math.Min(10000000,scroll+delta));
    }
    Button NavButton(string symbol,string hint,Action f) {
        var b=new Button { Text=symbol,AccessibleName=hint,Font=new Font("Segoe MDL2 Assets",11),ForeColor=Color.White,FlatStyle=FlatStyle.Flat,Width=Dip(36),Height=Dip(33),Margin=Padding.Empty,Cursor=Cursors.Hand };
        b.FlatAppearance.BorderSize=0;
        b.FlatAppearance.MouseOverBackColor=Color.FromArgb(53,72,94);
        b.Click+=delegate{f();};
        return b;
    }
    static bool Valid(Uri u) { return u.IsAbsoluteUri && (u.Scheme=="https"||u.Scheme=="http") && u.UserInfo==""; }
    async void History(Stack<string> from,Stack<string> to) {
        if(fetching||from.Count==0)return;
        string previous=current;
        if(await LoadUrl(from.Peek(),false)){to.Push(previous);from.Pop();}
    }
    async void Navigate(string value,bool add) { await LoadUrl(value,add); }
    async Task<bool> LoadUrl(string value,bool add) {
        if(fetching)return false;
        string target=value.Trim();
        if(target=="")target="kon://live";
        string file=Path.Combine(src,"live.html");
        fetching=true;
        version++;
        try {
            if(target!="kon://live"){
                if(!target.Contains("://"))target="https://"+target;
                Uri uri;
                if(!Uri.TryCreate(target,UriKind.Absolute,out uri)||!Valid(uri)||target.Length>8192)throw new Exception("Địa chỉ không hợp lệ");
                status.Text="Đang tải trang…";
                string fetch=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"kon-fetch.exe");
                file=Path.Combine(work,"document.html");
                target=(await Task.Run(()=>Run(fetch,Quote(uri.AbsoluteUri)+" "+Quote(file)))).Trim();
                if(!Uri.TryCreate(target,UriKind.Absolute,out uri)||!Valid(uri))throw new Exception("Không nhận được địa chỉ trang");
            }
            if(IsDisposed)return false;
            if(add && current!=target){prior.Push(current);later.Clear();}
            current=target;
            urlBox.Text=target;
            urlBox.SelectionStart=0;
            ActiveControl=null;
            html=file;
            scroll=displayed=0;
            last="";
            location.Text=Hint();
            var old=page.Image;
            page.Image=null;tree=null;
            if(old!=null)old.Dispose();
            return true;
        } catch(Exception e) {
            status.ForeColor=Color.LightSalmon;
            status.Text="Không tải được trang";
            location.Text=e.Message.Trim();
            urlBox.Text=current;
            return false;
        } finally { fetching=false; }
    }
    string Hit(int x,int y) {
        if(tree!=null)foreach(var b in tree.boxes)
            if(b.link>0 && x>=b.x && y>=b.y && x<b.x+b.width && y<b.y+b.height) {
                string url;
                if(tree.links.TryGetValue(b.link.ToString(),out url))return url;
            }
        return null;
    }
    static string Quote(string s) { return "\""+s.Replace("\"","%22")+"\""; }
    string Run(string program,string command) {
        var start=new ProcessStartInfo(program,command) { UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=root,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8 };
        using(var p=Process.Start(start)) {
            var output=p.StandardOutput.ReadToEndAsync();
            var errors=p.StandardError.ReadToEndAsync();
            if(!p.WaitForExit(25000)) {p.Kill();throw new Exception("Timeout");}
            if(p.ExitCode!=0)throw new Exception(output.Result+errors.Result);
            return output.Result;
        }
    }
    string Stamp(string path) { return File.GetLastWriteTimeUtc(path).Ticks.ToString(); }
    string Code() {
        var files=Directory.GetFiles(src,"*.kon");
        Array.Sort(files);
        var key=new StringBuilder();
        foreach(var f in files) key.Append(Path.GetFileName(f)).Append(Stamp(f));
        return key.Append(Stamp(Path.Combine(root,@"v2\tools\reader\scan.kon"))).ToString();
    }
    async Task RefreshPage() {
        if(busy||fetching||WindowState==FormWindowState.Minimized)return;
        busy=true;
        var log=Path.Combine(work,"status.txt");
        try {
            int w=Math.Min(2048,page.Width),h=Math.Min(2048,page.Height);
            int v=version, offset=scroll;
            string source=html;
            string code=Code(),key=code+" "+Stamp(source)+" "+w+"x"+h+" "+offset;
            if(key==last||code==failedBuild)return;
            last=key;
            string exe=Path.Combine(work,"engine.exe"),png=Path.Combine(work,"page.png");
            if(code!=built) {
                status.Text="Đang cập nhật engine…";
                failedBuild=code;
                await Task.Run(()=>Run(Path.Combine(root,@"target\v2-selfhost\kon.exe"),"build v2/tools/browser/kon/main.kon --kon-opt -o "+Quote(exe)));
                failedBuild="";
                built=code;
            }
            var clock=Stopwatch.StartNew();
            string json=await Task.Run(()=>Run(exe,Quote(source)+" "+Quote(png)+" "+w+" "+h+" "+offset));
            if(IsDisposed || v!=version || last!=key || code!=Code() || key!=code+" "+Stamp(source)+" "+w+"x"+h+" "+offset)return;
            var next=new JavaScriptSerializer().Deserialize<Tree>(json);
            if(next.boxes.Count==0 && offset>0){scroll=displayed;return;}
            displayed=offset;
            Bitmap frame;
            using(var img=Image.FromFile(png))frame=new Bitmap(img);
            var old=page.Image;
            page.Image=frame;tree=next;
            if(old!=null)old.Dispose();
            status.ForeColor=Color.FromArgb(109,228,197);
            status.Text=next.boxes.Count==0?"Không có chữ tĩnh":"●   Kon    ·    "+clock.ElapsedMilliseconds+" ms";
            File.WriteAllText(log,"frame "+(++sequence)+" "+frame.Width+"x"+frame.Height+" "+status.Text);
        } catch(Exception e) {
            if(!IsDisposed) {
                status.ForeColor=Color.LightSalmon;
                status.Text="Lỗi cập nhật   ·   F5 thử lại";
                location.Text=e.Message.Trim();
                File.WriteAllText(log,e.Message);
            }
        } finally { busy=false; }
    }
}
