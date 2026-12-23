package watch.shiru.plugin;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Which devices must draw film frames straight to the screen (see MpvPlayer.drawsStraightToScreen). */
public class MpvDirectDrawTest {

  @Test
  public void only32BitTvsDrawStraightToScreen() {
    assertTrue(MpvPlayer.drawsStraightToScreen(true, false));
    assertFalse(MpvPlayer.drawsStraightToScreen(true, true));
    assertFalse(MpvPlayer.drawsStraightToScreen(false, false));
    assertFalse(MpvPlayer.drawsStraightToScreen(false, true));
  }
}
