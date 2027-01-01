package watch.shiro.plugin;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class MediaHeadTest {
  private static final Map<String, String> KEY = Collections.singletonMap("X-Emby-Token", "secret");
  private static final byte[] MKV = {0x1a, 0x45, (byte) 0xdf, (byte) 0xa3, 1, 0, 0, 0};

  private final Map<String, byte[]> answers = new ConcurrentHashMap<>();
  private ServerSocket server;
  private String base;
  private volatile String gotKey;
  private volatile int asked;

  /** Android's toolkit has no small web server for tests: one connection, one answer. */
  @Before
  public void start() throws IOException {
    server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
    base = "http://127.0.0.1:" + server.getLocalPort();
    Thread thread = new Thread(() -> {
      while (!server.isClosed()) {
        try (Socket socket = server.accept()) {
          answer(socket);
        } catch (IOException ignored) {}
      }
    });
    thread.setDaemon(true);
    thread.start();
  }

  private void answer(Socket socket) throws IOException {
    BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.ISO_8859_1));
    String path = String.valueOf(in.readLine()).split(" ")[1];
    String key = null;
    for (String line = in.readLine(); line != null && !line.isEmpty(); line = in.readLine()) {
      if (line.toLowerCase().startsWith("x-emby-token:")) key = line.substring(line.indexOf(':') + 1).trim();
    }
    byte[] answer = answers.get(path);
    boolean isMoved = answer != null && new String(answer, StandardCharsets.ISO_8859_1).startsWith("HTTP/");
    if (!isMoved) {
      asked++;
      gotKey = key;
    }
    OutputStream out = socket.getOutputStream();
    if (answer != null && !isMoved) out.write(text("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: " + answer.length + "\r\n\r\n"));
    out.write(answer != null ? answer : text("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
    out.flush();
  }

  @After
  public void stop() throws IOException {
    server.close();
  }

  private void serve(String path, byte[] body) {
    answers.put(path, body);
  }

  private static byte[] text(String text) {
    return text.getBytes(StandardCharsets.ISO_8859_1);
  }

  @Test
  public void listsAndArchivesAreNoVideos() {
    for (String list : new String[] {
        "#EXTM3U\nhttp://other.example/a", "\r\n #extm3u\n", "# mpv EDL v0\nhttp://other.example/a", "ffconcat version 1.0\nfile a", "[playlist]\nFile1=a",
        "[Reference]\nRef1=a", "[InternetShortcut]\nURL=a", "FILE \"a\" WAVE\n", "REM a\n", "<?xml version=\"1.0\"?><MPD a>", "v=0\nc=IN IP4 10.0.0.1", "PK\u0003\u0004aa", "Rar!\u001a\u0007"
    }) assertTrue(list, MediaHead.isReferenceHead(text(list)));
    assertTrue(MediaHead.isReferenceHead(text("\u00ef\u00bb\u00bf#EXTM3U\n")));
    assertTrue(MediaHead.isReferenceHead("\uFEFF#EXTM3U\n".getBytes(StandardCharsets.UTF_16LE)));
    assertTrue(MediaHead.isReferenceHead("\uFEFF#EXTM3U\n".getBytes(StandardCharsets.UTF_16BE)));
  }

  @Test
  public void everythingElseIsTakenForOne() {
    assertFalse(MediaHead.isReferenceHead(new byte[0]));
    assertFalse("not downloaded yet", MediaHead.isReferenceHead(new byte[4096]));
    assertFalse(MediaHead.isReferenceHead(MKV));
    for (String start : new String[] {
        "\0\0\0\u0020ftypisom", "RIFF\u0010\0\0\0AVI LIST", "G@\0\u0010", "\0\0\0\0G@\0\u0010", "OggS\0\u0002", "FLV\u0001\u0005\0", "0&\u00b2u\u008ef\u00cf\u0011", ".RMF\0\0\0\u0012",
        "\0\0\u0001\u00ba", "junk before it \u001aE\u00df\u00a3", "\u00ff\u00fe\u001aE\u00df\u00a3\u0001\0", "\u00ef\u00bb\u00bf\u001aE\u00df\u00a3"
    }) assertFalse(start, MediaHead.isReferenceHead(text(start)));
  }

  @Test
  public void onlyAMatroskaFileMayNameOthers() throws IOException {
    File file = File.createTempFile("shiro-head", ".mkv");
    try {
      Files.write(file.toPath(), MKV);
      assertTrue(MediaHead.inspectFile(file.getPath()).followsReferences);
      Files.write(file.toPath(), text("#EXTM3U\nhttp://other.example/a"));
      assertTrue(MediaHead.inspectFile(file.getPath()).isRefused);
      assertFalse("missing", MediaHead.inspectFile(file.getPath() + "x").isRefused);
      assertTrue(MediaHead.inspectOpened("content://a", new ByteArrayInputStream(text("#EXTM3U\n"))).isRefused);
    } finally {
      file.delete();
    }
  }

  @Test
  public void aStreamIsLookedAtBeforeItIsPlayed() {
    serve("/list.mkv", text("#EXTM3U\nhttp://other.example/a"));
    serve("/real.mkv", MKV);
    assertTrue(MediaHead.inspectStream(base + "/list.mkv", KEY, 5_000).isRefused);
    MediaHead.Verdict real = MediaHead.inspectStream(base + "/real.mkv", KEY, 5_000);
    assertFalse(real.isRefused || real.followsReferences);
    assertEquals(KEY, real.headers);
    assertEquals("secret", gotKey);
  }

  @Test
  public void theKeyStaysWithItsServer() {
    serve("/real.mkv", MKV);
    String other = base.replace("127.0.0.1", "localhost") + "/real.mkv";
    serve("/moved.mkv", text("HTTP/1.1 302 Found\r\nConnection: close\r\nContent-Length: 0\r\nLocation: " + other + "\r\n\r\n"));
    MediaHead.Verdict moved = MediaHead.inspectStream(base + "/moved.mkv", KEY, 5_000);
    assertEquals(other, moved.target);
    assertTrue(moved.headers.isEmpty());
    assertEquals(1, asked);
    assertEquals(null, gotKey);
  }

  @Test
  public void askedForPlaylistsPlay() {
    serve("/own/index.m3u8", text("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key\"\n#EXTINF:1,\n0.ts\n"));
    serve("/far/index.m3u8", text("#EXTM3U\n#EXTINF:1,\nhttp://other.example/0.ts\n"));
    serve("/local/index.m3u8", text("#EXTM3U\n"));
    MediaHead.Verdict own = MediaHead.inspectStream(base + "/own/index.m3u8", KEY, 5_000);
    assertTrue(!own.isRefused && own.followsReferences);
    assertEquals(KEY, own.headers);
    MediaHead.Verdict far = MediaHead.inspectStream(base + "/far/index.m3u8", KEY, 5_000);
    assertTrue(!far.isRefused && far.followsReferences && far.headers.isEmpty());
    assertTrue("a name a stranger chose", MediaHead.inspectStream(base + "/local/index.m3u8", KEY, 5_000).isRefused);
  }

  @Test
  public void aConversionIsNotStartedTwice() {
    serve("/remote/v1/stream/a", MKV);
    assertFalse(MediaHead.inspectStream(base + "/remote/v1/stream/a?start=5&quality=720p", KEY, 5_000).isRefused);
    assertEquals(0, asked);
  }
}
