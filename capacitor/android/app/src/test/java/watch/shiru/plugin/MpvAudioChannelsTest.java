package watch.shiru.plugin;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * JVM unit tests for 5.1 surround detection gating Dialogue Boost in MpvPlayer.
 */
public class MpvAudioChannelsTest {

  @Test
  public void detects51SurroundLayouts() {
    assertTrue(MpvPlayer.is51ChannelSpec("5.1", 6));
    assertTrue(MpvPlayer.is51ChannelSpec("5.1(side)", 6));
    assertTrue(MpvPlayer.is51ChannelSpec("5.1(back)", 6));
    assertTrue(MpvPlayer.is51ChannelSpec("fl-fr-fc-lfe-bl-br", 6));
    assertTrue(MpvPlayer.is51ChannelSpec("fl-fr-fc-lfe-sl-sr", 6));
    assertTrue(MpvPlayer.is51ChannelSpec("", 6));
    assertTrue(MpvPlayer.is51ChannelSpec(null, 6));
    assertTrue(MpvPlayer.is51ChannelSpec("unknown6", 6));
  }

  @Test
  public void rejectsNon51Layouts() {
    assertFalse(MpvPlayer.is51ChannelSpec("stereo", 2));
    assertFalse(MpvPlayer.is51ChannelSpec("2.0", 2));
    assertFalse(MpvPlayer.is51ChannelSpec("mono", 1));
    assertFalse(MpvPlayer.is51ChannelSpec("2.1", 3));
    assertFalse(MpvPlayer.is51ChannelSpec("5.0(side)", 5));
    assertFalse(MpvPlayer.is51ChannelSpec("6.0", 6));
    assertFalse(MpvPlayer.is51ChannelSpec("7.1", 8));
    assertFalse(MpvPlayer.is51ChannelSpec("", 2));
    assertFalse(MpvPlayer.is51ChannelSpec(null, 0));
  }
}
