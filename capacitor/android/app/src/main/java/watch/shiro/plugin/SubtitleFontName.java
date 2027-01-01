package watch.shiro.plugin;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;

/** The family name a font file gives itself: the player finds a font by it, not by the name of the file. */
final class SubtitleFontName {

  private static final int TAG_COLLECTION = 0x74746366; // "ttcf"
  private static final int TAG_NAME = 0x6E616D65; // "name"
  private static final int FAMILY = 1;
  private static final int MAX_TABLES = 256;

  private SubtitleFontName() {}

  /** The family name, or the file name without its ending when the file does not give one. */
  static String familyOf(File file) {
    try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
      String family = readFamily(in);
      if (!family.isEmpty()) return family;
    } catch (IOException | RuntimeException ignored) {
      // A damaged file: its name is all there is.
    }
    String name = file.getName();
    int dot = name.lastIndexOf('.');
    return dot > 0 ? name.substring(0, dot) : name;
  }

  private static String readFamily(RandomAccessFile in) throws IOException {
    long font = 0;
    if (in.readInt() == TAG_COLLECTION) { // of several fonts in one file, the first
      in.seek(12);
      font = readOffset(in);
    }
    in.seek(font + 4);
    int tables = Math.min(in.readUnsignedShort(), MAX_TABLES);
    for (int i = 0; i < tables; i++) {
      in.seek(font + 12 + i * 16L);
      if (in.readInt() != TAG_NAME) continue;
      in.skipBytes(4); // checksum
      return readFamilyRecord(in, readOffset(in));
    }
    return "";
  }

  private static String readFamilyRecord(RandomAccessFile in, long table) throws IOException {
    in.seek(table + 2);
    int count = in.readUnsignedShort();
    long texts = table + in.readUnsignedShort();
    String best = "";
    int bestRank = 0;
    for (int i = 0; i < count; i++) {
      in.seek(table + 6 + i * 12L);
      int platform = in.readUnsignedShort();
      int encoding = in.readUnsignedShort();
      int language = in.readUnsignedShort();
      int nameId = in.readUnsignedShort();
      int length = in.readUnsignedShort();
      int offset = in.readUnsignedShort();
      int rank = nameId == FAMILY ? rankOf(platform, encoding, language) : 0;
      if (rank <= bestRank) continue;
      byte[] raw = new byte[length];
      in.seek(texts + offset);
      in.readFully(raw);
      Charset charset = platform == 1 ? StandardCharsets.ISO_8859_1 : StandardCharsets.UTF_16BE;
      String text = new String(raw, charset).replace("\0", "").trim();
      if (text.isEmpty()) continue;
      best = text;
      bestRank = rank;
    }
    return best;
  }

  /** English for Windows first, then any other Windows or Unicode name, then the old Macintosh one in Latin letters. */
  private static int rankOf(int platform, int encoding, int language) {
    if (platform == 3 && (encoding == 0 || encoding == 1 || encoding == 10)) return language == 0x0409 ? 4 : 3;
    if (platform == 0) return 2;
    return platform == 1 && encoding == 0 ? 1 : 0;
  }

  private static long readOffset(RandomAccessFile in) throws IOException {
    return in.readInt() & 0xFFFFFFFFL;
  }
}
