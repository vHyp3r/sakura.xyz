using System.Diagnostics;

namespace Sakura.Client;

/**
 * The window. It puts the catalog and the install history on two tabs and sends
 * every download and every change of the pack folder to the C++ core.
 */
internal sealed class MainForm : Form
{
    private readonly Settings settings = new();
    private readonly Api api;

    private List<VersionTarget> targets = new();
    private List<Pack> catalog = new();
    private Dictionary<string, Pack> catalogById = new();
    private readonly Dictionary<string, string> checkProblems = new();
    private List<InstallRecord> installs = new();
    private readonly Dictionary<string, string> stateByLine = new();

    private readonly ComboBox targetBox = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 290 };
    private readonly Button openTargetButton = new() { Text = "Open pack folder", AutoSize = true };
    private readonly Button refreshButton = new() { Text = "Refresh", AutoSize = true };
    private readonly TextBox searchBox = new() { Width = 200, PlaceholderText = "Search the catalog" };
    private readonly Button searchButton = new() { Text = "Search", AutoSize = true };

    private readonly TabControl tabs = new() { Dock = DockStyle.Fill };
    private readonly TabPage catalogPage = new("Catalog");
    private readonly TabPage installedPage = new("Installed");

    private readonly ListView catalogView = MakeList(
        new[] { "Name", "Resolution", "Size", "Updated", "Pack id" },
        new[] { 250, 85, 90, 135, 190 });
    private readonly ListView installedView = MakeList(
        new[] { "Pack", "State", "Target", "Installed", "Folder" },
        new[] { 210, 100, 70, 135, 340 });

    private readonly Button installButton = new() { Text = "Install pack", AutoSize = true, Enabled = false };
    private readonly Button updateButton = new() { Text = "Update pack", AutoSize = true, Enabled = false };
    private readonly Button openInstalledButton = new() { Text = "Open folder", AutoSize = true, Enabled = false };
    private readonly Button reloadInstalledButton = new() { Text = "Reload", AutoSize = true };

    private readonly TextBox logBox = new()
    {
        Dock = DockStyle.Fill,
        Multiline = true,
        ReadOnly = true,
        ScrollBars = ScrollBars.Vertical,
        BorderStyle = BorderStyle.FixedSingle,
    };

    private readonly Label statusLabel = new()
    {
        Text = "Ready.",
        Dock = DockStyle.Bottom,
        Height = 22,
        TextAlign = ContentAlignment.MiddleLeft,
    };

    public MainForm()
    {
        api = new Api(settings.ApiBase);
        Text = "Sakura Bedrock Client " + App.Version;
        MinimumSize = new Size(900, 600);
        Size = new Size(1080, 720);
        StartPosition = FormStartPosition.CenterScreen;

        var toolbar = new FlowLayoutPanel
        {
            Dock = DockStyle.Top,
            AutoSize = true,
            Padding = new Padding(8),
            WrapContents = true,
        };
        toolbar.Controls.Add(new Label { Text = "Bedrock version:", AutoSize = true, Padding = new Padding(0, 7, 0, 0) });
        toolbar.Controls.Add(targetBox);
        toolbar.Controls.Add(openTargetButton);
        toolbar.Controls.Add(refreshButton);
        toolbar.Controls.Add(searchBox);
        toolbar.Controls.Add(searchButton);

        // The list fills the page and the buttons sit under it.
        var catalogButtons = new FlowLayoutPanel { Dock = DockStyle.Bottom, AutoSize = true, Padding = new Padding(6) };
        catalogButtons.Controls.Add(installButton);
        catalogPage.Controls.Add(catalogView);
        catalogPage.Controls.Add(catalogButtons);

        var installedButtons = new FlowLayoutPanel { Dock = DockStyle.Bottom, AutoSize = true, Padding = new Padding(6) };
        installedButtons.Controls.Add(updateButton);
        installedButtons.Controls.Add(openInstalledButton);
        installedButtons.Controls.Add(reloadInstalledButton);
        installedPage.Controls.Add(installedView);
        installedPage.Controls.Add(installedButtons);

        tabs.TabPages.Add(catalogPage);
        tabs.TabPages.Add(installedPage);

        var footer = new Panel { Dock = DockStyle.Bottom, Height = 130, Padding = new Padding(8) };
        footer.Controls.Add(logBox);

        // Fill first, then the docked edges, so the edges keep their space.
        Controls.Add(tabs);
        Controls.Add(footer);
        Controls.Add(toolbar);
        Controls.Add(statusLabel);

        targetBox.SelectedIndexChanged += (_, _) => UpdateButtons();
        openTargetButton.Click += (_, _) => OpenTargetFolder();
        refreshButton.Click += (_, _) => RefreshAll(searchBox.Text);
        searchButton.Click += async (_, _) => await RefreshCatalogAsync(searchBox.Text);
        searchBox.KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Enter)
            {
                e.SuppressKeyPress = true;
                _ = RefreshCatalogAsync(searchBox.Text);
            }
        };
        catalogView.SelectedIndexChanged += (_, _) => UpdateButtons();
        installedView.SelectedIndexChanged += (_, _) => UpdateButtons();
        installedView.DoubleClick += (_, _) => OpenSelectedInstallFolder();
        installButton.Click += (_, _) => InstallSelected();
        updateButton.Click += (_, _) => UpdateSelected();
        openInstalledButton.Click += (_, _) => OpenSelectedInstallFolder();
        reloadInstalledButton.Click += async (_, _) => await RefreshInstalledAsync();
        Load += async (_, _) =>
        {
            FillTargets();
            await RefreshAllAsync("");
        };
    }

    private static ListView MakeList(string[] headers, int[] widths)
    {
        var view = new ListView
        {
            Dock = DockStyle.Fill,
            View = View.Details,
            FullRowSelect = true,
            MultiSelect = false,
            HideSelection = false,
        };
        for (int i = 0; i < headers.Length; i++) view.Columns.Add(headers[i], widths[i]);
        return view;
    }

    private void FillTargets()
    {
        targets = Core.DetectTargets();
        targetBox.Items.Clear();
        foreach (var target in targets)
            targetBox.Items.Add(target.Label + (target.Exists ? "" : " (folder not there yet)"));
        int pick = targets.FindIndex(t => t.Exists);
        if (pick < 0 && targets.Count > 0) pick = 0;
        if (pick >= 0) targetBox.SelectedIndex = pick;
        if (targets.Count == 0) Log("No Windows Bedrock folder was found on this PC.");
    }

    private VersionTarget? SelectedTarget()
    {
        int index = targetBox.SelectedIndex;
        return index >= 0 && index < targets.Count ? targets[index] : null;
    }

    private Pack? SelectedPack()
        => catalogView.SelectedItems.Count > 0 ? catalogView.SelectedItems[0].Tag as Pack : null;

    private InstallRecord? SelectedInstall()
        => installedView.SelectedItems.Count > 0 ? installedView.SelectedItems[0].Tag as InstallRecord : null;

    /** Catalog first, so the installed list can use the page before asking by id. */
    private async Task RefreshAllAsync(string query)
    {
        await RefreshCatalogAsync(query);
        await RefreshInstalledAsync();
    }

    private async void RefreshAll(string query)
    {
        await RefreshAllAsync(query);
    }

    private async Task RefreshCatalogAsync(string query)
    {
        try
        {
            statusLabel.Text = "Loading the catalog ...";
            catalog = await api.ListPacksAsync(query);
            catalogById = new Dictionary<string, Pack>();
            foreach (var pack in catalog) catalogById[pack.Id] = pack;

            catalogView.BeginUpdate();
            catalogView.Items.Clear();
            foreach (var pack in catalog)
            {
                var item = new ListViewItem(pack.Name) { Tag = pack };
                item.SubItems.Add(pack.Resolution.Length > 0 ? pack.Resolution : "-");
                item.SubItems.Add(Sizes.Human(pack.FileSize));
                item.SubItems.Add(ShortTime(pack.UpdatedAt));
                item.SubItems.Add(pack.Id);
                catalogView.Items.Add(item);
            }
            catalogView.EndUpdate();
            statusLabel.Text = catalog.Count + " pack(s) in the catalog.";
            UpdateButtons();
        }
        catch (Exception error)
        {
            statusLabel.Text = "The catalog did not load.";
            Log("Cannot load the catalog: " + error.Message);
        }
    }

    private async Task RefreshInstalledAsync()
    {
        try
        {
            // The history is shared with sakura-hook, which also writes Java and
            // phone rows. This client only handles Bedrock, so other rows are not
            // shown and cannot be updated by mistake here.
            installs = Core.History(settings.HistoryFile).Where(i => i.Target == "bedrock").ToList();
            checkProblems.Clear();

            // A pack that is not on the first catalog page is asked for by id, so
            // an older install is still compared instead of shown as missing.
            var byId = new Dictionary<string, Pack?>();
            foreach (var install in installs)
            {
                if (install.PackId.Length == 0 || catalogById.ContainsKey(install.PackId) || byId.ContainsKey(install.PackId))
                    continue;
                try
                {
                    byId[install.PackId] = await api.PackAsync(install.PackId);
                }
                catch (Exception error)
                {
                    byId[install.PackId] = null;
                    checkProblems[install.PackId] = error.Message;
                }
            }

            stateByLine.Clear();
            int newer = 0;
            installedView.BeginUpdate();
            installedView.Items.Clear();
            foreach (var install in installs)
            {
                string state;
                if (install.PackId.Length == 0)
                {
                    state = "-";
                }
                else if (checkProblems.TryGetValue(install.PackId, out var problem))
                {
                    state = "check failed";
                    Log("Cannot check " + install.PackName + ": " + problem);
                }
                else
                {
                    Pack? pack = null;
                    if (!catalogById.TryGetValue(install.PackId, out pack) && byId.TryGetValue(install.PackId, out var found))
                        pack = found;
                    int code = Core.UpdateState(install.Time, install.PackId, pack?.UpdatedAt ?? "", pack != null);
                    state = code switch
                    {
                        1 => "newer file",
                        0 => "current",
                        2 => "not listed",
                        _ => "-",
                    };
                    if (code == 1) newer++;
                }
                stateByLine[install.Raw] = state;
                var item = new ListViewItem(install.PackName) { Tag = install };
                item.SubItems.Add(state);
                item.SubItems.Add(install.Target);
                item.SubItems.Add(ShortTime(install.Time));
                item.SubItems.Add(FolderOf(install.File));
                installedView.Items.Add(item);
            }
            installedView.EndUpdate();

            installedPage.Text = newer == 0
                ? "Installed (" + installs.Count + ")"
                : "Installed (" + installs.Count + " \u00B7 " + newer + " newer)";
            Text = "Sakura Bedrock Client " + App.Version
                + (newer == 0 ? "" : " \u00B7 " + newer + " newer file" + (newer == 1 ? "" : "s"));
            UpdateButtons();
        }
        catch (Exception error)
        {
            Log("Cannot read the installed list: " + error.Message);
        }
    }

    private void UpdateButtons()
    {
        bool hasTarget = SelectedTarget() != null;
        var pack = SelectedPack();
        installButton.Enabled = hasTarget && pack != null;
        openTargetButton.Enabled = hasTarget;
        installButton.Text = pack != null && installs.Any(i => i.PackId == pack.Id) ? "Install again / update" : "Install pack";

        var install = SelectedInstall();
        openInstalledButton.Enabled = install != null && Directory.Exists(FolderOf(install.File));
        updateButton.Enabled = install != null
            && stateByLine.TryGetValue(install.Raw, out var state) && state == "newer file";
    }

    private async void InstallSelected()
    {
        var pack = SelectedPack();
        var target = SelectedTarget();
        if (pack == null || target == null) return;
        var existing = installs.FirstOrDefault(i => i.PackId == pack.Id);
        await ApplyPackAsync(pack, target.Folder, existing);
    }

    private async void UpdateSelected()
    {
        var install = SelectedInstall();
        if (install == null) return;
        try
        {
            Pack? pack = null;
            if (install.PackId.Length > 0 && !catalogById.TryGetValue(install.PackId, out pack))
                pack = await api.PackAsync(install.PackId);
            if (pack == null)
            {
                Log("The catalog has no record of " + install.PackName + ", so there is no file to fetch.");
                return;
            }
            // An update goes to the folder the install lives in, not the folder
            // in the box: the old file is there and the history line names it.
            await ApplyPackAsync(pack, FolderOf(install.File), install);
        }
        catch (Exception error)
        {
            Log("Update failed for " + install.PackName + ": " + error.Message);
        }
    }

    private async Task ApplyPackAsync(Pack pack, string folder, InstallRecord? existing)
    {
        installButton.Enabled = false;
        updateButton.Enabled = false;
        UseWaitCursor = true;
        statusLabel.Text = "Downloading " + pack.Name + " ...";
        Log("Downloading " + pack.Name + " (" + Sizes.Human(pack.FileSize) + ") ...");
        try
        {
            string installed;
            try
            {
                string download = await api.DownloadAsync(pack, folder);
                installed = await Task.Run(() => Core.Install(download, folder, pack.Name, pack.Id));
            }
            catch (Exception error)
            {
                statusLabel.Text = "Nothing changed.";
                Log((existing == null ? "Install failed for " : "Update failed for ") + pack.Name + ": " + error.Message);
                return;
            }
            // The file is in place now. A history problem must not say the install
            // failed, because the pack did change on disk.
            string action = existing == null ? "Installed" : "Updated";
            Log(action + " " + pack.Name + " -> " + installed);
            statusLabel.Text = action + " " + pack.Name + ".";
            try
            {
                string when = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
                if (existing == null)
                {
                    Core.HistoryAdd(settings.HistoryFile, when, installed, pack.Name, pack.Id, api.BaseUrl);
                }
                else
                {
                    Core.HistoryReplace(settings.HistoryFile, existing.Raw, when, installed, pack.Name, pack.Id, api.BaseUrl);
                    string note = Core.RemoveOld(existing.File, installed);
                    if (note.Length > 0) Log(note);
                }
            }
            catch (Exception error)
            {
                Log("The file is in place, but the history could not be written: " + error.Message);
            }
            await RefreshInstalledAsync();
        }
        finally
        {
            UseWaitCursor = false;
            UpdateButtons();
        }
    }

    private void OpenTargetFolder()
    {
        var target = SelectedTarget();
        if (target == null) return;
        try
        {
            Directory.CreateDirectory(target.Folder);
        }
        catch (Exception error)
        {
            Log("Cannot create the folder: " + error.Message);
            return;
        }
        OpenFolder(target.Folder);
    }

    private void OpenSelectedInstallFolder()
    {
        var install = SelectedInstall();
        if (install == null) return;
        string folder = FolderOf(install.File);
        if (!Directory.Exists(folder))
        {
            Log("Folder not found: " + folder);
            return;
        }
        OpenFolder(folder);
    }

    private void OpenFolder(string folder)
    {
        try
        {
            Process.Start(new ProcessStartInfo("explorer.exe", "\"" + folder + "\"") { UseShellExecute = true });
        }
        catch (Exception error)
        {
            Log("Cannot open the folder: " + error.Message + " Open it yourself: " + folder);
        }
    }

    private static string FolderOf(string file)
        => Path.GetDirectoryName(file) ?? file;

    private static string ShortTime(string iso)
        => iso.Length >= 16 ? iso.Substring(0, 16).Replace('T', ' ') : "-";

    private void Log(string line)
    {
        logBox.AppendText(line + Environment.NewLine);
    }
}
