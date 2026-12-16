namespace Sakura.Client;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        string? problem = Core.StartupProblem();
        if (problem != null)
        {
            MessageBox.Show(problem, "Sakura Bedrock Client " + App.Version,
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        Application.Run(new MainForm());
    }
}

internal static class App
{
    public const string Version = "0.1.0";
}
