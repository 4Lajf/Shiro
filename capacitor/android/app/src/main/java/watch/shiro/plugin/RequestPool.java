package watch.shiro.plugin;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Threads for network requests that can each wait half a minute for an answer. */
final class RequestPool {

  private RequestPool() {}

  /**
   * Runs up to {@code threads} requests at once, lets {@code waiting} more wait and refuses the rest. Java starts threads above the
   * core size only once the queue is full, so the core size is the limit itself; idle threads end, as a TV has little memory.
   */
  static ThreadPoolExecutor create(int threads, int waiting) {
    ThreadPoolExecutor pool = new ThreadPoolExecutor(
        threads, threads, 30L, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(waiting)
    );
    pool.allowCoreThreadTimeOut(true);
    return pool;
  }
}
