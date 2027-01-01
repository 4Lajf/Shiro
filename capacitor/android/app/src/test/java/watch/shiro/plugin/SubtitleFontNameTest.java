package watch.shiro.plugin;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;

import static org.junit.Assert.assertEquals;

/** An imported subtitle font is chosen by the family name inside the file (see SubtitleFontName). */
public class SubtitleFontNameTest {

  @Rule
  public TemporaryFolder folder = new TemporaryFolder();

  private static final class Name {
    final int platform;
    final int encoding;
    final int language;
    final int id;
    final byte[] text;

    Name(int platform, int encoding, int language, int id, String text) {
      this.platform = platform;
      this.encoding = encoding;
      this.language = language;
      this.id = id;
      this.text = text.getBytes(platform == 1 ? StandardCharsets.ISO_8859_1 : StandardCharsets.UTF_16BE);
    }
  }

  /** A font file of two tables ("cmap", empty, and "name"); `start` is where the font begins in the file. */
  private static byte[] font(int start, Name... names) throws IOException {
    ByteArrayOutputStream texts = new ByteArrayOutputStream();
    ByteArrayOutputStream table = new ByteArrayOutputStream();
    DataOutputStream t = new DataOutputStream(table);
    t.writeShort(0);
    t.writeShort(names.length);
    t.writeShort(6 + names.length * 12);
    for (Name n : names) {
      for (int v : new int[] {n.platform, n.encoding, n.language, n.id, n.text.length, texts.size()}) t.writeShort(v);
      texts.write(n.text);
    }
    t.write(texts.toByteArray());

    ByteArrayOutputStream file = new ByteArrayOutputStream();
    DataOutputStream f = new DataOutputStream(file);
    f.writeInt(0x00010000);
    f.writeShort(2);
    f.write(new byte[6]);
    int body = start + 12 + 2 * 16;
    f.writeBytes("cmap");
    for (int v : new int[] {0, body, 0}) f.writeInt(v);
    f.writeBytes("name");
    for (int v : new int[] {0, body, table.size()}) f.writeInt(v);
    f.write(table.toByteArray());
    return file.toByteArray();
  }

  private String familyOf(String fileName, byte[] content) throws IOException {
    File file = folder.newFile(fileName);
    Files.write(file.toPath(), content);
    return SubtitleFontName.familyOf(file);
  }

  @Test
  public void theFamilyComesFromTheFileNotFromItsName() throws IOException {
    assertEquals("Comic Sans MS", familyOf("comic.ttf", font(0,
        new Name(1, 0, 0, 1, "Comic Mac"),
        new Name(3, 1, 0x0411, 1, "\u30b3\u30df\u30c3\u30af"),
        new Name(3, 1, 0x0409, 1, "Comic Sans MS"),
        new Name(3, 1, 0x0409, 4, "Comic Sans MS Regular"))));
  }

  @Test
  public void anotherLanguageOrAnOldMacintoshNameWillDo() throws IOException {
    assertEquals("\u6e90\u30ce\u89d2", familyOf("a.otf", font(0, new Name(3, 1, 0x0411, 1, "\u6e90\u30ce\u89d2"))));
    assertEquals("Old Face", familyOf("b.ttf", font(0, new Name(1, 0, 0, 1, "Old Face"))));
  }

  @Test
  public void ofACollectionTheFirstFontIsRead() throws IOException {
    ByteArrayOutputStream file = new ByteArrayOutputStream();
    DataOutputStream out = new DataOutputStream(file);
    out.writeBytes("ttcf");
    for (int v : new int[] {0x00010000, 1, 16}) out.writeInt(v);
    out.write(font(16, new Name(3, 1, 0x0409, 1, "First Gothic")));
    assertEquals("First Gothic", familyOf("gothic.ttc", file.toByteArray()));
  }

  @Test
  public void withoutAFamilyTheFileNameIsUsed() throws IOException {
    assertEquals("My.Font", familyOf("My.Font.ttf", font(0, new Name(3, 1, 0x0409, 4, "Only A Full Name"))));
    assertEquals("empty", familyOf("empty.ttf", new byte[0]));
    byte[] whole = font(0, new Name(3, 1, 0x0409, 1, "Cut Short"));
    assertEquals("cut", familyOf("cut.ttf", Arrays.copyOf(whole, whole.length - 4)));
    byte[] noise = new byte[64];
    Arrays.fill(noise, (byte) 0xFF);
    assertEquals("noise", familyOf("noise.ttf", noise));
  }
}
