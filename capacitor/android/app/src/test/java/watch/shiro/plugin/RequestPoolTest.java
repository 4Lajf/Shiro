package watch.shiro.plugin;

import org.junit.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class RequestPoolTest {

  @Test
  public void slowRequestsDoNotHoldUpTheOthersBelowTheLimit() throws Exception {
    ThreadPoolExecutor pool = RequestPool.create(6, 2);
    CountDownLatch started = new CountDownLatch(6);
    CountDownLatch answered = new CountDownLatch(1);
    CountDownLatch done = new CountDownLatch(8);
    Runnable slow = () -> {
      started.countDown();
      try { answered.await(20, TimeUnit.SECONDS); } catch (InterruptedException ignored) {}
      done.countDown();
    };
    try {
      for (int i = 0; i < 6; i++) pool.execute(slow);
      assertTrue("All six run at once", started.await(10, TimeUnit.SECONDS));
      pool.execute(slow);
      pool.execute(slow);
      assertEquals("Never more threads than the limit", 6, pool.getPoolSize());
      assertEquals(2, pool.getQueue().size());
      try {
        pool.execute(slow);
        fail("One more than can wait is refused");
      } catch (RejectedExecutionException expected) {}
      answered.countDown();
      assertTrue("Those that waited run too", done.await(10, TimeUnit.SECONDS));
    } finally {
      answered.countDown();
      pool.shutdownNow();
    }
  }

  @Test
  public void idleThreadsEnd() {
    ThreadPoolExecutor pool = RequestPool.create(6, 2);
    try {
      assertTrue(pool.allowsCoreThreadTimeOut());
    } finally {
      pool.shutdownNow();
    }
  }
}
