package watch.shiru.plugin;

import kotlin.Pair;
import org.junit.Test;

import static org.junit.Assert.assertEquals;

/**
 * JVM unit tests for floating miniplayer drag/rotation bounds clamping in MpvPlayer.
 */
public class MpvMiniPositionTest {

  @Test
  public void clampsDraggedPositionInsideSafeInsets() {
    Pair<Integer, Integer> topLeft = MpvPlayer.clampMiniPosition(-80, -40, 540, 304, 2712, 1220, 120, 30, 30, 30);
    assertEquals(Integer.valueOf(120), topLeft.getFirst());
    assertEquals(Integer.valueOf(30), topLeft.getSecond());

    Pair<Integer, Integer> bottomRight = MpvPlayer.clampMiniPosition(3000, 1500, 540, 304, 2712, 1220, 120, 30, 30, 30);
    assertEquals(Integer.valueOf(2142), bottomRight.getFirst());
    assertEquals(Integer.valueOf(886), bottomRight.getSecond());
  }

  @Test
  public void preservesValidInBoundsPosition() {
    Pair<Integer, Integer> mid = MpvPlayer.clampMiniPosition(800, 400, 540, 304, 2712, 1220, 120, 30, 30, 30);
    assertEquals(Integer.valueOf(800), mid.getFirst());
    assertEquals(Integer.valueOf(400), mid.getSecond());
  }

  @Test
  public void handlesOversizedMiniplayerGracefully() {
    Pair<Integer, Integer> small = MpvPlayer.clampMiniPosition(500, 500, 1200, 800, 900, 600, 20, 20, 20, 20);
    assertEquals(Integer.valueOf(20), small.getFirst());
    assertEquals(Integer.valueOf(20), small.getSecond());
  }
}
