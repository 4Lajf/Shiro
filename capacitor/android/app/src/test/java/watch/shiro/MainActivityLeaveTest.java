package watch.shiro;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * JVM unit tests for telling a screen the app opened itself from the viewer leaving the app in MainActivity.
 */
public class MainActivityLeaveTest {

  @Test
  public void aScreenOverThisOneWasOpenedByTheApp() {
    assertTrue(MainActivity.isOwnScreenOnTop("com.android.permissioncontroller.permission.ui.GrantPermissionsActivity"));
    assertTrue(MainActivity.isOwnScreenOnTop("watch.shiro.plugin.QrScannerActivity"));
  }

  @Test
  public void theViewerLeavesWhenThisScreenIsStillTheTopOne() {
    assertFalse(MainActivity.isOwnScreenOnTop("watch.shiro.MainActivity"));
    assertFalse(MainActivity.isOwnScreenOnTop(null));
  }
}
