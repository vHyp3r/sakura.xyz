using System.Globalization;
using System.Net;

namespace Sakura.Client;

/** The HTTP side. The C++ core has no network code, so the .NET side does it. */
internal sealed class Api
{
    public const string UserAgent = "SakuraBedrockClient/0.1 (+https://sakura.xyz)";
    private const long MaxBytes = 250L * 1024 * 1024;
    private readonly HttpClient client = new() { Timeout = TimeSpan.FromMinutes(5) };

    public string BaseUrl { get; }

    public Api(string baseUrl)
    {
        var clean = string.IsNullOrWhiteSpace(baseUrl) ? "https://sakura.xyz" : baseUrl.Trim();
        BaseUrl = clean.TrimEnd('/');
        client.DefaultRequestHeaders.UserAgent.ParseAdd(UserAgent);
    }

    public async Task<List<Pack>> ListPacksAsync(string query, CancellationToken cancel = default)
    {
        var url = BaseUrl + "/api/packs?limit=100";
        if (!string.IsNullOrWhiteSpace(query)) url += "&q=" + Uri.EscapeDataString(query.Trim());
        using var response = await client.GetAsync(url, cancel);
        if (response.StatusCode != HttpStatusCode.OK)
            throw new IOException("sakura.xyz answered HTTP " + (int)response.StatusCode + " for " + url + ".");
        var body = await response.Content.ReadAsStringAsync(cancel);
        return Core.ParseCatalog(body);
    }

    /** 404 means the catalog has no record of the pack, which is not a failure. */
    public async Task<Pack?> PackAsync(string id, CancellationToken cancel = default)
    {
        var url = BaseUrl + "/api/packs/" + Uri.EscapeDataString(id);
        using var response = await client.GetAsync(url, cancel);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        if (response.StatusCode != HttpStatusCode.OK)
            throw new IOException("sakura.xyz answered HTTP " + (int)response.StatusCode + " for " + url + ".");
        var body = await response.Content.ReadAsStringAsync(cancel);
        return Core.ParseCatalog(body).FirstOrDefault();
    }

    /**
     * Downloads the pack into the folder and returns the temp file. Core.Install
     * checks the archive and the name before the file goes into place. A short
     * transfer, a size that does not match the catalog or a file that is not a
     * ZIP is deleted here, so it never reaches the pack folder.
     */
    public async Task<string> DownloadAsync(Pack pack, string folder, CancellationToken cancel = default)
    {
        Directory.CreateDirectory(folder);
        var url = BaseUrl + "/packs/" + Uri.EscapeDataString(pack.Id) + "/download";
        using var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancel);
        if (response.StatusCode != HttpStatusCode.OK)
            throw new IOException("sakura.xyz answered HTTP " + (int)response.StatusCode + " for " + pack.Name + ".");
        long sent = response.Content.Headers.ContentLength ?? -1;
        var temp = Path.Combine(folder, ".sakura-native-" + Guid.NewGuid().ToString("N") + ".part");
        try
        {
            long total = 0;
            await using (var body = await response.Content.ReadAsStreamAsync(cancel))
            await using (var file = File.Create(temp))
            {
                var buffer = new byte[64 * 1024];
                var head = new byte[4];
                int headGot = 0;
                int read;
                while ((read = await body.ReadAsync(buffer.AsMemory(0, buffer.Length), cancel)) > 0)
                {
                    if (headGot < 4)
                    {
                        int take = Math.Min(4 - headGot, read);
                        Array.Copy(buffer, 0, head, headGot, take);
                        headGot += take;
                    }
                    total += read;
                    if (total > MaxBytes) throw new IOException("The download is larger than 250 MB.");
                    await file.WriteAsync(buffer.AsMemory(0, read), cancel);
                }
                if (headGot < 4 || head[0] != (byte)'P' || head[1] != (byte)'K' || head[2] != 3 || head[3] != 4)
                    throw new IOException("The download is not a pack archive (ZIP).");
            }
            if (total <= 0) throw new IOException("The download was empty.");
            if (sent >= 0 && total != sent)
                throw new IOException("The download stopped early: got " + Sizes.Human(total) + " of "
                    + Sizes.Human(sent) + ". The file was not installed.");
            if (pack.FileSize > 0 && total != pack.FileSize)
                throw new IOException("The catalog says " + pack.Name + " is " + Sizes.Human(pack.FileSize)
                    + ", but the download is " + Sizes.Human(total) + ". The file was not installed.");
            return temp;
        }
        catch
        {
            TryDelete(temp);
            throw;
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}

internal static class Sizes
{
    public static string Human(long bytes)
    {
        if (bytes < 1024) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024) return kb.ToString("0.0", CultureInfo.InvariantCulture) + " KB";
        return (kb / 1024.0).ToString("0.0", CultureInfo.InvariantCulture) + " MB";
    }
}
