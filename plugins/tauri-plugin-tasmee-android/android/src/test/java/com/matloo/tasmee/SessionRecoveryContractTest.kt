package com.matloo.tasmee

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger

class SessionRecoveryContractTest {
  @Test
  fun `only one concurrent native take can reserve startup`() {
    val gate = SessionStartGate()
    val ready = CountDownLatch(8)
    val start = CountDownLatch(1)
    val done = CountDownLatch(8)
    val winners = AtomicInteger(0)

    repeat(8) {
      Thread {
        ready.countDown()
        start.await()
        try {
          if (gate.tryBegin()) winners.incrementAndGet()
        } finally {
          done.countDown()
        }
      }.start()
    }
    ready.await()
    start.countDown()
    done.await()

    assertEquals(1, winners.get())
    assertFalse(gate.complete())
    assertTrue(gate.tryBegin())
    gate.abort()
  }

  @Test
  fun `cancel during native startup rejects that start and releases the gate`() {
    val gate = SessionStartGate()
    assertTrue(gate.tryBegin())
    assertTrue(gate.requestCancel())
    assertTrue(gate.complete())
    assertFalse(gate.requestCancel())
    assertTrue(gate.tryBegin())
    assertFalse(gate.complete())
  }

  @Test
  fun `capture resources stop and release at most once across competing cleanup paths`() {
    val stops = AtomicInteger(0)
    val recorderReleases = AtomicInteger(0)
    val effectReleases = AtomicInteger(0)
    val cleanup = CaptureCleanup(
      stopRecorder = { stops.incrementAndGet() },
      releaseRecorder = { recorderReleases.incrementAndGet() },
      releaseEffect = { effectReleases.incrementAndGet() },
    )

    cleanup.stop()
    cleanup.release()
    cleanup.release()

    assertEquals(1, stops.get())
    assertEquals(1, recorderReleases.get())
    assertEquals(1, effectReleases.get())
  }
}
