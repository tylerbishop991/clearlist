# Windows Credential Manager access for Clearlist's secret store (auto-apply plan D, M2).
# Reads one JSON request on stdin, so a secret never appears on a command line:
#   {"op":"set","target":"Clearlist/x","secret":"..."}   {"op":"get","target":"Clearlist/x"}
#   {"op":"delete","target":"Clearlist/x"}               {"op":"list","prefix":"Clearlist/"}
# Writes one JSON reply on stdout: {"ok":true,...} or {"ok":false,"error":"..."}.
# Generic credentials, persisted for this Windows user on this PC only (not roaming).
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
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

  public static void Set(string target, string secret) {
    byte[] b = Encoding.UTF8.GetBytes(secret);
    if (b.Length > 2560) throw new Exception("secret is longer than Credential Manager allows (2560 bytes)");
    IntPtr p = Marshal.AllocHGlobal(Math.Max(1, b.Length));
    try {
      Marshal.Copy(b, 0, p, b.Length);
      var c = new CREDENTIAL { Type = GENERIC, TargetName = target, CredentialBlobSize = b.Length, CredentialBlob = p, Persist = PERSIST_LOCAL_MACHINE, UserName = "clearlist" };
      if (!CredWriteW(ref c, 0)) throw new Exception("CredWrite failed: " + Marshal.GetLastWin32Error());
    } finally { for (int i = 0; i < b.Length; i++) Marshal.WriteByte(p, i, 0); Marshal.FreeHGlobal(p); Array.Clear(b, 0, b.Length); }
  }
  public static string Get(string target) {
    IntPtr p;
    if (!CredReadW(target, GENERIC, 0, out p)) { int e = Marshal.GetLastWin32Error(); if (e == NOT_FOUND) return null; throw new Exception("CredRead failed: " + e); }
    try {
      var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      byte[] b = new byte[c.CredentialBlobSize];
      if (c.CredentialBlobSize > 0) Marshal.Copy(c.CredentialBlob, b, 0, c.CredentialBlobSize);
      return Encoding.UTF8.GetString(b);
    } finally { CredFree(p); }
  }
  public static bool Delete(string target) {
    if (CredDeleteW(target, GENERIC, 0)) return true;
    int e = Marshal.GetLastWin32Error(); if (e == NOT_FOUND) return false; throw new Exception("CredDelete failed: " + e);
  }
  public static string[] List(string prefix) {
    int n; IntPtr arr; var names = new List<string>();
    if (!CredEnumerateW(prefix + "*", 0, out n, out arr)) { int e = Marshal.GetLastWin32Error(); if (e == NOT_FOUND) return names.ToArray(); throw new Exception("CredEnumerate failed: " + e); }
    try {
      for (int i = 0; i < n; i++) {
        var c = (CREDENTIAL)Marshal.PtrToStructure(Marshal.ReadIntPtr(arr, i * IntPtr.Size), typeof(CREDENTIAL));
        if (c.Type == GENERIC && c.TargetName.StartsWith(prefix, StringComparison.Ordinal)) names.Add(c.TargetName);
      }
    } finally { CredFree(arr); }
    return names.ToArray();
  }
}
'@
$reply = $null
try {
  $req = [Console]::In.ReadToEnd() | ConvertFrom-Json
  if ($req.target -and $req.target -notmatch '^Clearlist/[a-z0-9][a-z0-9:._-]{0,99}$') { throw 'bad target name' }
  switch ($req.op) {
    'set'    { [ClearlistCred]::Set($req.target, [string]$req.secret); $reply = @{ ok = $true } }
    'get'    { $v = [ClearlistCred]::Get($req.target); $reply = @{ ok = $true; found = ($null -ne $v); secret = $v } }
    'delete' { $reply = @{ ok = $true; deleted = [ClearlistCred]::Delete($req.target) } }
    'list'   { if ($req.prefix -ne 'Clearlist/') { throw 'bad prefix' }; $reply = @{ ok = $true; targets = @([ClearlistCred]::List($req.prefix)) } }
    default  { throw 'unknown op' }
  }
} catch {
  $reply = @{ ok = $false; error = $_.Exception.Message }
}
[Console]::Out.Write(($reply | ConvertTo-Json -Compress))
