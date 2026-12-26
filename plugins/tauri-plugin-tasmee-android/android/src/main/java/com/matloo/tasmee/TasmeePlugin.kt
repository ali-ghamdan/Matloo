package com.matloo.tasmee

import ai.quranlab.tajweedformer.TajweedError
import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import app.tauri.Logger
import app.tauri.PermissionHelper
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class ClientArgs {
  var key: String? = null
  var appId: String? = null
  var appVersion: String? = null
  var storagePath: String? = null
}

@InvokeArg
class ReferenceArgs {
  var key: String? = null
  var appId: String? = null
  var appVersion: String? = null
  var storagePath: String? = null
  var surah: Int = 0
  var ayah: Int = 0
}

@InvokeArg
class PrefetchArgs {
  var key: String? = null
  var appId: String? = null
  var appVersion: String? = null
  var storagePath: String? = null
  var onProgress: Channel? = null
}

@InvokeArg
class SessionArgs {
  var key: String? = null
  var appId: String? = null
  var appVersion: String? = null
  var storagePath: String? = null
  var context: String? = null
  var heads: String? = null
  var onChunk: Channel? = null
  var onEvent: Channel? = null
}

@InvokeArg
class OutcomeArgs {
  var correct: Boolean = false
  var mistakes: Int = 0
  var rules: List<String>? = null
}

@InvokeArg
class ReportArgs {
  var key: String? = null
  var appId: String? = null
  var appVersion: String? = null
  var storagePath: String? = null
  var surah: Int = 0
  var ayahFrom: Int = 0
  var ayahTo: Int = 0
  var outcome: OutcomeArgs? = null
}

@InvokeArg
class MediaMetadataArgs {
  var title: String? = null
  var artist: String? = null
  var album: String? = null
  var coverUrl: String? = null
  var durationMs: Long? = null
}

@InvokeArg
class MediaPlaybackArgs {
  var playbackState: String? = null
  var positionMs: Long? = null
}

@InvokeArg
class ImageExportArgs {
  var filename: String? = null
  var mimeType: String? = null
  var base64Data: String? = null
}

@TauriPlugin(
  permissions = [
    Permission(
      alias = "microphone",
      strings = ["android.permission.RECORD_AUDIO"],
    ),
    Permission(
      alias = "storage",
      strings = ["android.permission.WRITE_EXTERNAL_STORAGE"],
    ),
  ],
)
class TasmeePlugin(private val activity: Activity) : Plugin(activity) {
  private val engine = TasmeeEngine(activity.applicationContext)
  private val scope = CoroutineScope(Dispatchers.IO)
  private val mediaControlListener: (String) -> Unit = { action ->
    val payload = JSObject()
    payload.put("action", action)
    trigger("audio-media-control", payload)
  }

  init {
    MediaPlaybackState.listener = mediaControlListener
  }

  @Deprecated("Tauri exposes only the legacy no-argument plugin teardown callback in this version")
  @Suppress("DEPRECATION")
  override fun onDestroy() {
    if (MediaPlaybackState.listener === mediaControlListener) {
      MediaPlaybackState.listener = null
    }
    engine.close()
    scope.cancel()
    super.onDestroy()
  }

  @Command
  fun getExternalFilesDir(invoke: Invoke) {
    val path = activity.applicationContext.getExternalFilesDir(null)?.absolutePath
    val result = JSObject()
    if (path != null) {
      result.put("path", path)
    } else {
      result.put("path", JSONObject.NULL)
    }
    invoke.resolve(result)
  }

  @Command
  fun openModel(invoke: Invoke) {
    scope.launch {
      try {
        val data = engine.openModel(invoke.parseArgs(ClientArgs::class.java).toParams())
        val result = JSObject()
        result.put("id", data.id)
        result.put("version", data.version)
        result.put("build", data.build)
        result.put("infoJson", data.infoJson)
        data.calibrationJson?.let { result.put("calibrationJson", it) }
        data.calibrationSha256?.let { result.put("calibrationSha256", it) }
        result.put("hasReference", data.hasReference)
        invoke.resolve(result)
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun storage(invoke: Invoke) {
    scope.launch {
      try {
        val data = engine.storage(invoke.parseArgs(ClientArgs::class.java).toParams())
        val result = JSObject()
        result.put("hasCachedModel", data.hasCachedModel)
        result.put("totalBytes", data.totalBytes)
        data.modelVersion?.let { result.put("modelVersion", it) }
        data.modelBuild?.let { result.put("modelBuild", it) }
        invoke.resolve(result)
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun prefetch(invoke: Invoke) {
    scope.launch {
      try {
        val args = invoke.parseArgs(PrefetchArgs::class.java)
        val params = args.toParams()
        engine.prefetch(params) { done, total ->
          val payload = JSObject()
          payload.put("bytesDone", done)
          payload.put("bytesTotal", total)
          val percent = if (total > 0) ((done * 100) / total).coerceIn(0, 100).toInt() else 0
          payload.put("percent", percent)
          args.onProgress?.send(payload)
        }
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun startSession(invoke: Invoke) {
    if (!PermissionHelper.hasPermissions(activity, arrayOf("android.permission.RECORD_AUDIO"))) {
      requestPermissionForAlias("microphone", invoke, "onMicrophonePermission")
      return
    }
    startSessionWithPermission(invoke)
  }

  @PermissionCallback
  fun onMicrophonePermission(invoke: Invoke) {
    if (!PermissionHelper.hasPermissions(activity, arrayOf("android.permission.RECORD_AUDIO"))) {
      rejectWith(invoke, EngineError("microphone_denied", "Microphone permission is required"))
      return
    }
    startSessionWithPermission(invoke)
  }

  private fun startSessionWithPermission(invoke: Invoke) {
    scope.launch {
      try {
        val args = invoke.parseArgs(SessionArgs::class.java)
        val channel = args.onChunk
          ?: throw EngineError("invalid_argument", "onChunk channel is required")
        val eventChannel = args.onEvent
          ?: throw EngineError("invalid_argument", "onEvent channel is required")
        engine.startSession(
          args.toParams(),
          args.context,
          args.heads,
          { payload -> channel.sendObject(payload) },
          { payload -> eventChannel.sendObject(payload) },
        )
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun finishSession(invoke: Invoke) {
    scope.launch {
      try {
        val data = engine.finishSession(invoke.parseArgs(ClientArgs::class.java).toParams())
        val heads = JSONObject()
        for ((name, head) in data.heads) {
          val headJson = JSONObject()
          headJson.put("frames", head.frames)
          headJson.put("classes", head.classes)
          headJson.put("frameMs", head.frameMs)
          headJson.put("dataBase64", head.dataBase64)
          heads.put(name, headJson)
        }
        val result = JSObject()
        result.put("heads", heads)
        if (data.audioWavBase64 != null) {
          result.put("audioWavBase64", data.audioWavBase64)
        } else {
          result.put("audioWavBase64", JSONObject.NULL)
        }
        invoke.resolve(result)
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun cancelSession(invoke: Invoke) {
    scope.launch {
      try {
        engine.cancelSession()
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun updateMediaMetadata(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(MediaMetadataArgs::class.java)
      MediaPlaybackService.updateMetadata(
        activity.applicationContext,
        MediaMetadataState(
          title = args.title ?: "",
          artist = args.artist ?: "",
          album = args.album ?: "",
          coverUrl = args.coverUrl,
          durationMs = args.durationMs ?: 0L,
        ),
      )
      invoke.resolve(JSObject())
    } catch (e: Exception) {
      rejectWith(invoke, e)
    }
  }

  @Command
  fun updateMediaPlayback(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(MediaPlaybackArgs::class.java)
      val state = args.playbackState ?: "stopped"
      if (
        state == "playing" &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
      ) {
        activity.runOnUiThread {
          activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 9001)
        }
      }
      MediaPlaybackService.updatePlayback(
        activity.applicationContext,
        state,
        args.positionMs ?: 0L,
      )
      invoke.resolve(JSObject())
    } catch (e: Exception) {
      rejectWith(invoke, e)
    }
  }

  @Command
  fun shareImage(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(ImageExportArgs::class.java)
      val filename = args.filename ?: "matloo-ayah.png"
      val mimeType = args.mimeType ?: "image/png"
      val data = args.base64Data
        ?: throw EngineError("invalid_argument", "base64Data is required")
      activity.runOnUiThread {
        try {
          ImageExport.shareImage(activity.applicationContext, filename, mimeType, data)
          invoke.resolve(JSObject())
        } catch (e: Exception) {
          rejectWith(invoke, e)
        }
      }
    } catch (e: Exception) {
      rejectWith(invoke, e)
    }
  }

  @Command
  fun saveImageToGallery(invoke: Invoke) {
    if (
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
      !PermissionHelper.hasPermissions(
        activity,
        arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE),
      )
    ) {
      requestPermissionForAlias("storage", invoke, "onStoragePermission")
      return
    }
    saveImageToGalleryWithPermission(invoke)
  }

  @PermissionCallback
  fun onStoragePermission(invoke: Invoke) {
    if (
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
      !PermissionHelper.hasPermissions(
        activity,
        arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE),
      )
    ) {
      rejectWith(invoke, EngineError("storage_permission_denied", "Storage permission is required"))
      return
    }
    saveImageToGalleryWithPermission(invoke)
  }

  private fun saveImageToGalleryWithPermission(invoke: Invoke) {
    scope.launch {
      try {
        val args = invoke.parseArgs(ImageExportArgs::class.java)
        val filename = args.filename ?: "matloo-ayah.png"
        val mimeType = args.mimeType ?: "image/png"
        val data = args.base64Data
          ?: throw EngineError("invalid_argument", "base64Data is required")
        ImageExport.saveToGallery(activity.applicationContext, filename, mimeType, data)
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun reportRecited(invoke: Invoke) {
    scope.launch {
      try {
        val args = invoke.parseArgs(ReportArgs::class.java)
        val outcome = args.outcome?.let {
          RecitedOutcomeData(
            correct = it.correct,
            mistakes = it.mistakes,
            rules = it.rules ?: emptyList(),
          )
        }
        engine.reportRecited(args.toParams(), args.surah, args.ayahFrom, args.ayahTo, outcome)
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun diagnose(invoke: Invoke) {
    scope.launch {
      try {
        val json = engine.diagnose(invoke.parseArgs(ClientArgs::class.java).toParams())
        val result = JSObject()
        result.put("json", json)
        invoke.resolve(result)
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun removeModels(invoke: Invoke) {
    scope.launch {
      try {
        engine.removeModels(invoke.parseArgs(ClientArgs::class.java).toParams())
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun referenceUnits(invoke: Invoke) {
    scope.launch {
      try {
        val args = invoke.parseArgs(ReferenceArgs::class.java)
        val data = engine.referenceUnits(args.toParams(), args.surah, args.ayah)
        val result = JSObject()
        result.put("ids", intArrayToJson(data.ids))
        result.put("word", intArrayToJson(data.word))
        result.put("nWords", data.nWords)
        invoke.resolve(result)
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun referenceAyahPrefixes(invoke: Invoke) {
    scope.launch {
      try {
        val data = engine.referenceAyahPrefixes(invoke.parseArgs(ClientArgs::class.java).toParams())
        val items = JSONArray()
        for (prefix in data) {
          val item = JSONObject()
          item.put("surah", prefix.surah)
          item.put("ayah", prefix.ayah)
          item.put("ids", JSONArray(prefix.ids))
          item.put("word", JSONArray(prefix.word))
          items.put(item)
        }
        val result = JSObject()
        result.put("items", items)
        invoke.resolve(result)
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  @Command
  fun referenceWords(invoke: Invoke) {
    scope.launch {
      try {
        val args = invoke.parseArgs(ReferenceArgs::class.java)
        val data = engine.referenceWords(args.toParams(), args.surah, args.ayah)
        val items = JSONArray()
        for (word in data) {
          val item = JSONObject()
          item.put("index", word.index)
          item.put("offset", word.offset)
          item.put("units", intArrayToJson(word.units))

          val flags = JSONArray()
          for (flag in word.flags) {
            val entry = JSONObject()
            entry.put("geminate", flag.geminate)
            entry.put("qalqalahSite", flag.qalqalahSite)
            entry.put("qalqalah", flag.qalqalah)
            entry.put("ghunna", flag.ghunna)
            entry.put("tafkheem", flag.tafkheem)
            flags.put(entry)
          }
          item.put("flags", flags)

          val madd = JSONArray()
          for (entry in word.madd) {
            val itemMadd = JSONObject()
            itemMadd.put("unit", entry.unit)
            itemMadd.put("maddClass", entry.maddClass)
            itemMadd.put("kind", entry.kind)
            itemMadd.put("allowed", intArrayToJson(entry.allowed))
            itemMadd.put("accepted", intArrayToJson(entry.accepted))
            itemMadd.put("canonical", entry.canonical)
            itemMadd.put("maddLetter", entry.maddLetter)
            madd.put(itemMadd)
          }
          item.put("madd", madd)

          val forms = JSONArray()
          for (form in word.forms) {
            val itemForm = JSONObject()
            itemForm.put("start", form.start)
            itemForm.put("end", form.end)
            itemForm.put("mode", form.mode)
            itemForm.put("crossAyah", form.crossAyah)
            itemForm.put("wajh", form.wajh ?: JSONObject.NULL)
            itemForm.put("units", intArrayToJson(form.units))
            forms.put(itemForm)
          }
          item.put("forms", forms)

          item.put("stoppableAfter", word.stoppableAfter)
          items.put(item)
        }
        val result = JSObject()
        result.put("items", items)
        invoke.resolve(result)
      } catch (e: Exception) {
        rejectWith(invoke, e)
      }
    }
  }

  private fun ClientArgs.toParams(): ClientParams = ClientParams(
    key = key ?: "",
    appId = appId,
    appVersion = appVersion,
    storagePath = storagePath,
  )

  private fun ReferenceArgs.toParams(): ClientParams = ClientParams(
    key = key ?: "",
    appId = appId,
    appVersion = appVersion,
    storagePath = storagePath,
  )

  private fun PrefetchArgs.toParams(): ClientParams = ClientParams(
    key = key ?: "",
    appId = appId,
    appVersion = appVersion,
    storagePath = storagePath,
  )

  private fun SessionArgs.toParams(): ClientParams = ClientParams(
    key = key ?: "",
    appId = appId,
    appVersion = appVersion,
    storagePath = storagePath,
  )

  private fun ReportArgs.toParams(): ClientParams = ClientParams(
    key = key ?: "",
    appId = appId,
    appVersion = appVersion,
    storagePath = storagePath,
  )

  private fun intArrayToJson(values: IntArray): JSONArray {
    val array = JSONArray()
    for (value in values) array.put(value)
    return array
  }

  private fun rejectWith(invoke: Invoke, e: Throwable) {
    val payload = JSONObject()
    val code: String
    when (e) {
      is TajweedError -> {
        code = e.code
        payload.put("code", e.code)
        payload.put("message", e.message ?: e.code)
        payload.put("fix", e.fix?.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
        payload.put("docs", e.docs?.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
        payload.put("needs", e.errorCause?.needs ?: JSONObject.NULL)
      }
      is EngineError -> {
        code = e.code
        payload.put("code", e.code)
        payload.put("message", e.message ?: e.code)
        payload.put("fix", JSONObject.NULL)
        payload.put("docs", JSONObject.NULL)
        payload.put("needs", JSONObject.NULL)
      }
      else -> {
        code = "plugin_error"
        payload.put("code", code)
        payload.put("message", e.message ?: e.javaClass.simpleName)
        payload.put("fix", JSONObject.NULL)
        payload.put("docs", JSONObject.NULL)
        payload.put("needs", JSONObject.NULL)
      }
    }
    Logger.error("tasmee plugin error [$code]: ${e.message}")
    invoke.reject(payload.toString(), code)
  }
}
