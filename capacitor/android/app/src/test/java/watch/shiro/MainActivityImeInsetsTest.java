package watch.shiro;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

/**
 * JVM unit tests for IME bottom-padding deduplication in MainActivity.
 */
public class MainActivityImeInsetsTest {

  @Test
  public void returnsZeroWhenKeyboardHidden() {
    assertEquals(0, MainActivity.computeWebViewParentBottomPadding(false, 958, 0));
    assertEquals(0, MainActivity.computeWebViewParentBottomPadding(false, 958, 958));
    assertEquals(0, MainActivity.computeWebViewParentBottomPadding(false, 0, 0));
  }

  @Test
  public void appliesFullImePaddingWhenNoAncestorPadded() {
    assertEquals(958, MainActivity.computeWebViewParentBottomPadding(true, 958, 0));
    assertEquals(958, MainActivity.computeWebViewParentBottomPadding(true, 958, -10));
  }

  @Test
  public void avoidsDoublePaddingWhenDecorViewAlreadyPadded() {
    assertEquals(0, MainActivity.computeWebViewParentBottomPadding(true, 958, 958));
    assertEquals(0, MainActivity.computeWebViewParentBottomPadding(true, 958, 1000));
  }

  @Test
  public void appliesOnlyRemainingPaddingWhenPartiallyPadded() {
    assertEquals(358, MainActivity.computeWebViewParentBottomPadding(true, 958, 600));
  }

  @Test
  public void handlesZeroOrNegativeImeInset() {
    assertEquals(0, MainActivity.computeWebViewParentBottomPadding(true, 0, 0));
    assertEquals(0, MainActivity.computeWebViewParentBottomPadding(true, -20, 0));
  }
}
