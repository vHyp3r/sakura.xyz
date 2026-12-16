namespace Sakura.Client;

/**
 * The install history lives in the same place and format as the Java client's
 * (an installed.txt in ~/.sakura-hook, or SAKURA_HOOK_HOME), so both clients
 * show the same installs. Put another catalog URL in native-api.txt in the same
 * folder to change where the client reads from.
 */
internal sealed class Settings
{
    public string Home { get; }
    public string HistoryFile => Path.Combine(Home, "installed.txt");
    private string ApiFile => Path.Combine(Home, "native-api.txt");
    public string ApiBase { get; private set; } = "https://sakura.xyz";

    public Settings()
    {
        var overrideHome = Environment.GetEnvironmentVariable("SAKURA_HOOK_HOME");
        Home = !string.IsNullOrWhiteSpace(overrideHome)
            ? overrideHome
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".sakura-hook");
        try
        {
            if (File.Exists(ApiFile))
            {
                var value = File.ReadAllText(ApiFile).Trim();
                if (value.Length > 0) ApiBase = value;
            }
        }
        catch (IOException)
        {
        }
    }
}
