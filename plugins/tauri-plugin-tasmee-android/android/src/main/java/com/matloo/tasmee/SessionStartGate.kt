package com.matloo.tasmee

/** Serializes native take startup and lets cancellation invalidate a pending start. */
internal class SessionStartGate {
  private var starting = false
  private var cancellationRequested = false

  @Synchronized
  fun tryBegin(): Boolean {
    if (starting) return false
    starting = true
    cancellationRequested = false
    return true
  }

  /** Returns true when a start is in progress and should abort before publishing its take. */
  @Synchronized
  fun requestCancel(): Boolean {
    if (!starting) return false
    cancellationRequested = true
    return true
  }

  /** Returns true if cancellation won the race with startup. Always releases the gate. */
  @Synchronized
  fun complete(): Boolean {
    val cancelled = cancellationRequested
    starting = false
    cancellationRequested = false
    return cancelled
  }

  @Synchronized
  fun abort() {
    starting = false
    cancellationRequested = false
  }
}
