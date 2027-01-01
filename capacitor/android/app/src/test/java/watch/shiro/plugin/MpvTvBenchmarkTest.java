package watch.shiro.plugin;

import org.junit.Test;

import kotlin.Pair;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Unit tests for Android TV decode benchmark heuristics and micro-benchmark runner in MpvPlayer. */
public class MpvTvBenchmarkTest {

  @Test
  public void softwareCodecNamesAreIdentifiedAccurately() {
    assertTrue(MpvPlayer.isSoftwareCodecName("OMX.google.hevc.decoder"));
    assertTrue(MpvPlayer.isSoftwareCodecName("c2.android.hevc.decoder"));
    assertTrue(MpvPlayer.isSoftwareCodecName("OMX.ffmpeg.hevc.decoder"));
    assertTrue(MpvPlayer.isSoftwareCodecName("OMX.SEC.hevc.sw.dec"));
    assertTrue(MpvPlayer.isSoftwareCodecName(""));
    assertTrue(MpvPlayer.isSoftwareCodecName(null));

    assertFalse(MpvPlayer.isSoftwareCodecName("c2.mtk.hevc.decoder"));
    assertFalse(MpvPlayer.isSoftwareCodecName("OMX.qcom.video.decoder.hevc"));
    assertFalse(MpvPlayer.isSoftwareCodecName("c2.amlogic.hevc.decoder.awesome"));
  }

  @Test
  public void thirtyTwoBitDirectDrawSlowTvRecommendsTvFriendlyEvenIfOmxListsHevc() {
    // 32-bit TV forces hwdec=no in drawsStraightToScreen mode, so OMX HEVC cannot be used.
    MpvPlayer.TvBenchmarkVerdict v = MpvPlayer.evaluateTvBenchmark(true, false, true, true, 15.0);
    assertTrue(v.getRecommendTvFriendly());
    assertEquals("tv-friendly", v.getTier());
  }

  @Test
  public void sixtyFourBitTvWithHardwareHevc10BitKeepsDirectPlay() {
    MpvPlayer.TvBenchmarkVerdict v = MpvPlayer.evaluateTvBenchmark(true, true, false, true, 24.0);
    assertFalse(v.getRecommendTvFriendly());
    assertEquals("fast", v.getTier());
  }

  @Test
  public void tvWithoutHardwareHevc10BitDependsOnMeasuredSoftwareThroughput() {
    MpvPlayer.TvBenchmarkVerdict slow = MpvPlayer.evaluateTvBenchmark(true, true, false, false, 19.5);
    assertTrue(slow.getRecommendTvFriendly());
    assertEquals("tv-friendly", slow.getTier());

    MpvPlayer.TvBenchmarkVerdict fast = MpvPlayer.evaluateTvBenchmark(true, true, false, false, 45.0);
    assertFalse(fast.getRecommendTvFriendly());
    assertEquals("fast", fast.getTier());
  }

  @Test
  public void nonTvDevicesNeverRecommendTvFriendly() {
    MpvPlayer.TvBenchmarkVerdict phone = MpvPlayer.evaluateTvBenchmark(false, false, false, false, 8.0);
    assertFalse(phone.getRecommendTvFriendly());
    assertEquals("fast", phone.getTier());
  }

  @Test
  public void softwareTenBitFrameBenchmarkCompletesWithinBudget() {
    Pair<Double, Long> res = MpvPlayer.runSoftware10BitFrameBenchmark(2, 350L);
    assertTrue("estimatedFps should be positive", res.getFirst() > 0.0);
    assertTrue("elapsedMs should be positive", res.getSecond() > 0L);
    assertTrue("elapsedMs should stay bounded", res.getSecond() < 5000L);
  }
}
