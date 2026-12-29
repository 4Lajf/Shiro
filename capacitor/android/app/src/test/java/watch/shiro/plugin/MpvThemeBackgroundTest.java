package watch.shiro.plugin;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

/**
 * JVM unit tests for Dark/AMOLED native background resolution in MpvPlayer.
 */
public class MpvThemeBackgroundTest {

  @Test
  public void resolvesDefaultAndAmoledOpaqueBackgrounds() {
    assertEquals(MpvPlayer.DEFAULT_DARK_BG, MpvPlayer.resolveOpaqueBg("default-dark", null));
    assertEquals(MpvPlayer.AMOLED_BG, MpvPlayer.resolveOpaqueBg("default-amoled", null));
    assertEquals(MpvPlayer.DEFAULT_DARK_BG, MpvPlayer.resolveOpaqueBg("unknown", null));
  }

  @Test
  public void honorsValidCustomHexAndRejectsMalformedValues() {
    assertEquals(0xFF000000, MpvPlayer.resolveOpaqueBg("default-dark", "#000000"));
    assertEquals(0xFF123456, MpvPlayer.resolveOpaqueBg("default-amoled", " #123456 "));
    assertEquals(MpvPlayer.AMOLED_BG, MpvPlayer.resolveOpaqueBg("default-amoled", "hsl(220deg, 5%, 0%)"));
    assertEquals(MpvPlayer.DEFAULT_DARK_BG, MpvPlayer.resolveOpaqueBg("default-dark", "#123"));
  }

  @Test
  public void resolvesMiniContainerBackgroundByPreset() {
    assertEquals(MpvPlayer.AMOLED_BG, MpvPlayer.resolveMiniBg("default-amoled"));
    assertEquals(MpvPlayer.DEFAULT_MINI_BG, MpvPlayer.resolveMiniBg("default-dark"));
    assertEquals(MpvPlayer.DEFAULT_MINI_BG, MpvPlayer.resolveMiniBg(null));
  }
}
