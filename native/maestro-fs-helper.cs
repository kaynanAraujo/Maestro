// Maestro FS Helper — operações de arquivo sensíveis no Windows, por handle.
// Compilado com o csc do .NET Framework do próprio Windows (scripts/build-helper.js). Sem dependências.
// Regras: nunca segue reparse points (FILE_FLAG_OPEN_REPARSE_POINT); mantém abertos os handles de cada
// componente do caminho, sem compartilhar exclusão, para que nenhum ancestral seja renomeado ou trocado
// durante a operação; valida o objeto final pelo handle. Não executa nenhum conteúdo.
// Protocolo: argumentos fixos por operação; responde uma linha JSON em stdout; código de saída 0 = ok.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

static class MaestroFsHelper {
  const int Version = 1;
  const string LongPrefix = "\\\\?\\";
  const uint FILE_LIST_DIRECTORY = 0x1, FILE_READ_ATTRIBUTES = 0x80, DELETE = 0x10000, SYNCHRONIZE = 0x100000;
  const uint SHARE_READ = 0x1, SHARE_WRITE = 0x2, SHARE_DELETE = 0x4;
  const uint OPEN_EXISTING = 3, FLAG_BACKUP_SEMANTICS = 0x02000000, FLAG_OPEN_REPARSE_POINT = 0x00200000;
  const uint ATTR_DIRECTORY = 0x10, ATTR_REPARSE_POINT = 0x400;
  const int MaxPath = 4000, MaxDepth = 64, MaxEntries = 100000;

  [StructLayout(LayoutKind.Sequential)]
  struct ByHandleInfo { public uint Attributes; public uint C1, C2, A1, A2, W1, W2; public uint VolumeSerial, SizeHigh, SizeLow, Links, IndexHigh, IndexLow; }
  [StructLayout(LayoutKind.Sequential)]
  struct AttributeTagInfo { public uint Attributes; public uint ReparseTag; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct FindData {
    public uint Attributes; public uint C1, C2, A1, A2, W1, W2; public uint SizeHigh, SizeLow, Reserved0, Reserved1;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string AltName;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr sa, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetFileInformationByHandle(SafeFileHandle h, out ByHandleInfo info);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetFileInformationByHandleEx(SafeFileHandle h, int infoClass, out AttributeTagInfo info, uint size);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool SetFileInformationByHandle(SafeFileHandle h, int infoClass, IntPtr info, uint size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern uint GetFinalPathNameByHandleW(SafeFileHandle h, StringBuilder buffer, uint length, uint flags);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr FindFirstFileW(string name, out FindData data);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool FindNextFileW(IntPtr handle, out FindData data);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool FindClose(IntPtr handle);

  class HelperError : Exception {
    public readonly string Code; public readonly int Win32;
    public HelperError(string code, int win32) : base(code) { Code = code; Win32 = win32; }
  }
  static HelperError Fail(string code) { return new HelperError(code, 0); }
  static HelperError LastError(string code) { return new HelperError(code, Marshal.GetLastWin32Error()); }

  class Info { public bool Directory, Reparse; public uint Tag, Links, Volume; public ulong FileId; public string Final; }

  // ---------- Validação de caminhos ----------
  // Aceita apenas caminho local absoluto e canônico (X:\...), sem UNC, prefixo \\?\, ADS, curingas,
  // componentes "." / ".." ou terminados em ponto/espaço.
  static string Canonical(string p) {
    if (p == null || p.Length < 3 || p.Length > MaxPath) throw Fail("invalid-path");
    foreach (char c in p) if (c < 32 || c == '"' || c == '<' || c == '>' || c == '|' || c == '?' || c == '*' || c == '/') throw Fail("invalid-path");
    if (!char.IsLetter(p[0]) || p[1] != ':' || p[2] != '\\' || p.IndexOf(':', 2) >= 0) throw Fail("invalid-path");
    string trimmed = p.Length > 3 ? p.TrimEnd('\\') : p;
    if (trimmed.Length != p.Length) throw Fail("non-canonical-path");
    if (p.Length > 3) foreach (string part in p.Substring(3).Split('\\')) {
      if (part.Length == 0 || part == "." || part == ".." || part.EndsWith(".") || part.EndsWith(" ")) throw Fail("non-canonical-path");
    }
    string full;
    try { full = Path.GetFullPath(p); } catch (Exception) { throw Fail("invalid-path"); }
    if (!string.Equals(full, p, StringComparison.Ordinal)) throw Fail("non-canonical-path");
    return p;
  }
  static string[] Below(string root, string path) {
    string prefix = root.Length == 3 ? root : root + "\\";
    if (path.Length <= prefix.Length || !path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw Fail("outside-root");
    string[] parts = path.Substring(prefix.Length).Split('\\');
    if (parts.Length > MaxDepth) throw Fail("too-deep");
    return parts;
  }
  static void ValidEntryName(string name) {
    if (string.IsNullOrEmpty(name) || name == "." || name == ".." || name.IndexOf(':') >= 0 || name.IndexOf('\\') >= 0) throw Fail("invalid-entry-name");
  }

  // ---------- Handles ----------
  static SafeFileHandle Open(string path, uint access, uint share) {
    SafeFileHandle h = CreateFileW(LongPrefix + path, access, share, IntPtr.Zero, OPEN_EXISTING, FLAG_BACKUP_SEMANTICS | FLAG_OPEN_REPARSE_POINT, IntPtr.Zero);
    if (h.IsInvalid) {
      int e = Marshal.GetLastWin32Error();
      throw new HelperError(e == 2 || e == 3 ? "not-found" : e == 32 ? "in-use" : "open-failed", e);
    }
    return h;
  }
  static Info Stat(SafeFileHandle h) {
    ByHandleInfo b; AttributeTagInfo t;
    if (!GetFileInformationByHandle(h, out b)) throw LastError("info-failed");
    if (!GetFileInformationByHandleEx(h, 9, out t, 8)) throw LastError("info-failed");
    Info i = new Info();
    i.Directory = (b.Attributes & ATTR_DIRECTORY) != 0; i.Reparse = (t.Attributes & ATTR_REPARSE_POINT) != 0; i.Tag = i.Reparse ? t.ReparseTag : 0;
    i.Links = b.Links; i.Volume = b.VolumeSerial; i.FileId = ((ulong)b.IndexHigh << 32) | b.IndexLow;
    StringBuilder sb = new StringBuilder(MaxPath + 16);
    uint n = GetFinalPathNameByHandleW(h, sb, (uint)sb.Capacity, 0);
    if (n == 0 || n >= sb.Capacity) throw LastError("final-path-failed");
    string f = sb.ToString(); i.Final = f.StartsWith(LongPrefix) ? f.Substring(LongPrefix.Length) : f;
    return i;
  }
  // Confere que o handle aponta exatamente para o caminho esperado (pega 8.3, aliases e trocas).
  static void SamePath(Info i, string expected) {
    if (!string.Equals(i.Final.TrimEnd('\\'), expected.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) throw Fail("path-mismatch");
  }
  // Abre raiz e cada componente até 'count' (exclusivo) sem seguir reparse points, conferindo que são
  // diretórios reais; mantém os handles abertos sem compartilhar exclusão, travando a cadeia.
  static string LockChain(string root, string[] parts, int count, List<SafeFileHandle> held) {
    string current = root;
    for (int i = -1; i < count; i++) {
      if (i >= 0) current = (current.Length == 3 ? current : current + "\\") + parts[i];
      SafeFileHandle h = Open(current, FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE, SHARE_READ | SHARE_WRITE);
      held.Add(h);
      Info info = Stat(h);
      if (info.Reparse) throw Fail("reparse-point-in-path");
      if (!info.Directory) throw Fail("not-a-directory");
      SamePath(info, current);
    }
    return current;
  }
  static void CloseAll(List<SafeFileHandle> held) { for (int i = held.Count - 1; i >= 0; i--) held[i].Dispose(); held.Clear(); }

  // ---------- Operações ----------
  static string Inspect(string root, string path) {
    List<SafeFileHandle> held = new List<SafeFileHandle>();
    try {
      string[] parts = Below(root, path);
      LockChain(root, parts, parts.Length - 1, held);
      SafeFileHandle h;
      try { h = Open(path, FILE_READ_ATTRIBUTES | SYNCHRONIZE, SHARE_READ | SHARE_WRITE | SHARE_DELETE); }
      catch (HelperError e) { if (e.Code == "not-found") return "{\"ok\":true,\"exists\":false}"; throw; }
      held.Add(h);
      Info i = Stat(h);
      if (!i.Reparse) SamePath(i, path);
      return "{\"ok\":true,\"exists\":true,\"directory\":" + Bool(i.Directory) + ",\"reparse\":" + Bool(i.Reparse) + ",\"tag\":" + i.Tag +
        ",\"links\":" + i.Links + ",\"volume\":" + i.Volume + ",\"fileId\":\"" + i.FileId.ToString("x16") + "\",\"final\":" + Json(i.Final) + "}";
    } finally { CloseAll(held); }
  }

  static string Move(string srcRoot, string src, string dstRoot, string dst) {
    List<SafeFileHandle> held = new List<SafeFileHandle>();
    try {
      string[] sp = Below(srcRoot, src), dp = Below(dstRoot, dst);
      ValidEntryName(sp[sp.Length - 1]); ValidEntryName(dp[dp.Length - 1]);
      LockChain(srcRoot, sp, sp.Length - 1, held);
      LockChain(dstRoot, dp, dp.Length - 1, held);
      SafeFileHandle h = Open(src, DELETE | FILE_READ_ATTRIBUTES | SYNCHRONIZE, SHARE_READ);
      held.Add(h);
      Info i = Stat(h);
      if (i.Reparse) throw Fail("source-is-reparse-point");
      if (!i.Directory && i.Links > 1) throw Fail("source-is-hardlink");
      SamePath(i, src);
      // Destino precisa não existir (nem como link pendente); a troca nunca substitui.
      try { SafeFileHandle existing = Open(dst, FILE_READ_ATTRIBUTES, SHARE_READ | SHARE_WRITE | SHARE_DELETE); existing.Dispose(); throw Fail("destination-exists"); }
      catch (HelperError e) { if (e.Code != "not-found") throw; }
      Rename(h, dst);
      Info after = Stat(h);
      SamePath(after, dst);
      if (after.FileId != i.FileId || after.Volume != i.Volume) throw Fail("identity-changed");
      return "{\"ok\":true,\"moved\":true,\"fileId\":\"" + i.FileId.ToString("x16") + "\"}";
    } finally { CloseAll(held); }
  }
  static void Rename(SafeFileHandle h, string target) {
    byte[] name = Encoding.Unicode.GetBytes(LongPrefix + target);
    int lengthOffset = IntPtr.Size == 8 ? 16 : 8, nameOffset = lengthOffset + 4, size = nameOffset + name.Length + 2;
    IntPtr buffer = Marshal.AllocHGlobal(size);
    try {
      for (int k = 0; k < size; k++) Marshal.WriteByte(buffer, k, 0); // ReplaceIfExists = false; RootDirectory = NULL
      Marshal.WriteInt32(buffer, lengthOffset, name.Length);
      Marshal.Copy(name, 0, IntPtr.Add(buffer, nameOffset), name.Length);
      if (!SetFileInformationByHandle(h, 3 /* FileRenameInfo */, buffer, (uint)size)) throw LastError("rename-failed");
    } finally { Marshal.FreeHGlobal(buffer); }
  }

  static string Delete(string root, string path) {
    List<SafeFileHandle> held = new List<SafeFileHandle>();
    try {
      string[] parts = Below(root, path);
      ValidEntryName(parts[parts.Length - 1]);
      LockChain(root, parts, parts.Length - 1, held);
      int[] counters = new int[2]; // [0] entradas excluídas, [1] links excluídos sem seguir
      DeleteEntry(path, 0, counters);
      return "{\"ok\":true,\"deleted\":" + counters[0] + ",\"linksRemoved\":" + counters[1] + "}";
    } finally { CloseAll(held); }
  }
  // Exclui recursivamente. Diretório real: abre e mantém o handle (trava o caminho), exclui os filhos e
  // depois a si mesmo. Reparse point (junction/symlink/outros): exclui só o link, nunca o alvo.
  static void DeleteEntry(string path, int depth, int[] counters) {
    if (depth > MaxDepth) throw Fail("too-deep");
    if (counters[0] > MaxEntries) throw Fail("too-many-entries");
    SafeFileHandle h = Open(path, DELETE | FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE, SHARE_READ | SHARE_WRITE);
    try {
      Info i = Stat(h);
      if (i.Reparse) counters[1]++;
      else {
        SamePath(i, path);
        if (i.Directory) foreach (string child in Children(path)) DeleteEntry(path + "\\" + child, depth + 1, counters);
      }
      IntPtr flag = Marshal.AllocHGlobal(4);
      try {
        Marshal.WriteInt32(flag, 1);
        if (!SetFileInformationByHandle(h, 4 /* FileDispositionInfo */, flag, 1)) throw LastError("delete-failed");
      } finally { Marshal.FreeHGlobal(flag); }
      counters[0]++;
    } finally { h.Dispose(); }
  }
  static List<string> Children(string dir) {
    List<string> names = new List<string>();
    FindData data;
    IntPtr find = FindFirstFileW(LongPrefix + dir + "\\*", out data);
    if (find == new IntPtr(-1)) { int e = Marshal.GetLastWin32Error(); if (e == 2 || e == 18) return names; throw new HelperError("list-failed", e); }
    try {
      do {
        if (data.Name == "." || data.Name == "..") continue;
        ValidEntryName(data.Name);
        names.Add(data.Name);
        if (names.Count > MaxEntries) throw Fail("too-many-entries");
      } while (FindNextFileW(find, out data));
      int last = Marshal.GetLastWin32Error();
      if (last != 18) throw new HelperError("list-failed", last);
    } finally { FindClose(find); }
    return names;
  }

#if MAESTRO_TEST_OPS
  // Só no build de teste (/define:MAESTRO_TEST_OPS); nunca no binário de produção em native/bin.
  // Trava a cadeia até 'path' (inclusive) por até 5 s para comprovar o bloqueio.
  const int MaxHoldMs = 5000;
  static string Hold(string root, string path, string msText) {
    int ms;
    if (!int.TryParse(msText, out ms) || ms < 1 || ms > MaxHoldMs) throw Fail("invalid-duration");
    List<SafeFileHandle> held = new List<SafeFileHandle>();
    try {
      string[] parts = Below(root, path);
      LockChain(root, parts, parts.Length, held);
      Console.Out.WriteLine("{\"ok\":true,\"held\":true}"); Console.Out.Flush();
      Thread.Sleep(ms);
      return null;
    } finally { CloseAll(held); }
  }
#endif

  // ---------- Saída ----------
  static string Bool(bool b) { return b ? "true" : "false"; }
  static string Json(string s) {
    StringBuilder sb = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"' || c == '\\') sb.Append('\\').Append(c);
      else if (c < 32 || c > 126) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
    return sb.Append('"').ToString();
  }
  static void Arity(string[] a, int n) { if (a.Length != n) throw Fail("invalid-arguments"); }

  static int Main(string[] a) {
    try {
      if (a.Length == 0) throw Fail("invalid-arguments");
      string result;
      switch (a[0]) {
#if MAESTRO_TEST_OPS
        case "version": Arity(a, 1); result = "{\"ok\":true,\"version\":" + Version + ",\"testOps\":true}"; break;
        case "hold": Arity(a, 4); result = Hold(Canonical(a[1]), Canonical(a[2]), a[3]); break;
#else
        case "version": Arity(a, 1); result = "{\"ok\":true,\"version\":" + Version + "}"; break;
#endif
        case "inspect": Arity(a, 3); result = Inspect(Canonical(a[1]), Canonical(a[2])); break;
        case "move": Arity(a, 5); result = Move(Canonical(a[1]), Canonical(a[2]), Canonical(a[3]), Canonical(a[4])); break;
        case "delete": Arity(a, 3); result = Delete(Canonical(a[1]), Canonical(a[2])); break;
        default: throw Fail("unknown-operation");
      }
      if (result != null) Console.Out.WriteLine(result);
      return 0;
    } catch (HelperError e) {
      Console.Out.WriteLine("{\"ok\":false,\"error\":\"" + e.Code + "\",\"win32\":" + e.Win32 + "}");
      return 1;
    } catch (Exception) {
      Console.Out.WriteLine("{\"ok\":false,\"error\":\"internal\",\"win32\":0}");
      return 2;
    }
  }
}
