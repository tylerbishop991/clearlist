# Windows Credential Manager access for Clearlist's secret store (auto-apply plan D, M2).
# Reads one JSON request on stdin, so a secret never appears on a command line:
#   {"op":"set","target":"Clearlist/x","secret":"..."}   {"op":"get","target":"Clearlist/x"}
#   {"op":"delete","target":"Clearlist/x"}               {"op":"list"}
# Writes one JSON reply on stdout: {"ok":true,...} or {"ok":false,"error":"..."}.
# Generic credentials, persisted for this Windows user on this PC only (not roaming).
# The request is parsed and answered inside C#: no cmdlet ever binds it, so PowerShell module
# logging (event 4103) cannot record the secret, and transcription never sees it.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -ReferencedAssemblies System.Web.Extensions -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
public static class ClearlistCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredWriteW(ref CREDENTIAL c, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredReadW(string target, int type, int flags, out IntPtr c);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredDeleteW(string target, int type, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredEnumerateW(string filter, int flags, out int count, out IntPtr creds);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);
  const int GENERIC = 1, PERSIST_LOCAL_MACHINE = 2, NOT_FOUND = 1168;
  const string PREFIX = "Clearlist/";
  static readonly Regex TARGET = new Regex(@"\AClearlist/[a-z0-9][a-z0-9:._-]{0,99}\z", RegexOptions.CultureInvariant);

  static void Set(string target, string secret) {
    byte[] b = Encoding.UTF8.GetBytes(secret);
    if (b.Length == 0) throw new Exception("empty secret");
    if (b.Length > 2560) throw new Exception("secret is longer than Credential Manager allows (2560 bytes)");
    IntPtr p = Marshal.AllocHGlobal(b.Length);
    try {
      Marshal.Copy(b, 0, p, b.Length);
      var c = new CREDENTIAL { Type = GENERIC, TargetName = target, CredentialBlobSize = b.Length, CredentialBlob = p, Persist = PERSIST_LOCAL_MACHINE, UserName = "clearlist" };
      if (!CredWriteW(ref c, 0)) throw new Exception("CredWrite failed: " + Marshal.GetLastWin32Error());
    } finally { for (int i = 0; i < b.Length; i++) Marshal.WriteByte(p, i, 0); Marshal.FreeHGlobal(p); Array.Clear(b, 0, b.Length); }
  }
  static string Get(string target) {
    IntPtr p;
    if (!CredReadW(target, GENERIC, 0, out p)) { int e = Marshal.GetLastWin32Error(); if (e == NOT_FOUND) return null; throw new Exception("CredRead failed: " + e); }
    try {
      var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      byte[] b = new byte[c.CredentialBlobSize];
      if (c.CredentialBlobSize > 0) Marshal.Copy(c.CredentialBlob, b, 0, c.CredentialBlobSize);
      try { return Encoding.UTF8.GetString(b); } finally { Array.Clear(b, 0, b.Length); }
    } finally { CredFree(p); }
  }
  static bool Delete(string target) {
    if (CredDeleteW(target, GENERIC, 0)) return true;
    int e = Marshal.GetLastWin32Error(); if (e == NOT_FOUND) return false; throw new Exception("CredDelete failed: " + e);
  }
  static string[] List() {
    int n; IntPtr arr; var names = new List<string>();
    if (!CredEnumerateW(PREFIX + "*", 0, out n, out arr)) { int e = Marshal.GetLastWin32Error(); if (e == NOT_FOUND) return names.ToArray(); throw new Exception("CredEnumerate failed: " + e); }
    try {
      for (int i = 0; i < n; i++) {
        var c = (CREDENTIAL)Marshal.PtrToStructure(Marshal.ReadIntPtr(arr, i * IntPtr.Size), typeof(CREDENTIAL));
        if (c.Type == GENERIC && c.TargetName != null && TARGET.IsMatch(c.TargetName)) names.Add(c.TargetName);
      }
    } finally { CredFree(arr); }
    return names.ToArray();
  }
  static string Field(Dictionary<string, object> req, string k) {
    object v; return req.TryGetValue(k, out v) ? v as string : null;
  }
  // One request in, one reply out. Error messages never include the request.
  public static string Handle(string json) {
    var ser = new JavaScriptSerializer();
    var reply = new Dictionary<string, object>();
    try {
      Dictionary<string, object> req;
      try { req = ser.Deserialize<Dictionary<string, object>>(json); } catch { throw new Exception("request is not JSON"); }
      if (req == null) throw new Exception("empty request");
      string op = Field(req, "op");
      string target = Field(req, "target");
      if (op != "list" && (target == null || !TARGET.IsMatch(target))) throw new Exception("bad target name");
      if (op == "set") { string s = Field(req, "secret"); if (s == null) throw new Exception("no secret"); Set(target, s); }
      else if (op == "get") { string v = Get(target); reply["found"] = v != null; reply["secret"] = v; }
      else if (op == "delete") reply["deleted"] = Delete(target);
      else if (op == "list") reply["targets"] = List();
      else throw new Exception("unknown op");
      reply["ok"] = true;
    } catch (Exception e) {
      reply.Clear(); reply["ok"] = false; reply["error"] = e.Message;
    }
    return ser.Serialize(reply);
  }
}
'@
[Console]::Out.Write([ClearlistCred]::Handle([Console]::In.ReadToEnd()))
