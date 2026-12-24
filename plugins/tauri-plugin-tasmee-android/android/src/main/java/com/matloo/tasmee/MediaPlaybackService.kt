package com.matloo.tasmee

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log

private fun MediaMetadataState.toSystemMetadata(): MediaMetadata {
  val builder = MediaMetadata.Builder()
    .putString(MediaMetadata.METADATA_KEY_TITLE, title.ifBlank { "متلو — متلو" })
    .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
    .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
  coverUrl?.takeIf { it.isNotBlank() }?.let { uri ->
    builder
      .putString(MediaMetadata.METADATA_KEY_ART_URI, uri)
      .putString(MediaMetadata.METADATA_KEY_ALBUM_ART_URI, uri)
  }
  if (durationMs > 0L) {
    builder.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs)
  }
  return builder.build()
}

class MediaPlaybackService : Service() {
  private lateinit var session: MediaSession
  private var foregroundStarted = false

  override fun onCreate() {
    super.onCreate()
    instance = this
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "تشغيل التلاوات",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "أزرار التحكم بالتلاوة الصوتية"
        setShowBadge(false)
      }
      manager.createNotificationChannel(channel)
    }
    session = MediaSession(this, "Matloo")
    session.setCallback(
      object : MediaSession.Callback() {
        override fun onPlay() {
          dispatchMediaControlAction("play")
        }
        override fun onPause() {
          dispatchMediaControlAction("pause")
        }
        override fun onStop() {
          dispatchMediaControlAction("stop")
        }
        override fun onSkipToNext() {
          dispatchMediaControlAction("next")
        }
        override fun onSkipToPrevious() {
          dispatchMediaControlAction("previous")
        }
      },
      Handler(Looper.getMainLooper()),
    )
    session.isActive = true
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STATE -> handleState(
        intent.getStringExtra(EXTRA_STATE) ?: "stopped",
        intent.getLongExtra(EXTRA_POSITION, 0L),
      )
      ACTION_CONTROL -> {
        val action = intent.getStringExtra(EXTRA_ACTION) ?: return START_STICKY
        dispatchMediaControlAction(action)
      }
    }
    return START_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    if (instance === this) {
      instance = null
    }
    MediaPlaybackState.isPlaying = false
    session.isActive = false
    session.release()
    super.onDestroy()
  }

  private fun dispatchMediaControlAction(action: String) {
    if (!MediaPlaybackState.dispatch(action)) {
      Log.w("MatlooMediaSession", "Could not dispatch media action: $action")
    }
  }

  private fun handleState(state: String, positionMs: Long) {
    MediaPlaybackState.positionMs = positionMs
    val metadata = MediaPlaybackState.metadata
    when (MediaPlaybackStatus.fromWire(state) ?: MediaPlaybackStatus.Stopped) {
      MediaPlaybackStatus.Playing -> {
        MediaPlaybackState.isPlaying = true
        session.setMetadata(metadata.toSystemMetadata())
        session.setPlaybackState(playbackState(PlaybackState.STATE_PLAYING, positionMs))
        startForegroundCompat(buildNotification("playing"))
      }
      MediaPlaybackStatus.Paused -> {
        MediaPlaybackState.isPlaying = false
        session.setMetadata(metadata.toSystemMetadata())
        session.setPlaybackState(playbackState(PlaybackState.STATE_PAUSED, positionMs))
        startForegroundCompat(buildNotification("paused"))
      }
      MediaPlaybackStatus.Stopped -> stopPlayback()
    }
  }

  fun applyMetadata(metadata: MediaMetadataState) {
    session.setMetadata(metadata.toSystemMetadata())
    if (foregroundStarted) {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val state = if (MediaPlaybackState.isPlaying) "playing" else "paused"
      manager.notify(NOTIFICATION_ID, buildNotification(state))
    }
  }

  fun stopPlayback() {
    MediaPlaybackState.isPlaying = false
    session.setPlaybackState(playbackState(PlaybackState.STATE_STOPPED, 0L))
    session.isActive = false
    foregroundStarted = false
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun startForegroundCompat(notification: Notification) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    foregroundStarted = true
  }

  private fun playbackState(state: Int, positionMs: Long): PlaybackState {
    val actions = PlaybackState.ACTION_PLAY or
      PlaybackState.ACTION_PAUSE or
      PlaybackState.ACTION_PLAY_PAUSE or
      PlaybackState.ACTION_SKIP_TO_NEXT or
      PlaybackState.ACTION_SKIP_TO_PREVIOUS or
      PlaybackState.ACTION_STOP
    return PlaybackState.Builder()
      .setActions(actions)
      .setState(state, positionMs, if (state == PlaybackState.STATE_PLAYING) 1f else 0f)
      .build()
  }

  private fun buildNotification(state: String): Notification {
    val metadata = MediaPlaybackState.metadata
    val builder = Notification.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_media_play)
      .setContentTitle(metadata.title.ifBlank { "متلو — متلو" })
      .setContentText(
        if (metadata.artist.isBlank()) metadata.album else "${metadata.artist} • ${metadata.album}",
      )
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(state == "playing")
      .setOnlyAlertOnce(true)
      .addAction(
        Notification.Action.Builder(
          android.R.drawable.ic_media_previous,
          "السابق",
          actionIntent("previous"),
        ).build(),
      )
      .addAction(
        Notification.Action.Builder(
          if (state == "playing") android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
          if (state == "playing") "إيقاف مؤقت" else "تشغيل",
          actionIntent(if (state == "playing") "pause" else "play"),
        ).build(),
      )
      .addAction(
        Notification.Action.Builder(
          android.R.drawable.ic_media_next,
          "التالي",
          actionIntent("next"),
        ).build(),
      )
      .setStyle(
        Notification.MediaStyle()
          .setMediaSession(session.sessionToken)
          .setShowActionsInCompactView(0, 1, 2),
      )
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    if (launch != null) {
      builder.setContentIntent(
        PendingIntent.getActivity(
          this,
          0,
          launch,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        ),
      )
    }
    return builder.build()
  }

  private fun actionIntent(action: String): PendingIntent {
    val intent = Intent(this, MediaPlaybackService::class.java).apply {
      this.action = ACTION_CONTROL
      putExtra(EXTRA_ACTION, action)
    }
    return PendingIntent.getService(
      this,
      action.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  companion object {
    private const val CHANNEL_ID = "matloo_playback"
    private const val NOTIFICATION_ID = 4102
    private const val ACTION_STATE = "com.matloo.tasmee.action.STATE"
    private const val ACTION_CONTROL = "com.matloo.tasmee.action.CONTROL"
    private const val EXTRA_STATE = "state"
    private const val EXTRA_POSITION = "position"
    private const val EXTRA_ACTION = "action"

    @Volatile private var instance: MediaPlaybackService? = null

    fun updateMetadata(context: Context, metadata: MediaMetadataState) {
      MediaPlaybackState.metadata = metadata
      instance?.let { svc ->
        Handler(Looper.getMainLooper()).post { svc.applyMetadata(metadata) }
      }
    }

    fun updatePlayback(context: Context, state: String, positionMs: Long) {
      MediaPlaybackState.positionMs = positionMs
      if (state == "playing" || state == "paused") {
        MediaPlaybackState.isPlaying = state == "playing"
        val svc = instance
        if (svc != null) {
          Handler(Looper.getMainLooper()).post { svc.handleState(state, positionMs) }
          return
        }
        val intent = Intent(context, MediaPlaybackService::class.java).apply {
          action = ACTION_STATE
          putExtra(EXTRA_STATE, state)
          putExtra(EXTRA_POSITION, positionMs)
        }
        context.startForegroundService(intent)
      } else {
        MediaPlaybackState.isPlaying = false
        instance?.let { svc ->
          Handler(Looper.getMainLooper()).post { svc.stopPlayback() }
        }
        context.stopService(Intent(context, MediaPlaybackService::class.java))
      }
    }
  }
}
