package watch.shiro.plugin;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** When the sound output is opened again under a video that stands still. */
public class StuckSoundTest {

  private static int restarts(StuckSound sound, double position, int checks) {
    int count = 0;
    for (int i = 0; i < checks; i++) if (sound.isStuck(position)) count++;
    return count;
  }

  @Test
  public void aVideoThatRunsIsLeftAlone() {
    StuckSound sound = new StuckSound();
    for (int i = 0; i < 60; i++) assertFalse(sound.isStuck(i * 0.5));
  }

  @Test
  public void aVideoThatStandsStillGetsItsSoundOpenedAgain() {
    StuckSound sound = new StuckSound();
    assertFalse("first seen there", sound.isStuck(831.5));
    assertFalse(sound.isStuck(831.5));
    assertFalse(sound.isStuck(831.5));
    assertFalse(sound.isStuck(831.5));
    assertTrue(sound.isStuck(831.5));
  }

  @Test
  public void triesLessOftenWhenThatDoesNotHelpAndAfreshOnceItRan() {
    StuckSound sound = new StuckSound();
    assertEquals(4, restarts(sound, 10, 1 + 4 + 8 + 16 + 32));
    assertFalse(sound.isStuck(11));
    assertEquals(1, restarts(sound, 11, 4));
  }

  @Test
  public void aPauseStartsTheCountAgain() {
    StuckSound sound = new StuckSound();
    assertEquals(0, restarts(sound, 10, 4));
    sound.reset();
    assertEquals(0, restarts(sound, 10, 4));
  }

  @Test
  public void waitingForDataOrASkipIsNotTheSound() {
    assertTrue(StuckSound.isSoundToBlame(false, false, 12, false));
    assertTrue("the last second of the file", StuckSound.isSoundToBlame(false, false, 0.2, true));
    assertFalse("loading", StuckSound.isSoundToBlame(true, false, 12, false));
    assertFalse("skipping", StuckSound.isSoundToBlame(false, true, 12, false));
    assertFalse("nothing to play yet", StuckSound.isSoundToBlame(false, false, 0.2, false));
  }
}
