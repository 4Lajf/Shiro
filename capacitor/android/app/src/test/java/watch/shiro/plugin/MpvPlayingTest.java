package watch.shiro.plugin;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** When the player holds the sound and the screen, when a closed small window pauses it, and which versions ask before a picture is saved. */
public class MpvPlayingTest {

  @Test
  public void onlyAnOpenVideoThatRunsCountsAsPlaying() {
    assertTrue(MpvPlayer.isVideoPlaying(true, false, false));
    assertFalse("nothing is open", MpvPlayer.isVideoPlaying(false, false, false));
    assertFalse("paused", MpvPlayer.isVideoPlaying(true, true, false));
    assertFalse("at its end", MpvPlayer.isVideoPlaying(true, false, true));
  }

  @Test
  public void onlyAClosedSmallWindowPauses() {
    assertTrue(MpvPlayer.isSmallWindowClosed(false, true, true));
    assertFalse("opened to full size", MpvPlayer.isSmallWindowClosed(false, false, true));
    assertFalse("still small", MpvPlayer.isSmallWindowClosed(true, true, true));
    assertFalse("the screen was turned off", MpvPlayer.isSmallWindowClosed(false, true, false));
  }

  @Test
  public void aVideoThatIsStillLoadingKnowsTheAppWasLeft() {
    MpvPlayer.Leaving leaving = new MpvPlayer.Leaving();
    assertFalse(leaving.isLeft());
    leaving.onStop(false);
    assertTrue("Home, or the screen off", leaving.isLeft());
    leaving.onStart();
    assertFalse("back in the app", leaving.isLeft());

    leaving.onStop(true);
    assertFalse("the screen off over the small window: the next episode still starts", leaving.isLeft());
    leaving.onSmallWindowOver(false, false);
    assertFalse("Android ends the small window with the screen off", leaving.isLeft());
    leaving.onStart();

    leaving.onStop(true);
    leaving.onSmallWindowOver(false, true);
    assertTrue("the small window was closed, told of after the stop", leaving.isLeft());
    leaving.onStart();
    leaving.onStop(false);
    leaving.onSmallWindowOver(false, true);
    assertTrue("and told of before it", leaving.isLeft());
    leaving.onStart();
    leaving.onSmallWindowOver(false, true);
    assertFalse("opened to full size", leaving.isLeft());
  }

  @Test
  public void picturesNeedThePermissionUpToAndroid10() {
    assertTrue(MpvPlayer.needsPicturePermission(24));
    assertTrue(MpvPlayer.needsPicturePermission(29));
    assertFalse(MpvPlayer.needsPicturePermission(30));
  }
}
