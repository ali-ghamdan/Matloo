package com.matloo.tasmee

import ai.quranlab.tajweedformer.RecitedOutcome
import ai.quranlab.tajweedformer.TajweedChunk
import ai.quranlab.tajweedformer.TajweedClient
import ai.quranlab.tajweedformer.TajweedClientOptions
import ai.quranlab.tajweedformer.TajweedDecoded
import ai.quranlab.tajweedformer.TajweedEvent
import ai.quranlab.tajweedformer.TajweedModel
import ai.quranlab.tajweedformer.TajweedReference
import ai.quranlab.tajweedformer.TajweedSession
import ai.quranlab.tajweedformer.TajweedSessionOptions
import ai.quranlab.tajweedformer.TajweedToken
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.NoiseSuppressor
import kotlinx.coroutines.isActive
import app.tauri.Logger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64

class EngineError(val code: String, message: String) : Exception(message)

data class ClientParams(
  val key: String,
  val appId: String?,
  val appVersion: String?,
  val storagePath: String?,
)

data class StorageData(
  val hasCachedModel: Boolean,
  val totalBytes: Long,
  val modelVersion: String?,
  val modelBuild: String?,
)

data class ModelData(
  val id: String,
  val version: String,
  val build: String,
  val infoJson: String,
  val calibrationJson: String?,
  val calibrationSha256: String?,
  val hasReference: Boolean,
)

data class ReferenceUnitsData(
  val ids: IntArray,
  val word: IntArray,
  val nWords: Int,
)

data class AyahPrefixData(
  val surah: Int,
  val ayah: Int,
  val ids: List<Int>,
  val word: List<Int>,
)

data class ReferenceUnitFlagsData(
  val geminate: Boolean,
  val qalqalahSite: Boolean,
  val qalqalah: Int,
  val ghunna: Int,
  val tafkheem: Int,
)

data class ReferenceMaddData(
  val unit: Int,
  val maddClass: String,
  val kind: String,
  val allowed: IntArray,
  val accepted: IntArray,
  val canonical: Int,
  val maddLetter: Boolean,
)

data class ReferenceFormData(
  val start: String,
  val end: String,
  val mode: String,
  val crossAyah: Boolean,
  val wajh: String?,
  val units: IntArray,
)

data class ReferenceWordData(
  val index: Int,
  val offset: Int,
  val units: IntArray,
  val flags: List<ReferenceUnitFlagsData>,
  val madd: List<ReferenceMaddData>,
  val forms: List<ReferenceFormData>,
  val stoppableAfter: Boolean,
)

data class HeadData(
  val frames: Int,
  val classes: Int,
  val frameMs: Int,
  val dataBase64: String,
)

data class FinishData(
  val heads: Map<String, HeadData>,
  val audioWavBase64: String?,
)

data class RecitedOutcomeData(
  val correct: Boolean,
  val mistakes: Int,
  val rules: List<String>,
)

/**
 * Wraps `ai.quranlab:tajweedformer:4.1.2`. The SDK owns the model files,
 * download, verification and storage; nothing model-related is read here
 * beyond the SDK's public model/reference/calibration values (NPL-1.3).
 */
class TasmeeEngine(context: Context) {
  private val appContext: Context = context.applicationContext

  @Volatile private var client: TajweedClient? = null
  @Volatile private var model: TajweedModel? = null

  @Volatile private var activeSession: TajweedSession? = null
  @Volatile private var finishedSession: TajweedSession? = null
  @Volatile private var sessionError: Throwable? = null
  @Volatile private var chunkJob: Job? = null
  @Volatile private var eventsJob: Job? = null
  @Volatile private var captureJob: Job? = null
  @Volatile private var activeCaptureCleanup: CaptureCleanup? = null
  private val sessionStartGate = SessionStartGate()
  private var finishInProgress = false
  private var cancelDuringFinish = false
  private val sessionScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  private fun ensureClient(params: ClientParams): TajweedClient {
    client?.let { return it }
    synchronized(this) {
      client?.let { return it }
      if (params.key.isBlank()) {
        throw EngineError("invalid_key", "Quran Lab key is not configured")
      }
      val options = TajweedClientOptions(
        appId = params.appId?.takeIf { it.isNotBlank() },
        appVersion = params.appVersion?.takeIf { it.isNotBlank() },
        storage = params.storagePath?.takeIf { it.isNotBlank() }?.let { File(it) },
        appBuild = null,
      )
      val created = TajweedClient(appContext, params.key, options)
      client = created
      return created
    }
  }

  fun storage(params: ClientParams): StorageData {
    val raw = ensureClient(params).storage
    val models = raw["models"] as? List<*> ?: emptyList<Any>()
    var total = 0L
    var version: String? = null
    var build: String? = null
    models.forEachIndexed { index, entry ->
      val map = entry as? Map<*, *> ?: return@forEachIndexed
      total += (map["bytes"] as? Number)?.toLong() ?: 0L
      if (index == 0) {
        version = map["version"]?.toString()
        build = map["build"]?.toString()
      }
    }
    return StorageData(models.isNotEmpty(), total, version, build)
  }

  suspend fun prefetch(params: ClientParams, onProgress: ((Long, Long) -> Unit)?) {
    ensureClient(params).prefetch(onProgress)
  }

  suspend fun openModel(params: ClientParams): ModelData {
    val opened = model ?: ensureClient(params).model().also { model = it }
    val reference = opened.reference
    if (reference != null && !reference.isDownloaded) {
      reference.fetch()
    }
    val info = JSONObject()
    info.put("contexts", JSONArray(opened.contexts))
    info.put("default_context", opened.defaultContext)
    info.put("tokens", JSONArray(opened.tokens.names))
    info.put("blank", opened.tokens.blank)
    info.put("word_bar", opened.tokens.wordBar)
    val calibration = opened.calibration
    return ModelData(
      id = opened.id,
      version = opened.version,
      build = opened.build,
      infoJson = info.toString(),
      calibrationJson = calibration?.json,
      calibrationSha256 = calibration?.sha256,
      hasReference = reference != null,
    )
  }

  fun referenceUnits(params: ClientParams, surah: Int, ayah: Int): ReferenceUnitsData {
    val ref = referenceOrThrow()
    val ids = ref.units(surah, ayah)
    val (word, nWords) = wordArray(ref, surah, ayah, ids.size)
    return ReferenceUnitsData(ids, word, nWords)
  }

  fun referenceAyahPrefixes(params: ClientParams): List<AyahPrefixData> {
    val ref = referenceOrThrow()
    val prefixes = ArrayList<AyahPrefixData>()
    for (surah in 1..114) {
      for (ayah in 1..300) {
        val ids: IntArray
        val word: IntArray
        try {
          ids = ref.units(surah, ayah)
          if (ids.isEmpty()) break
          val pair = wordArray(ref, surah, ayah, ids.size)
          word = pair.first
        } catch (e: Exception) {
          break
        }
        val filteredIds = ArrayList<Int>()
        val filteredWord = ArrayList<Int>()
        for (i in ids.indices) {
          if (word[i] < 4) {
            filteredIds.add(ids[i])
            filteredWord.add(word[i])
          }
        }
        prefixes.add(AyahPrefixData(surah, ayah, filteredIds, filteredWord))
      }
    }
    return prefixes
  }

  fun referenceWords(
    params: ClientParams,
    surah: Int,
    ayah: Int,
  ): List<ReferenceWordData> {
    val ref = referenceOrThrow()
    return ref.words(surah, ayah).map { word ->
      ReferenceWordData(
        index = word.index,
        offset = word.offset,
        units = word.units,
        flags = word.flags.map { flag ->
          ReferenceUnitFlagsData(
            geminate = flag.geminate,
            qalqalahSite = flag.qalqalahSite,
            qalqalah = flag.qalqalah,
            ghunna = flag.ghunna,
            tafkheem = flag.tafkheem,
          )
        },
        madd = word.madd.map { entry ->
          ReferenceMaddData(
            unit = entry.unit,
            maddClass = entry.maddClass.name.lowercase(),
            kind = entry.kind.name.lowercase(),
            allowed = entry.allowed,
            accepted = entry.accepted,
            canonical = entry.canonical,
            maddLetter = entry.maddLetter,
          )
        },
        forms = word.forms.map { form ->
          ReferenceFormData(
            start = form.start.name.lowercase(),
            end = form.end.name.lowercase(),
            mode = form.mode.name.lowercase(),
            crossAyah = form.crossAyah,
            wajh = form.wajh,
            units = form.units,
          )
        },
        stoppableAfter = word.stoppableAfter,
      )
    }
  }

  /**
   * Starts a `listen` take and collects its chunks on [sessionScope], sending
   * each one serialized to the exact `NativeChunkPayload` shape via [onChunk].
   * Suspends only until the take exists, so failures from `listen()` itself
   * (model missing, session open, microphone denied, ...) propagate to the
   * caller; chunk collection failures are kept for `finishSession`.
   */
  suspend fun startSession(
    params: ClientParams,
    contextName: String?,
    headsCsv: String?,
    onChunk: (JSONObject) -> Unit,
    onEvent: (JSONObject) -> Unit,
  ) {
    val opened = model ?: throw EngineError("model_missing", "Model is not open")
    val staleTake: Boolean = synchronized(this) {
      if (!sessionStartGate.tryBegin()) {
        throw EngineError("session_open", "A Tasmee session is already starting")
      }
      if (finishInProgress) {
        sessionStartGate.abort()
        throw EngineError("session_closing", "The previous Tasmee session is still finishing")
      }
      activeSession != null
    }
    if (staleTake) {
      // Reclaim an orphaned session (e.g. after pause/error or WebView reload)
      // instead of permanently blocking future starts.
      var prevTake: TajweedSession? = null
      var prevCapture: Job? = null
      var prevChunks: Job? = null
      var prevEvents: Job? = null
      var prevCleanup: CaptureCleanup? = null
      synchronized(this) {
        prevTake = activeSession
        activeSession = null
        finishedSession = null
        sessionError = null
        prevCapture = captureJob
        prevChunks = chunkJob
        prevEvents = eventsJob
        prevCleanup = activeCaptureCleanup
        captureJob = null
        chunkJob = null
        eventsJob = null
        activeCaptureCleanup = null
      }
      prevCapture?.cancel()
      prevCleanup?.stop()
      prevCleanup?.release()
      prevChunks?.cancel()
      prevEvents?.cancel()
      runCatching { prevTake?.cancel() }
    }

    var take: TajweedSession? = null
    var cleanup: CaptureCleanup? = null
    try {
      val headList = headsCsv
        ?.split(',')
        ?.map { it.trim() }
        ?.filter { it.isNotEmpty() }
        ?.takeIf { it.isNotEmpty() }
      val options = TajweedSessionOptions(
        context = contextName?.takeIf { it.isNotBlank() },
        heads = headList,
        endOnSilenceMs = END_ON_SILENCE_MS,
      )
      val currentTake = opened.session(options)
      take = currentTake
      val record = openRecorder(CAPTURE_SAMPLE_RATE)
      val noiseSuppressor = try {
        NoiseSuppressor.create(record.audioSessionId)
      } catch (_: Throwable) {
        null
      }
      val captureCleanup = CaptureCleanup(
        stopRecorder = {
          if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
            record.stop()
          }
        },
        releaseRecorder = { record.release() },
        releaseEffect = { noiseSuppressor?.release() },
      )
      cleanup = captureCleanup
      noiseSuppressor?.enabled = true

      val accepted = synchronized(this) {
        if (sessionStartGate.complete()) {
          false
        } else {
          activeSession = currentTake
          finishedSession = null
          sessionError = null
          cancelDuringFinish = false
          activeCaptureCleanup = captureCleanup

          chunkJob = sessionScope.launch {
            try {
              currentTake.chunks.collect { chunk -> onChunk(chunkToJson(chunk)) }
            } catch (e: CancellationException) {
              throw e
            } catch (e: Throwable) {
              sessionError = e
              Logger.error("tasmee session chunks failed: ${e.message}")
              runCatching { onEvent(failureEventToJson(e)) }
            }
          }
          eventsJob = sessionScope.launch {
            try {
              currentTake.events.collect { event ->
                if (event is TajweedEvent.Ended) {
                  if (event.reason == TajweedEvent.Ended.Reason.ERROR) {
                    sessionError = event.error
                      ?: EngineError("session_error", "TajweedFormer ended the take with an error")
                    Logger.error("tasmee session ended with error: ${event.error?.code}")
                  }
                  onEvent(endedEventToJson(event))
                }
              }
            } catch (e: CancellationException) {
              throw e
            } catch (e: Throwable) {
              sessionError = e
              Logger.error("tasmee session events failed: ${e.message}")
              runCatching { onEvent(failureEventToJson(e)) }
            }
          }
          captureJob = sessionScope.launch {
            val buffer = ShortArray(CAPTURE_FRAME_SAMPLES)
            try {
              record.startRecording()
              if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                throw EngineError("microphone_unavailable", "Microphone did not start recording")
              }
              while (isActive) {
                val read = record.read(buffer, 0, buffer.size)
                if (read <= 0) {
                  if (read < 0 && isActive) {
                    throw EngineError("microphone_unavailable", "Microphone read failed ($read)")
                  }
                  continue
                }
                if (!isActive) break
                val samples = FloatArray(read) { index -> buffer[index] / 32768f }
                currentTake.push(samples)
              }
            } catch (e: CancellationException) {
              throw e
            } catch (e: Throwable) {
              if (isActive) {
                sessionError = e
                Logger.error("tasmee capture failed: ${e.message}")
                runCatching { onEvent(failureEventToJson(e)) }
              }
            } finally {
              captureCleanup.release()
              synchronized(this@TasmeeEngine) {
                if (activeCaptureCleanup === captureCleanup) {
                  activeCaptureCleanup = null
                }
              }
            }
          }
          true
        }
      }
      if (!accepted) {
        throw EngineError("session_cancelled", "Tasmee session startup was cancelled")
      }
    } catch (e: Throwable) {
      synchronized(this) { sessionStartGate.abort() }
      val currentTake = take
      val isPublished = synchronized(this) { currentTake != null && activeSession === currentTake }
      if (!isPublished) {
        cleanup?.release()
        runCatching { currentTake?.cancel() }
      }
      throw e
    }
  }

  suspend fun finishSession(params: ClientParams): FinishData {
    val take: TajweedSession
    val capture: Job?
    val chunks: Job?
    val events: Job?
    val cleanup: CaptureCleanup?
    synchronized(this) {
      if (finishInProgress) {
        throw EngineError("session_closing", "The Tasmee session is already finishing")
      }
      take = activeSession
        ?: throw EngineError("session_closed", "No active session")
      finishInProgress = true
      cancelDuringFinish = false
      capture = captureJob
      chunks = chunkJob
      events = eventsJob
      cleanup = activeCaptureCleanup
      captureJob = null
      chunkJob = null
      eventsJob = null
      activeCaptureCleanup = null
    }

    var keepFinishedTake = false
    try {
      capture?.cancel()
      cleanup?.stop()
      val captureJoined = withTimeoutOrNull(FINISH_JOIN_TIMEOUT_MS) {
        capture?.join()
        true
      } ?: false
      cleanup?.release()
      if (!captureJoined) {
        throw EngineError("capture_shutdown_timeout", "Microphone capture did not stop in time")
      }

      val heads = take.finish()
      val chunksJoined = withTimeoutOrNull(FINISH_JOIN_TIMEOUT_MS) {
        chunks?.join()
        true
      } ?: false
      val eventsJoined = withTimeoutOrNull(FINISH_JOIN_TIMEOUT_MS) {
        events?.join()
        true
      } ?: false
      if (!chunksJoined || !eventsJoined) {
        throw EngineError("session_collector_timeout", "Tasmee event streams did not close in time")
      }

      val serialized = LinkedHashMap<String, HeadData>()
      for (name in heads.names) {
        val head = heads[name] ?: continue
        val buffer = ByteBuffer.allocate(head.values.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        buffer.asFloatBuffer().put(head.values)
        serialized[name] = HeadData(
          frames = head.frames,
          classes = head.classes,
          frameMs = head.frameMs,
          dataBase64 = Base64.getEncoder().encodeToString(buffer.array()),
        )
      }
      val completionError = synchronized(this) {
        when {
          sessionError != null -> sessionError
          cancelDuringFinish -> EngineError(
            "session_cancelled",
            "Tasmee session was cancelled while finishing",
          )
          else -> {
            activeSession = null
            finishedSession = take
            sessionError = null
            keepFinishedTake = true
            null
          }
        }
      }
      if (completionError != null) {
        throw completionError
      }

      // The SDK exposes no take audio, so no WAV is fabricated.
      return FinishData(serialized, null)
    } catch (e: Throwable) {
      runCatching { take.cancel() }
      throw e
    } finally {
      chunks?.cancel()
      events?.cancel()
      cleanup?.release()
      synchronized(this) {
        if (activeSession === take) activeSession = null
        if (!keepFinishedTake && finishedSession === take) finishedSession = null
        if (!keepFinishedTake) sessionError = null
        finishInProgress = false
        cancelDuringFinish = false
        if (activeCaptureCleanup === cleanup) activeCaptureCleanup = null
      }
    }
  }

  fun cancelSession() {
    var take: TajweedSession? = null
    var capture: Job? = null
    var chunks: Job? = null
    var events: Job? = null
    var cleanup: CaptureCleanup? = null
    synchronized(this) {
      if (sessionStartGate.requestCancel()) {
        return
      }
      if (finishInProgress) {
        cancelDuringFinish = true
        return
      }
      take = activeSession ?: finishedSession
      activeSession = null
      finishedSession = null
      sessionError = null
      capture = captureJob
      chunks = chunkJob
      events = eventsJob
      cleanup = activeCaptureCleanup
      captureJob = null
      chunkJob = null
      eventsJob = null
      activeCaptureCleanup = null
    }
    capture?.cancel()
    cleanup?.stop()
    cleanup?.release()
    chunks?.cancel()
    events?.cancel()
    runCatching { take?.cancel() }
  }

  fun reportRecited(
    params: ClientParams,
    surah: Int,
    ayahFrom: Int,
    ayahTo: Int,
    outcome: RecitedOutcomeData?,
  ) {
    val take = synchronized(this) { activeSession ?: finishedSession } ?: return
    val sdkOutcome = outcome?.let {
      if (it.correct) {
        RecitedOutcome.correct()
      } else {
        RecitedOutcome.incorrect(
          mistakes = it.mistakes.takeIf { m -> m in 1..1_000 },
          rules = it.rules,
        )
      }
    }
    take.reportRecited(surah = surah, ayahFrom = ayahFrom, ayahTo = ayahTo, outcome = sdkOutcome)
  }

  suspend fun removeModels(params: ClientParams) {
    cancelSession()
    model?.close()
    model = null
    ensureClient(params).removeModels()
  }

  fun close() {
    cancelSession()
    sessionScope.cancel()
    runCatching { model?.close() }
    model = null
  }

  suspend fun diagnose(params: ClientParams): String {
    return ensureClient(params).diagnose().toJson()
  }

  private fun openRecorder(sampleRate: Int): AudioRecord {
    val minBuffer = AudioRecord.getMinBufferSize(
      sampleRate,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    if (minBuffer <= 0) {
      throw EngineError("microphone_unavailable", "Unable to configure AudioRecord")
    }
    val record = try {
      AudioRecord.Builder()
        .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
        .setAudioFormat(
          AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(sampleRate)
            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
            .build(),
        )
        .setBufferSizeInBytes(maxOf(minBuffer, sampleRate * 2 / 5))
        .build()
    } catch (e: SecurityException) {
      throw EngineError("microphone_denied", "Microphone permission is required")
    } catch (e: Exception) {
      throw EngineError("microphone_unavailable", e.message ?: "Unable to open microphone")
    }
    if (record.state != AudioRecord.STATE_INITIALIZED) {
      record.release()
      throw EngineError("microphone_unavailable", "Microphone is unavailable")
    }
    return record
  }

  private fun endedEventToJson(event: TajweedEvent.Ended): JSONObject {
    val root = JSONObject()
    root.put("type", "ended")
    root.put("reason", event.reason.name.lowercase())
    event.error?.let { err ->
      root.put("code", err.code)
      root.put("message", err.message ?: err.code)
      root.put("fix", err.fix ?: JSONObject.NULL)
      root.put("docs", err.docs ?: JSONObject.NULL)
      root.put("needs", err.errorCause?.needs ?: JSONObject.NULL)
    }
    return root
  }

  private fun failureEventToJson(e: Throwable): JSONObject {
    val root = JSONObject()
    root.put("type", "ended")
    root.put("reason", "error")
    val tajweed = e as? ai.quranlab.tajweedformer.TajweedError
    val code = tajweed?.code ?: "session_error"
    root.put("code", code)
    root.put("message", e.message ?: code)
    root.put("fix", tajweed?.fix ?: JSONObject.NULL)
    root.put("docs", tajweed?.docs ?: JSONObject.NULL)
    root.put("needs", tajweed?.errorCause?.needs ?: JSONObject.NULL)
    return root
  }

  private fun chunkToJson(chunk: TajweedChunk): JSONObject {
    val decoded = chunk.decoded
    val root = JSONObject()
    root.put("index", chunk.index)
    root.put("startMs", chunk.startMs)
    root.put("endMs", chunk.endMs)
    root.put("firstFrame", chunk.firstFrame)
    root.put("speech", chunk.speech)
    root.put("decoded", decodedToJson(decoded))
    return root
  }

  private fun decodedToJson(decoded: TajweedDecoded): JSONObject {
    val out = JSONObject()
    out.put("text", decoded.text)
    out.put("settled", decoded.settled)
    out.put("isFinal", decoded.isFinal)
    val tokens = JSONArray()
    for (token in decoded.tokens) tokens.put(tokenToJson(token))
    out.put("tokens", tokens)
    val words = JSONArray()
    for (word in decoded.words) {
      val wordJson = JSONObject()
      wordJson.put("index", word.index)
      wordJson.put("text", word.text)
      val wordTokens = JSONArray()
      for (token in word.tokens) wordTokens.put(tokenToJson(token))
      wordJson.put("tokens", wordTokens)
      if (word.tokens.isNotEmpty()) {
        wordJson.put("firstMs", word.firstMs)
        wordJson.put("lastMs", word.lastMs)
        val confidence = word.confidence
        wordJson.put("confidence", if (confidence.isNaN()) 1.0 else confidence.toDouble())
      }
      words.put(wordJson)
    }
    out.put("words", words)
    return out
  }

  private fun tokenToJson(token: TajweedToken): JSONObject {
    val out = JSONObject()
    out.put("id", token.id)
    out.put("name", token.name)
    out.put("firstMs", token.firstMs)
    out.put("peakMs", token.peakMs)
    out.put("lastMs", token.lastMs)
    val confidence = token.confidence
    out.put("confidence", if (confidence.isNaN()) 1.0 else confidence.toDouble())
    return out
  }

  private fun referenceOrThrow(): TajweedReference {
    val opened = model ?: throw EngineError("model_missing", "Model is not open")
    return opened.reference ?: throw EngineError("reference_missing", "Reference data unavailable")
  }

  /**
   * Per-unit word index, mirroring the SDK table semantics: each unit belongs
   * to the last word whose first unit (`TajweedReferenceWord.offset`, an index
   * into `units()`) is at or before it; a word bar belongs to the word before.
   */
  private fun wordArray(
    ref: TajweedReference,
    surah: Int,
    ayah: Int,
    unitCount: Int,
  ): Pair<IntArray, Int> {
    val words = ref.words(surah, ayah).sortedBy { it.offset }
    if (words.isEmpty()) {
      throw EngineError("reference_unavailable", "Reference word data unavailable for $surah:$ayah")
    }
    val result = IntArray(unitCount)
    var w = 0
    for (i in 0 until unitCount) {
      while (w + 1 < words.size && words[w + 1].offset <= i) w++
      result[i] = words[w].index
    }
    return Pair(result, words.size)
  }

  private companion object {
    const val END_ON_SILENCE_MS = 0
    const val CAPTURE_SAMPLE_RATE = 16_000
    const val CAPTURE_FRAME_SAMPLES = 320
    const val FINISH_JOIN_TIMEOUT_MS = 10_000L
  }
}
