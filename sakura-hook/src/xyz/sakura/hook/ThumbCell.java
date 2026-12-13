package xyz.sakura.hook;

import java.awt.Color;
import java.awt.Component;
import java.awt.Font;
import java.awt.FontMetrics;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.Shape;
import java.awt.geom.RoundRectangle2D;
import java.awt.image.BufferedImage;
import javax.swing.JComponent;
import javax.swing.JTable;
import javax.swing.table.TableCellRenderer;

/**
 * The catalog thumbnail: the pack image, or coloured initials when the pack has
 * no image or the image does not load. It matches the rounded tile in the
 * prototype.
 */
final class ThumbCell extends JComponent implements TableCellRenderer {
  private static final long serialVersionUID = 1L;
  private static final int SIZE = 28;

  private final Thumbnails thumbs;
  private final Color border;
  private Pack pack;

  ThumbCell(Thumbnails thumbs, Color border) {
    this.thumbs = thumbs;
    this.border = border;
    setOpaque(true);
  }

  @Override
  public Component getTableCellRendererComponent(JTable table, Object value, boolean isSelected,
      boolean hasFocus, int row, int column) {
    pack = value instanceof Pack ? (Pack) value : null;
    setBackground(isSelected ? table.getSelectionBackground() : table.getBackground());
    return this;
  }

  @Override
  protected void paintComponent(Graphics graphics) {
    Graphics2D g = (Graphics2D) graphics.create();
    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
    g.setColor(getBackground());
    g.fillRect(0, 0, getWidth(), getHeight());
    if (pack != null) {
      int x = (getWidth() - SIZE) / 2;
      int y = (getHeight() - SIZE) / 2;
      Shape tile = new RoundRectangle2D.Float(x + 0.5f, y + 0.5f, SIZE - 1, SIZE - 1, 10, 10);
      Color tint = Thumbnails.tint(pack.id);
      g.clip(tile);
      g.setColor(new Color(tint.getRed(), tint.getGreen(), tint.getBlue(), 40));
      g.fill(tile);
      BufferedImage image = thumbs.image(pack.thumbnailUrl);
      if (image != null) {
        drawCover(g, image, x, y);
      } else {
        drawInitials(g, tint, x, y);
      }
      g.setClip(null);
      g.setColor(border);
      g.draw(tile);
    }
    g.dispose();
  }

  private void drawInitials(Graphics2D g, Color tint, int x, int y) {
    String label = Thumbnails.initials(pack.name);
    g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 11));
    FontMetrics metrics = g.getFontMetrics();
    g.setColor(tint);
    g.drawString(label,
        x + (SIZE - metrics.stringWidth(label)) / 2,
        y + (SIZE - metrics.getHeight()) / 2 + metrics.getAscent());
  }

  // Fill the tile with the middle of the image, as object-fit: cover does.
  private static void drawCover(Graphics2D g, BufferedImage image, int x, int y) {
    double scale = Math.max(SIZE / (double) image.getWidth(), SIZE / (double) image.getHeight());
    int width = (int) Math.ceil(image.getWidth() * scale);
    int height = (int) Math.ceil(image.getHeight() * scale);
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
    g.drawImage(image, x + (SIZE - width) / 2, y + (SIZE - height) / 2, width, height, null);
  }
}
