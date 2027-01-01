package watch.shiro.plugin;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Which devices must draw film frames straight to the screen (see MpvPlayer.drawsStraightToScreen), and what mpv is told there. */
public class MpvDirectDrawTest {

  @Test
  public void only32BitTvsDrawStraightToScreen() {
    assertTrue(MpvPlayer.drawsStraightToScreen(true, false));
    assertFalse(MpvPlayer.drawsStraightToScreen(true, true));
    assertFalse(MpvPlayer.drawsStraightToScreen(false, false));
    assertFalse(MpvPlayer.drawsStraightToScreen(false, true));
  }

  @Test
  public void nothingThereNeedsAnIntermediateTexture() {
    Map<String, String> straight = MpvPlayer.pictureOptions(true);
    assertEquals("yes", straight.get("gpu-dumb-mode"));
    assertEquals("format=yuv420p", straight.get("vf")); // 10-bit frames would run at about 2 fps
    assertEquals("yes", straight.get("vd-lavc-fast"));
    assertEquals("nonref", straight.get("vd-lavc-skiploopfilter"));
    assertEquals("vo", straight.get("framedrop"));
    assertFalse(straight.containsKey("tone-mapping"));
    for (String name : new String[] {"shiro-shader-preset", "shiro-tone-mapping", "deband", "shiro-hwdec-mode"}) {
      assertFalse(name, MpvPlayer.takesPictureSetting(name, true));
      assertTrue(name, MpvPlayer.takesPictureSetting(name, false));
    }
    assertTrue(MpvPlayer.takesPictureSetting("sub-delay", true));
  }

  @Test
  public void lowMemFontconfigLimitsScanToBundledAndCjkSymlinks() {
    String tvXml = MpvPlayer.buildFontconfigXml("/data/fonts", "/data/cjk-fonts", true, "/cache/fc");
    assertTrue(tvXml.contains("<dir>/data/fonts</dir>"));
    assertTrue(tvXml.contains("<dir>/data/cjk-fonts</dir>"));
    assertFalse("lowMem TV must not scan all of /system/fonts", tvXml.contains("<dir>/system/fonts</dir>"));
    assertTrue(tvXml.contains("Noto Sans CJK JP"));
    assertTrue(tvXml.contains("Noto Serif CJK JP"));

    String fullXml = MpvPlayer.buildFontconfigXml("/data/fonts", null, false, "/cache/fc");
    assertTrue(fullXml.contains("<dir>/system/fonts</dir>"));
    assertTrue(fullXml.contains("Noto Sans CJK JP"));
  }

  @Test
  public void everyOtherDeviceKeepsItsPicture() {
    Map<String, String> others = MpvPlayer.pictureOptions(false);
    assertEquals("bt.2390", others.get("tone-mapping"));
    assertFalse(others.containsKey("gpu-dumb-mode"));
    assertFalse(others.containsKey("vf"));
  }
}
