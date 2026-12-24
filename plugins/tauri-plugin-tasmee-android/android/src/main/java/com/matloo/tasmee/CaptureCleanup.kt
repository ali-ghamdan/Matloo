package com.matloo.tasmee

import java.util.concurrent.atomic.AtomicBoolean

/** Idempotent AudioRecord/effect cleanup shared by finish, cancel and capture-finally. */
internal class CaptureCleanup(
  private val stopRecorder: () -> Unit,
  private val releaseRecorder: () -> Unit,
  private val releaseEffect: () -> Unit,
) {
  private val stopped = AtomicBoolean(false)
  private val released = AtomicBoolean(false)

  fun stop() {
    if (stopped.compareAndSet(false, true)) {
      runCatching(stopRecorder)
    }
  }

  fun release() {
    if (!released.compareAndSet(false, true)) return
    stop()
    runCatching(releaseRecorder)
    runCatching(releaseEffect)
  }
}
