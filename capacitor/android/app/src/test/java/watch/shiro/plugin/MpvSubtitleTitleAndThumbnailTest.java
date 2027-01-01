package watch.shiro.plugin;

import org.junit.Test;

import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class MpvSubtitleTitleAndThumbnailTest {

  @Test
  public void subtitleTitleIsTheNameAsItWasGiven() {
    assertEquals("Za\u017c\u00f3\u0142\u0107 g\u0119\u015bl\u0105", MpvPlayer.subtitleTitle("Za\u017c\u00f3\u0142\u0107 g\u0119\u015bl\u0105.srt", "x"));
    assertEquals("\u846c\u9001\u306e\u30d5\u30ea\u30fc\u30ec\u30f3\u300c1\u8a71\u300d!", MpvPlayer.subtitleTitle("\u846c\u9001\u306e\u30d5\u30ea\u30fc\u30ec\u30f3\u300c1\u8a71\u300d!.ASS", "x"));
    assertEquals("Only a known ending goes", "Show v1.5", MpvPlayer.subtitleTitle("Show v1.5", "x"));
    assertEquals("a b", MpvPlayer.subtitleTitle("a\r\n\u0000b.vtt", "x"));
    assertEquals(250, MpvPlayer.subtitleTitle(new String(new char[400]).replace('\0', 'a'), "x").length());
    assertEquals("safe", MpvPlayer.subtitleTitle(" \n ", "safe"));
    assertEquals("safe", MpvPlayer.subtitleTitle(null, "safe"));
  }

  @Test
  public void aJumpThatLandsLateStillGivesItsPicture() {
    AtomicInteger asked = new AtomicInteger();
    assertTrue(MpvPlayer.awaitLanding(() -> asked.incrementAndGet() > 5, () -> false, 10_000L, 0L));
  }

  @Test
  public void aJumpThatHasNotLandedGivesNone() {
    assertFalse(MpvPlayer.awaitLanding(() -> false, () -> false, 60L, 10L));
  }

  @Test
  public void givesWayToTheNextRequest() {
    long start = System.nanoTime();
    assertFalse(MpvPlayer.awaitLanding(() -> false, () -> true, 60_000L, 40L));
    assertTrue((System.nanoTime() - start) / 1_000_000L < 30_000L);
  }
}
