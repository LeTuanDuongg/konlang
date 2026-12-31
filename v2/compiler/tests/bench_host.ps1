# The host of bench_rules.js: pins itself (and so every program it starts) to the fastest cores, then runs the
# programs it is sent one by one at high priority and reports exit code, wall and CPU time, and their output. A job with
# `series` runs its programs in turns, `rounds` times on the one core `cpu`, and reports the processor cycles of each run.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text;
public static class KonBench {
  [DllImport("kernel32.dll")] static extern bool GetSystemCpuSetInformation(IntPtr info, uint len, out uint ret, IntPtr proc, uint flags);
  public static string Classes() {
    uint n; GetSystemCpuSetInformation(IntPtr.Zero, 0, out n, IntPtr.Zero, 0);
    IntPtr p = Marshal.AllocHGlobal((int)n);
    GetSystemCpuSetInformation(p, n, out n, IntPtr.Zero, 0);
    var s = new StringBuilder(); int at = 0;
    while (at < n) { int size = Marshal.ReadInt32(p, at); s.Append(Marshal.ReadByte(p, at + 14)).Append(':').Append(Marshal.ReadByte(p, at + 18)).Append(' '); at += size; }
    Marshal.FreeHGlobal(p);
    return s.ToString().Trim();
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Start {
    public int cb; public string a, b, c; public int x, y, w, h, cw, ch, fill, flags; public short show, more; public IntPtr extra, input, output, error; }
  [StructLayout(LayoutKind.Sequential)] struct Made { public IntPtr process, thread; public int pid, tid; }
  [StructLayout(LayoutKind.Sequential)] struct Security { public int size; public IntPtr descriptor; public int inherit; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string app, StringBuilder line, IntPtr p, IntPtr t, bool inherit, uint flags, IntPtr env, string cwd, ref Start s, out Made m);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFileW(string name, uint access, uint share, ref Security s, uint how, uint flags, IntPtr like);
  [DllImport("kernel32.dll")] static extern bool SetProcessAffinityMask(IntPtr p, IntPtr mask);
  [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr p, uint code);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr p, out uint code);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr p, out long made, out long ended, out long kernel, out long user);
  [DllImport("kernel32.dll")] static extern bool QueryProcessCycleTime(IntPtr p, out ulong cycles);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  // The programs in turns, the first of a round another one each time: "MS OF CPU TIME<tab>cycles of 1,cycles of 2;...", a round each.
  public static string Series(string[] exes, string args, string cwd, int rounds, int cpu, int timeout) {
    var security = new Security { size = Marshal.SizeOf(typeof(Security)), inherit = 1 };
    IntPtr nul = CreateFileW("NUL", 0x40000000, 3, ref security, 3, 0, IntPtr.Zero);
    var all = new StringBuilder(); double spent = 0;
    for (int r = 0; r < rounds; r++) {
      var cycles = new ulong[exes.Length];
      for (int i = 0; i < exes.Length; i++) {
        int k = (i + r) % exes.Length;
        var s = new Start { flags = 0x100, output = nul, error = nul }; s.cb = Marshal.SizeOf(typeof(Start)); Made m;
        if (!CreateProcessW(exes[k], new StringBuilder("\"" + exes[k] + "\" " + args), IntPtr.Zero, IntPtr.Zero, true, 0x08000084, IntPtr.Zero, cwd, ref s, out m)) throw new Exception("cannot start " + exes[k] + ": " + Marshal.GetLastWin32Error());
        SetProcessAffinityMask(m.process, (IntPtr)(1L << cpu)); ResumeThread(m.thread);
        bool done = WaitForSingleObject(m.process, (uint)timeout) == 0;
        if (!done) { TerminateProcess(m.process, 9); WaitForSingleObject(m.process, 5000); }
        uint code; long made, ended, kernel, user; GetExitCodeProcess(m.process, out code); QueryProcessCycleTime(m.process, out cycles[k]);
        GetProcessTimes(m.process, out made, out ended, out kernel, out user); spent += (kernel + user) / 10000.0;
        CloseHandle(m.thread); CloseHandle(m.process);
        if (!done || code != 0) throw new Exception(exes[k] + ": exit " + code);
      }
      all.Append(r == 0 ? "" : ";").Append(string.Join(",", cycles));
    }
    CloseHandle(nul);
    return spent.ToString("R") + "\t" + all;
  }
  public static string Run(string exe, string args, string cwd, int timeout) {
    var info = new ProcessStartInfo(exe, args);
    info.UseShellExecute = false; info.RedirectStandardOutput = true; info.RedirectStandardError = true;
    info.CreateNoWindow = true; info.WorkingDirectory = cwd;
    var clock = Stopwatch.StartNew();
    var p = Process.Start(info);
    try { p.PriorityClass = ProcessPriorityClass.High; } catch (Exception) {}
    var output = p.StandardOutput.ReadToEndAsync(); var error = p.StandardError.ReadToEndAsync();
    bool done = p.WaitForExit(timeout);
    if (!done) { try { p.Kill(); } catch (Exception) {} p.WaitForExit(); }
    clock.Stop();
    double cpu = p.TotalProcessorTime.TotalMilliseconds;
    int code = done ? p.ExitCode : -9;
    return code + "\t" + clock.Elapsed.TotalMilliseconds.ToString("R") + "\t" + cpu.ToString("R") + "\t" +
      Convert.ToBase64String(Encoding.UTF8.GetBytes(output.Result)) + "\t" + Convert.ToBase64String(Encoding.UTF8.GetBytes(error.Result));
  }
}
"@
$classes = [KonBench]::Classes()
$pick = $env:KON_BENCH_CPUS
if (-not $pick) {
  $pairs = $classes.Split(' ') | ForEach-Object { $a = $_.Split(':'); [pscustomobject]@{cpu = [int]$a[0]; cls = [int]$a[1]} }
  $top = ($pairs | Measure-Object -Property cls -Maximum).Maximum
  $pick = (($pairs | Where-Object { $_.cls -eq $top }).cpu) -join ','
}
[long]$mask = 0
foreach ($c in $pick.Split(',')) { $mask = $mask -bor ([long]1 -shl [int]$c) }
[System.Diagnostics.Process]::GetCurrentProcess().ProcessorAffinity = [IntPtr]$mask
[Console]::Out.WriteLine("H`t$pick`t$classes")
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null -or $line -eq 'quit') { break }
  $job = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
  try {
    if ($job.series) { $r = [KonBench]::Series([string[]]$job.series, $job.args, $job.cwd, [int]$job.rounds, [int]$job.cpu, [int]$job.timeout); [Console]::Out.WriteLine("S`t$r"); [Console]::Out.Flush(); continue }
    $r = [KonBench]::Run($job.exe, $job.args, $job.cwd, [int]$job.timeout); [Console]::Out.WriteLine("R`t$r") }
  catch { [Console]::Out.WriteLine("E`t" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.ToString()))) }
  [Console]::Out.Flush()
}
