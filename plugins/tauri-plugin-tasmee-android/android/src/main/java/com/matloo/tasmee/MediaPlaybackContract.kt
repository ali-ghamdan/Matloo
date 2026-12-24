package com.matloo.tasmee

internal enum class MediaControlAction(val wireValue: String) {
  Play("play"),
  Pause("pause"),
  Toggle("toggle"),
  Stop("stop"),
  Next("next"),
  Previous("previous");

  companion object {
    fun fromWire(value: String?): MediaControlAction? =
      entries.firstOrNull { it.wireValue == value }
  }
}

internal enum class MediaPlaybackStatus(val wireValue: String) {
  Playing("playing"),
  Paused("paused"),
  Stopped("stopped");

  companion object {
    fun fromWire(value: String?): MediaPlaybackStatus? =
      entries.firstOrNull { it.wireValue == value }
  }
}

data class MediaMetadataState(
  val title: String = "",
  val artist: String = "",
  val album: String = "",
  val coverUrl: String? = null,
  val durationMs: Long = 0L,
)

internal object MediaPlaybackState {
  @Volatile var isPlaying: Boolean = false
  @Volatile var metadata: MediaMetadataState = MediaMetadataState()
  @Volatile var positionMs: Long = 0L
  @Volatile var listener: ((String) -> Unit)? = null

  fun dispatch(action: String): Boolean {
    val parsed = MediaControlAction.fromWire(action) ?: return false
    val currentListener = listener ?: return false
    currentListener(parsed.wireValue)
    return true
  }
}
