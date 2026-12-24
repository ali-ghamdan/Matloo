package com.matloo.tasmee

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaPlaybackContractTest {
  @Test
  fun `all native media actions map to one stable wire action`() {
    val actions = listOf(
      "play" to MediaControlAction.Play,
      "pause" to MediaControlAction.Pause,
      "toggle" to MediaControlAction.Toggle,
      "stop" to MediaControlAction.Stop,
      "next" to MediaControlAction.Next,
      "previous" to MediaControlAction.Previous,
    )

    actions.forEach { (wireValue, expected) ->
      assertEquals(expected, MediaControlAction.fromWire(wireValue))
      assertEquals(wireValue, expected.wireValue)
    }
    assertNull(MediaControlAction.fromWire("seek"))
    assertNull(MediaControlAction.fromWire(null))
  }

  @Test
  fun `playback states accept only the bridge contract values`() {
    assertEquals(MediaPlaybackStatus.Playing, MediaPlaybackStatus.fromWire("playing"))
    assertEquals(MediaPlaybackStatus.Paused, MediaPlaybackStatus.fromWire("paused"))
    assertEquals(MediaPlaybackStatus.Stopped, MediaPlaybackStatus.fromWire("stopped"))
    assertNull(MediaPlaybackStatus.fromWire("buffering"))
    assertNull(MediaPlaybackStatus.fromWire(null))
  }

  @Test
  fun `dispatch forwards exactly one known action and rejects unknown values`() {
    val received = mutableListOf<String>()
    val previousListener = MediaPlaybackState.listener
    try {
      MediaPlaybackState.listener = { action -> received += action }
      assertTrue(MediaPlaybackState.dispatch("next"))
      assertTrue(MediaPlaybackState.dispatch("previous"))
      assertFalse(MediaPlaybackState.dispatch("seek"))
      assertEquals(listOf("next", "previous"), received)
    } finally {
      MediaPlaybackState.listener = previousListener
    }
  }

  @Test
  fun `dispatch does not report success without an active listener`() {
    val previousListener = MediaPlaybackState.listener
    try {
      MediaPlaybackState.listener = null
      assertFalse(MediaPlaybackState.dispatch("play"))
      assertFalse(MediaPlaybackState.dispatch("unknown"))
    } finally {
      MediaPlaybackState.listener = previousListener
    }
  }

  @Test
  fun `metadata contract preserves title reciter album art uri and duration`() {
    val metadata = MediaMetadataState(
      title = "سورة الفاتحة",
      artist = "محمود خليل الحصري",
      album = "حفص عن عاصم",
      coverUrl = "https://example.test/reciter.webp",
      durationMs = 42_000L,
    )

    assertEquals("سورة الفاتحة", metadata.title)
    assertEquals("محمود خليل الحصري", metadata.artist)
    assertEquals("حفص عن عاصم", metadata.album)
    assertEquals("https://example.test/reciter.webp", metadata.coverUrl)
    assertEquals(42_000L, metadata.durationMs)
  }
}
