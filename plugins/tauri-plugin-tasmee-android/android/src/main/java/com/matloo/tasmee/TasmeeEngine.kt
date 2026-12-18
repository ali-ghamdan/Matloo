package com.matloo.tasmee

import ai.quranlab.tajweedformer.TajweedClient
import ai.quranlab.tajweedformer.TajweedClientOptions
import ai.quranlab.tajweedformer.TajweedModel
import ai.quranlab.tajweedformer.TajweedReference
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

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

/**
 * Wraps `ai.quranlab:tajweedformer:4.1.2`. The SDK owns the model files,
 * download, verification and storage; nothing model-related is read here
 * beyond the SDK's public model/reference/calibration values (NPL-1.3).
 */
class TasmeeEngine(context: Context) {
  private val appContext: Context = context.applicationContext

  @Volatile private var client: TajweedClient? = null
  @Volatile private var model: TajweedModel? = null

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

  suspend fun removeModels(params: ClientParams) {
    model?.close()
    model = null
    ensureClient(params).removeModels()
  }

  suspend fun diagnose(params: ClientParams): String {
    return ensureClient(params).diagnose().toJson()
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
}
