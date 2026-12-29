package watch.shiro;

import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * JVM unit tests for TV remote D-pad sanitization in MainActivity, ensuring
 * remotes advertising SOURCE_JOYSTICK (e.g. Xiaomi RC Consumer Control) bypass
 * Chromium WebView's GamepadList key swallowing while real gamepads pass through.
 */
public class MainActivityDpadTest {

  private static final int XIAOMI_RC_SOURCES =
      InputDevice.SOURCE_KEYBOARD | InputDevice.SOURCE_DPAD | InputDevice.SOURCE_JOYSTICK; // 0x01000311

  @Test
  public void sanitizesXiaomiRcDirectionalAndCenterKeys() {
    for (int code : new int[] {
        KeyEvent.KEYCODE_DPAD_UP,
        KeyEvent.KEYCODE_DPAD_DOWN,
        KeyEvent.KEYCODE_DPAD_LEFT,
        KeyEvent.KEYCODE_DPAD_RIGHT,
        KeyEvent.KEYCODE_DPAD_CENTER
    }) {
      assertTrue(MainActivity.shouldSanitizeDpadKeyEvent(
          true, code, 4, InputDevice.SOURCE_DPAD, XIAOMI_RC_SOURCES, "Xiaomi RC Consumer Control"));
    }
  }

  @Test
  public void sanitizesJoystickOnlyRemoteEvenOnNonTvOrUnknownName() {
    assertTrue(MainActivity.shouldSanitizeDpadKeyEvent(
        false, KeyEvent.KEYCODE_DPAD_DOWN, 4, InputDevice.SOURCE_KEYBOARD, XIAOMI_RC_SOURCES, "BT Dongle"));
  }

  @Test
  public void sanitizesGenericTvRemoteWithoutGamepadSource() {
    assertTrue(MainActivity.shouldSanitizeDpadKeyEvent(
        true, KeyEvent.KEYCODE_DPAD_RIGHT, 2, InputDevice.SOURCE_DPAD, InputDevice.SOURCE_DPAD, "Vendor Input"));
  }

  @Test
  public void leavesRealGamepadUntouched() {
    int xboxSources = InputDevice.SOURCE_GAMEPAD | InputDevice.SOURCE_JOYSTICK | InputDevice.SOURCE_DPAD;
    assertFalse(MainActivity.shouldSanitizeDpadKeyEvent(
        true, KeyEvent.KEYCODE_DPAD_DOWN, 7, InputDevice.SOURCE_DPAD, xboxSources, "Xbox Wireless Controller"));
    assertFalse(MainActivity.shouldSanitizeDpadKeyEvent(
        false, KeyEvent.KEYCODE_DPAD_UP, 7, InputDevice.SOURCE_DPAD, xboxSources, "Wireless Controller"));
  }

  @Test
  public void ignoresVirtualDeviceAndNonDpadKeys() {
    assertFalse(MainActivity.shouldSanitizeDpadKeyEvent(
        true, KeyEvent.KEYCODE_DPAD_DOWN, KeyCharacterMap.VIRTUAL_KEYBOARD,
        InputDevice.SOURCE_KEYBOARD, XIAOMI_RC_SOURCES, "Xiaomi RC Consumer Control"));
    assertFalse(MainActivity.shouldSanitizeDpadKeyEvent(
        true, KeyEvent.KEYCODE_BACK, 4, InputDevice.SOURCE_KEYBOARD, XIAOMI_RC_SOURCES, "Xiaomi RC Consumer Control"));
    assertFalse(MainActivity.shouldSanitizeDpadKeyEvent(
        true, KeyEvent.KEYCODE_VOLUME_UP, 4, InputDevice.SOURCE_KEYBOARD, XIAOMI_RC_SOURCES, "Xiaomi RC Consumer Control"));
  }
}
