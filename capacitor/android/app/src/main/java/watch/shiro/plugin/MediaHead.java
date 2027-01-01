package watch.shiro.plugin;

import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Keeps a list of addresses that only calls itself a video from being opened: libmpv would follow it to another server, with the
 * sign-in headers of the first. The same as the PC's electron/src/main/mpv/mediaHead.js, where the reasons stand.
 */
final class MediaHead {
  static final String NOT_A_VIDEO = "This file only calls itself a video, so it was not opened.";

  private static final int HEAD_BYTES = 4096;
  private static final int MAX_PLAYLIST_BYTES = 1024 * 1024;
  private static final int MAX_REDIRECTS = 5;
  /** An answer that takes longer says nothing: the player is left to wait for it, and follows nothing on its own. */
  static final int STREAM_TIMEOUT_MS = 8_000;

  private static final Pattern LIST_START = Pattern.compile(
      "^(?:#EXTM3U|# mpv EDL|mplayer EDL|ffconcat\\b|\\[(?:playlist|reference|internetshortcut)\\]|RTSPtext|SMILtext"
          + "|(?:CATALOG|CDTEXTFILE|FILE|FLAGS|INDEX|ISRC|PERFORMER|POSTGAP|PREGAP|REM|SONGWRITER|TITLE|TRACK)[ \\t])",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern LIST_WITHIN = Pattern.compile("<(?:MPD|CompositionPlaylist|smil|asx)\\b|(?:^|\\n)c=IN IP", Pattern.CASE_INSENSITIVE);
  private static final int[][] ARCHIVE_STARTS = {
      {0x50, 0x4b, 3, 4}, {0x50, 0x4b, 5, 6}, {0x50, 0x4b, 7, 8}, {0x52, 0x61, 0x72, 0x21, 0x1a, 7}, {0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c},
      {0x1f, 0x8b}, {0xfd, 0x37, 0x7a, 0x58, 0x5a, 0}, {0x42, 0x5a, 0x68}, {0x28, 0xb5, 0x2f, 0xfd}, {0x78, 0x61, 0x72, 0x21}, {0x4d, 0x53, 0x43, 0x46}
  };
  private static final Pattern PLAYLIST_URI = Pattern.compile("URI=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
  private static final Pattern CONVERTED = Pattern.compile("/remote/v1/stream/[^/?]+\\?(?:.*&)?quality=", Pattern.CASE_INSENSITIVE);

  /** What to open: behind a redirect to another server that one's address, without the headers. */
  static final class Verdict {
    final boolean isRefused;
    final String target;
    final Map<String, String> headers;
    final boolean followsReferences;

    Verdict(boolean isRefused, String target, Map<String, String> headers, boolean followsReferences) {
      this.isRefused = isRefused;
      this.target = target;
      this.headers = headers;
      this.followsReferences = followsReferences;
    }
  }

  private static final class StreamHead {
    final byte[] bytes;
    final String url;
    final boolean hasLeft;

    StreamHead(byte[] bytes, String url, boolean hasLeft) {
      this.bytes = bytes;
      this.url = url;
      this.hasLeft = hasLeft;
    }
  }

  private MediaHead() {}

  private static boolean startsWith(byte[] bytes, int... start) {
    if (bytes.length < start.length) return false;
    for (int i = 0; i < start.length; i++) if ((bytes[i] & 0xff) != start[i]) return false;
    return true;
  }

  private static String textOf(byte[] bytes, int from, Charset charset) {
    String text = new String(bytes, from, Math.min(bytes.length, HEAD_BYTES) - from, charset);
    int end = text.indexOf('\0');
    if (end >= 0) text = text.substring(0, end);
    int start = 0;
    while (start < text.length() && Character.isWhitespace(text.charAt(start))) start++;
    return text.substring(start);
  }

  /** Whether these first bytes are of a list, or an archive, and not of a video. Anything unknown is taken for a video. */
  static boolean isReferenceHead(byte[] bytes) {
    for (int[] start : ARCHIVE_STARTS) if (startsWith(bytes, start)) return true;
    if (bytes.length >= 262 && "ustar".equals(new String(bytes, 257, 5, StandardCharsets.ISO_8859_1))) return true;
    String text;
    if (startsWith(bytes, 0xff, 0xfe)) text = textOf(bytes, 2, StandardCharsets.UTF_16LE);
    else if (startsWith(bytes, 0xfe, 0xff)) text = textOf(bytes, 2, StandardCharsets.UTF_16BE);
    else text = textOf(bytes, startsWith(bytes, 0xef, 0xbb, 0xbf) ? 3 : 0, StandardCharsets.ISO_8859_1);
    return LIST_START.matcher(text).find() || LIST_WITHIN.matcher(text).find();
  }

  private static byte[] read(InputStream in, int max, long until) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] chunk = new byte[4096];
    while (out.size() < max && System.currentTimeMillis() < until) {
      int count = in.read(chunk, 0, Math.min(chunk.length, max - out.size()));
      if (count < 0) break;
      out.write(chunk, 0, count);
    }
    return out.toByteArray();
  }

  /** Of a file or of what another app shares; one that cannot be read is for the player to complain about. */
  static Verdict inspectOpened(String target, InputStream opened) {
    byte[] head = new byte[0];
    try (InputStream in = opened) {
      if (in != null) head = read(in, HEAD_BYTES, Long.MAX_VALUE);
    } catch (IOException | RuntimeException ignored) {}
    // A Matroska file can have chapters in the files beside it; those are only ever read as Matroska.
    return new Verdict(isReferenceHead(head), target, Collections.emptyMap(), startsWith(head, 0x1a, 0x45, 0xdf, 0xa3));
  }

  static Verdict inspectFile(String path) {
    InputStream in = null;
    try {
      in = new FileInputStream(path);
    } catch (IOException | RuntimeException ignored) {}
    return inspectOpened(path, in);
  }

  private static boolean isSameServer(URL a, URL b) {
    return a.getProtocol().equalsIgnoreCase(b.getProtocol()) && a.getHost().equalsIgnoreCase(b.getHost())
        && (a.getPort() < 0 ? a.getDefaultPort() : a.getPort()) == (b.getPort() < 0 ? b.getDefaultPort() : b.getPort());
  }

  private static StreamHead readStream(String url, Map<String, String> headers, int max, int timeoutMs) throws IOException {
    long until = System.currentTimeMillis() + timeoutMs;
    URL at = new URL(url);
    boolean hasLeft = false;
    for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
      int left = (int) Math.max(1, until - System.currentTimeMillis());
      HttpURLConnection conn = (HttpURLConnection) at.openConnection();
      try {
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(left);
        conn.setReadTimeout(left);
        if (!hasLeft) for (Map.Entry<String, String> header : headers.entrySet()) conn.setRequestProperty(header.getKey(), header.getValue());
        conn.setRequestProperty("Range", "bytes=0-" + (max - 1));
        conn.setRequestProperty("Accept-Encoding", "identity");
        int status = conn.getResponseCode();
        String location = conn.getHeaderField("Location");
        if (status >= 300 && status < 400 && location != null) {
          URL next = new URL(at, location);
          if (!next.getProtocol().equalsIgnoreCase("http") && !next.getProtocol().equalsIgnoreCase("https")) return null;
          if (!isSameServer(at, next)) hasLeft = true;
          at = next;
          continue;
        }
        if (status < 200 || status >= 300) return null;
        return new StreamHead(read(conn.getInputStream(), max, until), at.toString(), hasLeft);
      } finally {
        conn.disconnect();
      }
    }
    return null;
  }

  /** An HLS address the app itself asked a server for. Its own servers on this device carry names a stranger chose. */
  private static boolean isAskedPlaylist(String url) throws IOException {
    String lower = new URL(url).getPath().toLowerCase(Locale.ROOT);
    return lower.endsWith(".m3u8") && !lower.startsWith("/local/") && !lower.startsWith("/webtorrent/");
  }

  private static boolean staysOnServer(String text, String url) throws IOException {
    List<String> named = new ArrayList<>();
    for (String line : text.split("\\r?\\n")) {
      if (line.startsWith("#")) {
        Matcher found = PLAYLIST_URI.matcher(line);
        while (found.find()) named.add(found.group(1));
      } else if (!line.trim().isEmpty()) named.add(line.trim());
    }
    URL own = new URL(url);
    for (String name : named) if (!isSameServer(own, new URL(own, name))) return false;
    return true;
  }

  static Verdict inspectStream(String url, Map<String, String> headers, int timeoutMs) {
    boolean isPlaylist = false;
    try {
      isPlaylist = isAskedPlaylist(url);
      if (isPlaylist) {
        StreamHead list = readStream(url, headers, MAX_PLAYLIST_BYTES, timeoutMs);
        boolean isOwn = list != null && !list.hasLeft && staysOnServer(new String(list.bytes, StandardCharsets.UTF_8), list.url);
        return new Verdict(false, url, isOwn ? headers : Collections.emptyMap(), true);
      }
      // The PC converts these itself; asking twice would start the conversion twice.
      if (CONVERTED.matcher(url).find()) return new Verdict(false, url, headers, false);
      StreamHead head = readStream(url, headers, HEAD_BYTES, timeoutMs);
      if (head != null) {
        return new Verdict(isReferenceHead(head.bytes), head.hasLeft ? head.url : url, head.hasLeft ? Collections.emptyMap() : headers, false);
      }
    } catch (IOException | RuntimeException ignored) {}
    return new Verdict(false, url, isPlaylist ? Collections.emptyMap() : headers, isPlaylist);
  }
}
