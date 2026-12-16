using System.Runtime.InteropServices;
using System.Text.Json;

namespace Sakura.Client;

internal sealed record Pack(string Id, string Name, string Description, string Resolution, string Category,
    string Uploader, long FileSize, long Downloads, bool HasJavaFile, string UpdatedAt);

internal sealed record InstallRecord(string Time, string Target, string File, string PackName, string PackId,
    string Source, string Raw);

internal sealed record VersionTarget(string Key, string Label, string Version, string Profile, string Folder,
    bool Exists);

/**
 * The C++ core (core/sakura/*.cpp) owns the disk: it checks archives, installs
 * packs, reads and writes the history and finds the Bedrock folders. Every call
 * goes through the C interface in core/include/sakura_core.h and comes back as
 * UTF-8 JSON.
 */
internal static class Core
{
    private const string Dll = "sakura_core.dll";

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sakura_parse_catalog([MarshalAs(UnmanagedType.LPUTF8Str)] string json);

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sakura_install(
        [MarshalAs(UnmanagedType.LPUTF8Str)] string downloadPath,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string folder,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string packName,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string packId);

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sakura_history_read([MarshalAs(UnmanagedType.LPUTF8Str)] string historyFile);

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sakura_history_add(
        [MarshalAs(UnmanagedType.LPUTF8Str)] string historyFile,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string when,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string file,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string packName,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string packId,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string source);

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sakura_history_replace(
        [MarshalAs(UnmanagedType.LPUTF8Str)] string historyFile,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string oldRaw,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string when,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string file,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string packName,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string packId,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string source);

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sakura_remove_old(
        [MarshalAs(UnmanagedType.LPUTF8Str)] string oldPath,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string newPath);

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sakura_update_state(
        [MarshalAs(UnmanagedType.LPUTF8Str)] string installedTime,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string packId,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string updatedAt,
        int listed);

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sakura_detect_targets();

    [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sakura_free(IntPtr text);

    /**
     * Checks that sakura_core.dll is beside the app and can load. Returns null
     * when it is ready, or the sentence for the startup box when it is not.
     */
    public static string? StartupProblem()
    {
        string dll = Path.Combine(AppContext.BaseDirectory, Dll);
        if (!File.Exists(dll))
        {
            return "sakura_core.dll is missing.\n\nIt belongs beside SakuraBedrockClient.exe in:\n"
                + AppContext.BaseDirectory
                + "\n\nBuild it with bedrock-client\\build.bat, or copy the DLL into that folder, then start the app again.";
        }
        try
        {
            if (NativeLibrary.TryLoad(dll, out _)) return null;
        }
        catch (Exception)
        {
            // A damaged DLL fails the same way as one built for another CPU type.
        }
        return "sakura_core.dll is in the app folder but cannot be loaded.\n\n"
            + "It may be damaged or built for another CPU type. Build it again with bedrock-client\\build.bat (it makes an x64 DLL), then start the app again.\n\n"
            + "File: " + dll;
    }

    private static JsonDocument Call(IntPtr raw)
    {
        if (raw == IntPtr.Zero) throw new InvalidOperationException("The C++ core returned nothing.");
        try
        {
            return JsonDocument.Parse(Marshal.PtrToStringUTF8(raw) ?? "{}");
        }
        finally
        {
            sakura_free(raw);
        }
    }

    public static List<Pack> ParseCatalog(string json)
    {
        using var doc = Call(sakura_parse_catalog(json));
        var root = doc.RootElement;
        if (root.TryGetProperty("problem", out _))
            throw new InvalidDataException(Text(root, "problem"));
        var packs = new List<Pack>();
        foreach (var row in root.GetProperty("packs").EnumerateArray())
        {
            packs.Add(new Pack(
                Text(row, "id"), Text(row, "name"), Text(row, "description"), Text(row, "resolution"),
                Text(row, "category"), Text(row, "uploader"), row.GetProperty("fileSize").GetInt64(),
                row.GetProperty("downloads").GetInt64(), row.GetProperty("hasJavaFile").GetBoolean(),
                Text(row, "updatedAt")));
        }
        return packs;
    }

    public static string Install(string downloadPath, string folder, string packName, string packId)
    {
        using var doc = Call(sakura_install(downloadPath, folder, packName, packId));
        var root = doc.RootElement;
        if (!root.GetProperty("ok").GetBoolean()) throw new IOException(Text(root, "problem"));
        return Text(root, "path");
    }

    public static List<InstallRecord> History(string historyFile)
    {
        using var doc = Call(sakura_history_read(historyFile));
        var list = new List<InstallRecord>();
        foreach (var row in doc.RootElement.GetProperty("installs").EnumerateArray())
        {
            list.Add(new InstallRecord(Text(row, "time"), Text(row, "target"), Text(row, "file"),
                Text(row, "packName"), Text(row, "packId"), Text(row, "source"), Text(row, "raw")));
        }
        return list;
    }

    public static void HistoryAdd(string historyFile, string when, string file, string packName,
        string packId, string source)
    {
        using var doc = Call(sakura_history_add(historyFile, when, file, packName, packId, source));
        var root = doc.RootElement;
        if (!root.GetProperty("ok").GetBoolean()) throw new IOException(Text(root, "problem"));
    }

    public static void HistoryReplace(string historyFile, string oldRaw, string when, string file,
        string packName, string packId, string source)
    {
        using var doc = Call(sakura_history_replace(historyFile, oldRaw, when, file, packName, packId, source));
        var root = doc.RootElement;
        if (!root.GetProperty("ok").GetBoolean()) throw new IOException(Text(root, "problem"));
    }

    public static string RemoveOld(string oldPath, string newPath)
    {
        using var doc = Call(sakura_remove_old(oldPath, newPath));
        return Text(doc.RootElement, "note");
    }

    public static int UpdateState(string installedTime, string packId, string updatedAt, bool listed)
        => sakura_update_state(installedTime, packId, updatedAt, listed ? 1 : 0);

    public static List<VersionTarget> DetectTargets()
    {
        using var doc = Call(sakura_detect_targets());
        var list = new List<VersionTarget>();
        foreach (var row in doc.RootElement.GetProperty("targets").EnumerateArray())
        {
            list.Add(new VersionTarget(Text(row, "key"), Text(row, "label"), Text(row, "version"),
                Text(row, "profile"), Text(row, "folder"), row.GetProperty("exists").GetBoolean()));
        }
        return list;
    }

    private static string Text(JsonElement row, string name)
        => row.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() ?? ""
            : "";
}
