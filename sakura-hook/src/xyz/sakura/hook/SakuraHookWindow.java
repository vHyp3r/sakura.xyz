package xyz.sakura.hook;

import java.awt.BorderLayout;
import java.awt.CardLayout;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.FlowLayout;
import java.awt.Font;
import java.awt.GridLayout;
import java.awt.event.ActionEvent;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.BoxLayout;
import javax.swing.ButtonGroup;
import javax.swing.JButton;
import javax.swing.JComboBox;
import javax.swing.JFileChooser;
import javax.swing.JFrame;
import javax.swing.JLabel;
import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JSplitPane;
import javax.swing.JTable;
import javax.swing.JTextArea;
import javax.swing.JTextField;
import javax.swing.JToggleButton;
import javax.swing.ListSelectionModel;
import javax.swing.SwingUtilities;
import javax.swing.SwingWorker;
import javax.swing.ToolTipManager;
import javax.swing.table.AbstractTableModel;
import javax.swing.table.JTableHeader;

/** The desktop window: catalog on one view, install history on the other. */
public final class SakuraHookWindow extends JFrame {
  private static final long serialVersionUID = 1L;

  // Palette taken from the prototype and the site.
  private static final Color BG = new Color(0x0b0b10);
  private static final Color HEADER = new Color(0x09090d);
  private static final Color PANEL = new Color(0x101016);
  private static final Color FIELD = new Color(0x181820);
  private static final Color LINE = new Color(38, 39, 50);
  private static final Color TEXT = new Color(0xf3f4f6);
  private static final Color MUTED = new Color(0xa1a1aa);
  private static final Color DIM = new Color(0x71717a);
  private static final Color PINK = new Color(0xec4899);
  private static final Color PINK_PALE = new Color(0xf9a8d4);
  private static final Color PINK_DARK = new Color(0x3d1730);

  private final Config config;
  private final Thumbnails thumbs;
  private final CatalogModel model = new CatalogModel();
  private final InstalledModel installedModel = new InstalledModel();
  /** The newer-file count from the last check, or -1 while the check runs. */
  private int newerCount = -1;
  private final JTable table = new JTable(model);
  private final JTable installedTable = new JTable(installedModel);
  private final JTextField search = new JTextField(20);
  private final JComboBox<String> targetBox = new JComboBox<>();
  private final JTextField folder = new JTextField(26);
  private final JTextArea log = new JTextArea(5, 60);
  private final JLabel status = new JLabel("Ready.");
  private final JLabel installedHint = new JLabel(" ");
  private final JLabel catalogCount = new JLabel(" ");
  private final JButton installButton = new JButton("Install");
  private final JButton updateInstalledButton = new JButton("Update pack");
  private final JButton openInstalledButton = new JButton("Open folder");
  private final JToggleButton catalogTab = new JToggleButton("Catalog");
  private final JToggleButton installedTab = new JToggleButton("Installed");
  private final CardLayout cards = new CardLayout();
  private final JPanel views = new JPanel(cards);

  private SakuraHookWindow(Config config) {
    super("Sakura.hook " + Main.VERSION);
    this.config = config;
    this.thumbs = new Thumbnails(config.apiBase(), () -> SwingUtilities.invokeLater(table::repaint));
    buildUi();
    refresh();
    refreshInstalled();
  }

  static void show(Config config) {
    SwingUtilities.invokeLater(() -> new SakuraHookWindow(config).setVisible(true));
  }

  private void buildUi() {
    setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
    JPanel content = new JPanel(new BorderLayout());
    content.setBackground(BG);
    setContentPane(content);
    content.add(buildHeader(), BorderLayout.NORTH);

    views.setBackground(BG);
    views.add(buildCatalogView(), "catalog");
    views.add(buildInstalledView(), "installed");
    content.add(views, BorderLayout.CENTER);
    content.add(buildFooter(), BorderLayout.SOUTH);

    cards.show(views, "catalog");
    setMinimumSize(new Dimension(900, 560));
    setSize(1060, 700);
    setLocationRelativeTo(null);
  }

  private JPanel buildHeader() {
    JPanel header = new JPanel(new BorderLayout());
    header.setBackground(HEADER);
    header.setBorder(BorderFactory.createCompoundBorder(
        BorderFactory.createMatteBorder(0, 0, 1, 0, LINE),
        BorderFactory.createEmptyBorder(10, 16, 10, 16)));

    JPanel left = new JPanel(new FlowLayout(FlowLayout.LEFT, 8, 0));
    left.setOpaque(false);
    JLabel brand = new JLabel("Sakura.hook");
    brand.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 16));
    brand.setForeground(TEXT);
    JLabel version = new JLabel("v" + Main.VERSION);
    version.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
    version.setForeground(PINK_PALE);
    left.add(brand);
    left.add(version);
    left.add(Box.createHorizontalStrut(6));

    ButtonGroup group = new ButtonGroup();
    group.add(catalogTab);
    group.add(installedTab);
    catalogTab.setSelected(true);
    for (JToggleButton tab : new JToggleButton[] {catalogTab, installedTab}) {
      tab.setFocusPainted(false);
      tab.setOpaque(true);
      tab.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 12));
      tab.setBorder(BorderFactory.createEmptyBorder(6, 12, 6, 12));
      tab.addItemListener((event) -> paintTabs());
      left.add(tab);
    }
    paintTabs();
    catalogTab.addActionListener((event) -> cards.show(views, "catalog"));
    installedTab.addActionListener((event) -> {
      refreshInstalled();
      cards.show(views, "installed");
    });

    JLabel catalog = new JLabel(config.apiBase());
    catalog.setFont(new Font(Font.MONOSPACED, Font.PLAIN, 11));
    catalog.setForeground(DIM);
    catalog.setToolTipText("Catalog URL");

    header.add(left, BorderLayout.WEST);
    header.add(catalog, BorderLayout.EAST);
    return header;
  }

  /**
   * Puts the newer-file count where it shows without a click: the window title and
   * the Installed tab. A count of -1 means the check has not answered yet, so the
   * window does not claim zero newer files before it knows.
   */
  private void paintNewerCount() {
    String title = "Sakura.hook " + Main.VERSION;
    if (newerCount < 0) {
      installedTab.setText("Installed (" + installedModel.getRowCount() + ")");
      setTitle(title);
      return;
    }
    installedTab.setText("Installed (" + installedModel.getRowCount() + " · " + newerCount + " newer)");
    setTitle(newerCount == 0 ? title
        : title + " · " + newerCount + " newer file" + (newerCount == 1 ? "" : "s"));
  }

  private void paintTabs() {
    for (JToggleButton tab : new JToggleButton[] {catalogTab, installedTab}) {
      tab.setBackground(tab.isSelected() ? PINK_DARK : FIELD);
      tab.setForeground(tab.isSelected() ? PINK_PALE : MUTED);
    }
  }

  private JPanel buildFooter() {
    JPanel footer = new JPanel(new BorderLayout());
    footer.setBackground(BG);

    log.setEditable(false);
    log.setBackground(new Color(0x07070b));
    log.setForeground(MUTED);
    log.setCaretColor(MUTED);
    log.setFont(new Font(Font.MONOSPACED, Font.PLAIN, 11));
    log.setBorder(BorderFactory.createEmptyBorder(6, 10, 6, 10));
    JScrollPane logScroll = styledScroll(log);
    logScroll.setPreferredSize(new Dimension(10, 92));
    footer.add(logScroll, BorderLayout.CENTER);
    footer.add(buildStatusBar(), BorderLayout.SOUTH);
    return footer;
  }

  private JPanel buildStatusBar() {
    JPanel bar = new JPanel(new BorderLayout());
    bar.setBackground(HEADER);
    bar.setBorder(BorderFactory.createCompoundBorder(
        BorderFactory.createMatteBorder(1, 0, 0, 0, LINE),
        BorderFactory.createEmptyBorder(6, 16, 6, 16)));

    status.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
    status.setForeground(MUTED);
    catalogCount.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
    catalogCount.setForeground(DIM);

    JLabel home = new JLabel(config.directory().toString());
    home.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
    home.setForeground(DIM);

    bar.add(status, BorderLayout.WEST);
    bar.add(catalogCount, BorderLayout.CENTER);
    bar.add(home, BorderLayout.EAST);
    return bar;
  }

  private JPanel buildCatalogView() {
    JPanel view = new JPanel(new BorderLayout(0, 0));
    view.setBackground(BG);

    JPanel top = new JPanel(new GridLayout(0, 1, 0, 10));
    top.setOpaque(false);
    top.setBorder(BorderFactory.createEmptyBorder(14, 18, 10, 18));

    JLabel kicker = new JLabel("CATALOG");
    kicker.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 10));
    kicker.setForeground(PINK_PALE);

    JPanel searchRow = new JPanel(new FlowLayout(FlowLayout.LEFT, 8, 0));
    searchRow.setOpaque(false);
    styleField(search);
    search.setToolTipText("Search packs by name, tag or uploader");
    searchRow.add(search);
    JButton find = secondaryButton("Search");
    find.addActionListener(this::onSearch);
    search.addActionListener(this::onSearch);
    searchRow.add(find);

    top.add(kicker);
    top.add(searchRow);

    styleTable(table, 40);
    table.getColumnModel().getColumn(0).setMinWidth(54);
    table.getColumnModel().getColumn(0).setMaxWidth(54);
    table.getColumnModel().getColumn(0).setPreferredWidth(54);
    table.getColumnModel().getColumn(0).setResizable(false);
    table.getColumnModel().getColumn(0).setCellRenderer(new ThumbCell(thumbs, LINE));
    table.getColumnModel().getColumn(1).setPreferredWidth(240);
    table.getColumnModel().getColumn(2).setPreferredWidth(60);
    table.getColumnModel().getColumn(3).setPreferredWidth(120);
    JScrollPane tableScroll = styledScroll(table);
    tableScroll.setBorder(BorderFactory.createMatteBorder(1, 0, 0, 0, LINE));

    JSplitPane split = new JSplitPane(JSplitPane.HORIZONTAL_SPLIT, tableScroll, buildSidePanel());
    split.setResizeWeight(1.0);
    split.setBorder(null);
    split.setDividerSize(1);
    split.setBackground(LINE);

    view.add(top, BorderLayout.NORTH);
    view.add(split, BorderLayout.CENTER);
    return view;
  }

  private JPanel buildSidePanel() {
    JPanel side = new JPanel(new BorderLayout());
    side.setBackground(new Color(0x0d0d13));
    side.setPreferredSize(new Dimension(340, 10));

    JPanel controls = new JPanel(new GridLayout(0, 1, 4, 10));
    controls.setBackground(new Color(0x0d0d13));
    controls.setBorder(BorderFactory.createEmptyBorder(14, 16, 10, 16));

    controls.add(sectionLabel("INSTALL TO"));
    for (Targets target : Targets.values()) targetBox.addItem(target.label);
    targetBox.setSelectedIndex(config.target().ordinal());
    targetBox.setBackground(FIELD);
    targetBox.setForeground(TEXT);
    targetBox.addActionListener((event) -> showFolderForTarget());
    controls.add(targetBox);

    controls.add(sectionLabel("FOLDER"));
    JPanel folderRow = new JPanel(new BorderLayout(6, 0));
    folderRow.setOpaque(false);
    styleField(folder);
    JButton browse = secondaryButton("...");
    browse.setToolTipText("Choose a folder");
    browse.addActionListener(this::onBrowse);
    folderRow.add(folder, BorderLayout.CENTER);
    folderRow.add(browse, BorderLayout.EAST);
    controls.add(folderRow);

    installButton.setFocusPainted(false);
    installButton.setOpaque(true);
    installButton.setBackground(PINK);
    installButton.setForeground(new Color(0x1a0712));
    installButton.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 13));
    installButton.setBorder(BorderFactory.createEmptyBorder(10, 14, 10, 14));
    installButton.addActionListener(this::onInstall);
    controls.add(installButton);

    JPanel utility = new JPanel(new FlowLayout(FlowLayout.LEFT, 6, 0));
    utility.setOpaque(false);
    JButton open = secondaryButton("Open folder");
    open.addActionListener(this::onOpenFolder);
    JButton paths = secondaryButton("Show folders");
    paths.addActionListener((event) -> {
      StringBuilder text = new StringBuilder();
      for (Targets target : Targets.values()) {
        text.append(target.key).append(": ").append(config.resolveDir(target)).append('\n');
      }
      text.append("History: ").append(Installs.file(config.directory()));
      JOptionPane.showMessageDialog(this, text.toString(), "Install folders", JOptionPane.INFORMATION_MESSAGE);
    });
    utility.add(open);
    utility.add(paths);
    controls.add(utility);

    side.add(controls, BorderLayout.NORTH);
    return side;
  }

  private JPanel buildInstalledView() {
    JPanel view = new JPanel(new BorderLayout());
    view.setBackground(BG);

    JPanel head = new JPanel(new BorderLayout(12, 0));
    head.setOpaque(false);
    head.setBorder(BorderFactory.createEmptyBorder(16, 20, 12, 20));

    JPanel titles = new JPanel();
    titles.setOpaque(false);
    titles.setLayout(new BoxLayout(titles, BoxLayout.Y_AXIS));
    JLabel title = new JLabel("Installed packs");
    title.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 16));
    title.setForeground(TEXT);
    installedHint.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
    installedHint.setForeground(DIM);
    titles.add(title);
    titles.add(Box.createVerticalStrut(4));
    titles.add(installedHint);

    JPanel actions = new JPanel(new FlowLayout(FlowLayout.RIGHT, 8, 0));
    actions.setOpaque(false);
    JButton reload = secondaryButton("Refresh");
    reload.addActionListener((event) -> refreshInstalled());
    updateInstalledButton.setFocusPainted(false);
    updateInstalledButton.setOpaque(true);
    updateInstalledButton.setBackground(PINK);
    updateInstalledButton.setForeground(new Color(0x1a0712));
    updateInstalledButton.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 12));
    updateInstalledButton.setBorder(BorderFactory.createEmptyBorder(7, 12, 7, 12));
    updateInstalledButton.setToolTipText("Download the newer file for the selected pack");
    updateInstalledButton.setEnabled(false);
    updateInstalledButton.addActionListener((event) -> updateSelectedInstall());
    openInstalledButton.setFocusPainted(false);
    openInstalledButton.setOpaque(true);
    openInstalledButton.setBackground(FIELD);
    openInstalledButton.setForeground(PINK_PALE);
    openInstalledButton.setBorder(BorderFactory.createCompoundBorder(
        BorderFactory.createLineBorder(new Color(0x7a2b52)),
        BorderFactory.createEmptyBorder(6, 12, 6, 12)));
    openInstalledButton.setEnabled(false);
    openInstalledButton.addActionListener((event) -> openSelectedInstall());
    actions.add(reload);
    actions.add(updateInstalledButton);
    actions.add(openInstalledButton);

    head.add(titles, BorderLayout.WEST);
    head.add(actions, BorderLayout.EAST);

    styleTable(installedTable, 30);
    installedTable.getColumnModel().getColumn(0).setPreferredWidth(210);
    installedTable.getColumnModel().getColumn(1).setPreferredWidth(110);
    installedTable.getColumnModel().getColumn(2).setPreferredWidth(130);
    installedTable.getColumnModel().getColumn(3).setPreferredWidth(120);
    installedTable.getColumnModel().getColumn(4).setPreferredWidth(360);
    installedTable.getSelectionModel().setSelectionMode(ListSelectionModel.SINGLE_SELECTION);
    installedTable.getSelectionModel().addListSelectionListener((event) -> {
      if (!event.getValueIsAdjusting()) paintInstalledButtons();
    });
    installedTable.addMouseListener(new MouseAdapter() {
      @Override
      public void mouseClicked(MouseEvent event) {
        if (event.getClickCount() == 2) openSelectedInstall();
      }
    });

    view.add(head, BorderLayout.NORTH);
    view.add(styledScroll(installedTable), BorderLayout.CENTER);
    return view;
  }

  private void refreshInstalled() {
    List<Installs.Entry> entries = Installs.read(config.directory());
    installedModel.setEntries(entries);
    installedTable.clearSelection();
    paintInstalledButtons();
    // The count from the last check is stale now, so the window stops claiming one
    // until the new check answers.
    newerCount = -1;
    paintNewerCount();
    installedHint.setText(entries.isEmpty()
        ? "No installs yet. Install a pack from the Catalog view."
        : entries.size() + " install(s) from " + Installs.file(config.directory()));
    paintTabs();
    if (!entries.isEmpty()) loadUpdates(entries);
  }

  /** Asks the catalog which installs have a newer file, off the event thread. */
  private void loadUpdates(List<Installs.Entry> entries) {
    new SwingWorker<List<Updates.Row>, Void>() {
      @Override
      protected List<Updates.Row> doInBackground() throws Exception {
        return Updates.rows(entries, new SakuraApi(config.apiBase()));
      }

      @Override
      protected void done() {
        try {
          List<Updates.Row> rows = get();
          installedModel.setUpdateRows(rows);
          long behind = rows.stream().filter(Updates.Row::isNewer).count();
          newerCount = (int) behind;
          paintNewerCount();
          long unchecked = rows.stream().filter((row) -> row.problem != null).count();
          installedHint.setText(entries.size() + " install(s) from " + Installs.file(config.directory())
              + (behind == 0 ? "" : " · " + behind + " with a newer file")
              + (unchecked == 0 ? "" : " · " + unchecked + " not checked"));
          if (behind > 0) {
            write(behind + " install(s) have a newer file. Select one and press Update pack, or run --update <n>.");
          }
          // A pack the catalog could not answer for is unknown, not missing.
          for (Updates.Row row : rows) {
            if (row.problem != null) write("Cannot check " + row.install.packName + ": " + row.problem);
          }
        } catch (Exception error) {
          Throwable cause = error.getCause() instanceof Exception ? error.getCause() : error;
          write("Cannot compare the installs with the catalog: " + cause.getMessage());
        }
      }
    }.execute();
  }

  /** The buttons follow the selection and what the catalog said about that row. */
  private void paintInstalledButtons() {
    int row = installedTable.getSelectedRow();
    openInstalledButton.setEnabled(row >= 0);
    updateInstalledButton.setEnabled(row >= 0 && installedModel.canUpdate(row));
    if (row >= 0 && !installedModel.canUpdate(row)) {
      Updates.Row chosen = installedModel.updateAt(row);
      if (chosen == null) {
        updateInstalledButton.setToolTipText("The update check is still running.");
      } else if (chosen.problem != null) {
        updateInstalledButton.setToolTipText("The catalog did not answer for this pack: " + chosen.problem);
      } else if (chosen != null && chosen.pack == null) {
        updateInstalledButton.setToolTipText("The catalog has no record of this pack, so there is no file to fetch.");
      } else {
        updateInstalledButton.setToolTipText("This install already matches the catalog.");
      }
    } else {
      updateInstalledButton.setToolTipText("Download the newer file for the selected pack");
    }
  }

  /** Downloads the newer file for the selected install, off the event thread. */
  private void updateSelectedInstall() {
    int row = installedTable.getSelectedRow();
    if (row < 0) {
      status.setText("Select an install first.");
      return;
    }
    Updates.Row chosen = installedModel.updateAt(row);
    if (chosen == null) {
      status.setText("The update check has not finished yet.");
      return;
    }
    if (!chosen.isNewer()) {
      status.setText("This install has no newer file.");
      return;
    }
    String name = chosen.install.packName;
    updateInstalledButton.setEnabled(false);
    status.setText("Updating " + name + " ...");
    write("Updating " + name + " from " + config.apiBase() + " ...");
    new SwingWorker<Updates.Applied, Void>() {
      @Override
      protected Updates.Applied doInBackground() throws Exception {
        return Updates.apply(chosen, new SakuraApi(config.apiBase()), config);
      }

      @Override
      protected void done() {
        try {
          Updates.Applied applied = get();
          status.setText("Updated " + name + ".");
          write("Done: " + applied.file());
          if (applied.oldFileNote() != null) write(applied.oldFileNote());
          refreshInstalled();
        } catch (Exception error) {
          Throwable cause = error.getCause() instanceof Exception ? error.getCause() : error;
          // Nothing was written, so the row keeps its state and the button comes back.
          status.setText("Update failed.");
          write("Cannot update " + name + ": " + cause.getMessage());
          paintInstalledButtons();
        }
      }
    }.execute();
  }

  private void openSelectedInstall() {
    int row = installedTable.getSelectedRow();
    if (row < 0) {
      status.setText("Select an install first.");
      return;
    }
    Installs.Entry entry = installedModel.at(row);
    Path target = entry.folder();
    String problem = Installs.open(target);
    if (problem != null) {
      status.setText("Could not open the folder.");
      write(problem);
      return;
    }
    status.setText("Opened " + target);
    write("Opened " + target);
  }

  private void onSearch(ActionEvent event) {
    refresh();
  }

  private void refresh() {
    String query = search.getText().trim();
    status.setText("Loading ...");
    write("Reading " + config.apiBase() + (query.isEmpty() ? "" : " for \"" + query + "\""));
    new SwingWorker<List<Pack>, Void>() {
      @Override
      protected List<Pack> doInBackground() throws Exception {
        return new SakuraApi(config.apiBase()).listPacks(query, 100);
      }

      @Override
      protected void done() {
        try {
          List<Pack> packs = get();
          thumbs.reset();
          model.setPacks(packs);
          status.setText(packs.size() + " pack(s).");
          catalogCount.setText(packs.size() + " in the catalog");
          write("Found " + packs.size() + " pack(s).");
        } catch (Exception error) {
          Throwable cause = error.getCause() instanceof Exception ? error.getCause() : error;
          status.setText("Could not read the catalog.");
          write("Error: " + cause.getMessage());
        }
      }
    }.execute();
  }

  private void onBrowse(ActionEvent event) {
    JFileChooser chooser = new JFileChooser();
    chooser.setFileSelectionMode(JFileChooser.DIRECTORIES_ONLY);
    Path current = currentFolder();
    if (current != null && Files.isDirectory(current)) chooser.setCurrentDirectory(current.toFile());
    if (chooser.showOpenDialog(this) == JFileChooser.APPROVE_OPTION) {
      folder.setText(chooser.getSelectedFile().getAbsolutePath());
    }
  }

  private void onOpenFolder(ActionEvent event) {
    Path dir = currentFolder();
    String problem = Installs.open(dir);
    if (problem != null) {
      status.setText("Could not open the folder.");
      write(problem);
      return;
    }
    write("Opened " + dir);
  }

  private void onInstall(ActionEvent event) {
    int row = table.getSelectedRow();
    if (row < 0) {
      status.setText("Select a pack first.");
      return;
    }
    Pack pack = model.packAt(row);
    Targets target = Targets.values()[targetBox.getSelectedIndex()];
    Path dir = currentFolder();
    if (dir == null) {
      JOptionPane.showMessageDialog(this, target.note(), "Folder not available", JOptionPane.WARNING_MESSAGE);
      return;
    }
    if (target.isJava() && !pack.hasJavaFile) {
      JOptionPane.showMessageDialog(this, "This pack has no Java Edition file yet.\nPick a Bedrock target.",
          "No Java file", JOptionPane.WARNING_MESSAGE);
      return;
    }
    Path destination = dir.resolve(pack.fileName(target.extension));
    boolean replace = false;
    if (Files.exists(destination)) {
      int answer = JOptionPane.showConfirmDialog(this,
          "Replace " + destination.getFileName() + "?", "Already installed", JOptionPane.YES_NO_OPTION);
      if (answer != JOptionPane.YES_OPTION) return;
      replace = true;
    }

    config.setTarget(target);
    config.setSavedDir(target, dir);
    config.save();
    installButton.setEnabled(false);
    status.setText("Installing " + pack.name + " ...");
    write("Installing " + pack.name + " to " + dir);

    boolean force = replace;
    new SwingWorker<Path, Void>() {
      @Override
      protected Path doInBackground() throws Exception {
        return new SakuraApi(config.apiBase()).download(pack, target, dir, force);
      }

      @Override
      protected void done() {
        installButton.setEnabled(true);
        try {
          Path installed = get();
          config.recordInstall(pack, target, installed, config.apiBase());
          Plugins.load(config.pluginsDir()).packInstalled(pack, installed);
          refreshInstalled();
          status.setText("Installed " + pack.name + ".");
          write("Done: " + installed);
        } catch (Exception error) {
          Throwable cause = error.getCause() instanceof Exception ? error.getCause() : error;
          status.setText("Install failed.");
          write("Error: " + cause.getMessage());
        }
      }
    }.execute();
  }

  private void showFolderForTarget() {
    Targets target = Targets.values()[targetBox.getSelectedIndex()];
    Path dir = config.resolveDir(target);
    folder.setText(dir == null ? "" : dir.toString());
  }

  private Path currentFolder() {
    String text = folder.getText().trim();
    return text.isEmpty() ? config.resolveDir(Targets.values()[targetBox.getSelectedIndex()]) : Path.of(text);
  }

  private void write(String line) {
    log.append(line + System.lineSeparator());
    log.setCaretPosition(log.getDocument().getLength());
  }

  private static JLabel sectionLabel(String text) {
    JLabel label = new JLabel(text);
    label.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 10));
    label.setForeground(DIM);
    return label;
  }

  private static JButton secondaryButton(String text) {
    JButton button = new JButton(text);
    button.setFocusPainted(false);
    button.setOpaque(true);
    button.setBackground(FIELD);
    button.setForeground(MUTED);
    button.setBorder(BorderFactory.createCompoundBorder(
        BorderFactory.createLineBorder(LINE),
        BorderFactory.createEmptyBorder(5, 10, 5, 10)));
    return button;
  }

  private static void styleField(JTextField field) {
    field.setBackground(FIELD);
    field.setForeground(TEXT);
    field.setCaretColor(PINK_PALE);
    field.setBorder(BorderFactory.createCompoundBorder(
        BorderFactory.createLineBorder(LINE),
        BorderFactory.createEmptyBorder(8, 10, 8, 10)));
  }

  private static void styleTable(JTable target, int rowHeight) {
    target.setBackground(PANEL);
    target.setForeground(TEXT);
    target.setGridColor(new Color(24, 24, 32));
    target.setShowVerticalLines(false);
    target.setShowHorizontalLines(true);
    target.setRowHeight(rowHeight);
    target.setSelectionBackground(PINK_DARK);
    target.setSelectionForeground(Color.WHITE);
    target.setFillsViewportHeight(true);
    target.setSelectionMode(ListSelectionModel.SINGLE_SELECTION);
    target.setAutoCreateRowSorter(false);
    JTableHeader header = target.getTableHeader();
    header.setBackground(HEADER);
    header.setForeground(DIM);
    header.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 11));
    header.setBorder(BorderFactory.createMatteBorder(0, 0, 1, 0, LINE));
    ToolTipManager.sharedInstance().registerComponent(target);
  }

  private static JScrollPane styledScroll(javax.swing.JComponent target) {
    JScrollPane scroll = new JScrollPane(target);
    scroll.getViewport().setBackground(PANEL);
    scroll.setBackground(BG);
    scroll.setBorder(BorderFactory.createMatteBorder(1, 0, 0, 0, LINE));
    return scroll;
  }

  /** The catalog table shows the fields a person checks before an install. */
  private static final class CatalogModel extends AbstractTableModel {
    private static final long serialVersionUID = 1L;
    private static final String[] COLUMNS = {"", "Name", "Res", "Uploader", "Downloads", "Rating"};
    private final List<Pack> packs = new ArrayList<>();

    void setPacks(List<Pack> next) {
      packs.clear();
      packs.addAll(next);
      fireTableDataChanged();
    }

    Pack packAt(int row) {
      return packs.get(row);
    }

    @Override
    public int getRowCount() {
      return packs.size();
    }

    @Override
    public int getColumnCount() {
      return COLUMNS.length;
    }

    @Override
    public String getColumnName(int column) {
      return COLUMNS[column];
    }

    @Override
    public Object getValueAt(int row, int column) {
      Pack pack = packs.get(row);
      return switch (column) {
        case 0 -> pack;
        case 1 -> pack.name;
        case 2 -> pack.resolution.isBlank() ? "-" : pack.resolution;
        case 3 -> pack.uploader;
        case 4 -> pack.downloads;
        case 5 -> pack.ratingCount == 0 ? "-" : String.format("%.1f (%d)", pack.ratingAverage, pack.ratingCount);
        default -> "";
      };
    }
  }

  /** One row per line in installed.txt: pack, update state, target, date, folder. */
  private static final class InstalledModel extends AbstractTableModel {
    private static final long serialVersionUID = 1L;
    private static final String[] COLUMNS = {"Pack", "Update", "Target", "Date", "Folder"};
    private final List<Installs.Entry> entries = new ArrayList<>();
    private List<Updates.Row> updates = List.of();

    void setEntries(List<Installs.Entry> next) {
      entries.clear();
      entries.addAll(next);
      updates = List.of();
      fireTableDataChanged();
    }

    /** The catalog answer for the same rows, once the check is done. */
    void setUpdateRows(List<Updates.Row> next) {
      updates = next;
      fireTableDataChanged();
    }

    Installs.Entry at(int row) {
      return entries.get(row);
    }

    /** The catalog answer for the row, or null while the check is running. */
    Updates.Row updateAt(int row) {
      return row < updates.size() ? updates.get(row) : null;
    }

    boolean canUpdate(int row) {
      Updates.Row chosen = updateAt(row);
      return chosen != null && chosen.isNewer();
    }

    @Override
    public int getRowCount() {
      return entries.size();
    }

    @Override
    public int getColumnCount() {
      return COLUMNS.length;
    }

    @Override
    public String getColumnName(int column) {
      return COLUMNS[column];
    }

    @Override
    public Object getValueAt(int row, int column) {
      Installs.Entry entry = entries.get(row);
      Path target = entry.folder();
      return switch (column) {
        case 0 -> entry.packName;
        case 1 -> row < updates.size() ? updates.get(row).state() : "-";
        case 2 -> entry.target.label;
        case 3 -> entry.when();
        case 4 -> (target == null ? "-" : target.toString()) + (entry.folderExists() ? "" : "  (missing)");
        default -> "";
      };
    }
  }
}
