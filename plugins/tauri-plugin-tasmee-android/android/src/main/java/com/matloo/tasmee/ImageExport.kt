package com.matloo.tasmee

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.util.Base64

object ImageExport {
  private const val GALLERY_SUBDIR = "Matloo"

  private fun safeFilename(filename: String, fallback: String): String {
    val cleaned = filename.replace(Regex("[^A-Za-z0-9._-]"), "_")
    return cleaned.ifBlank { fallback }
  }

  private fun writeToCache(context: Context, filename: String, bytes: ByteArray): File {
    val dir = File(context.cacheDir, "shared-images").apply { mkdirs() }
    val file = File(dir, safeFilename(filename, "matloo-ayah.png"))
    file.writeBytes(bytes)
    return file
  }

  private fun fileProviderUri(context: Context, file: File): Uri {
    val provider = Class.forName("androidx.core.content.FileProvider")
    val method = provider.getMethod(
      "getUriForFile",
      Context::class.java,
      String::class.java,
      File::class.java,
    )
    return method.invoke(null, context, "${context.packageName}.fileprovider", file) as Uri
  }

  fun shareImage(context: Context, filename: String, mimeType: String, base64Data: String) {
    val bytes = Base64.getDecoder().decode(base64Data)
    val file = writeToCache(context, filename, bytes)
    val uri = fileProviderUri(context, file)
    val send = Intent(Intent.ACTION_SEND).apply {
      type = mimeType
      putExtra(Intent.EXTRA_STREAM, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(send, "مشاركة الصورة").apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(chooser)
  }

  fun saveToGallery(context: Context, filename: String, mimeType: String, base64Data: String): String {
    val bytes = Base64.getDecoder().decode(base64Data)
    val safeName = safeFilename(filename, "matloo-ayah.png")
    val resolver = context.contentResolver

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
        put(MediaStore.Images.Media.MIME_TYPE, mimeType)
        put(
          MediaStore.Images.Media.RELATIVE_PATH,
          "${Environment.DIRECTORY_PICTURES}/$GALLERY_SUBDIR",
        )
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
      val collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
      val uri = resolver.insert(collection, values)
        ?: throw EngineError("save_failed", "Unable to create image in gallery")
      try {
        val stream = resolver.openOutputStream(uri)
          ?: throw EngineError("save_failed", "Unable to open gallery output")
        stream.use { it.write(bytes) }
        val done = ContentValues().apply {
          put(MediaStore.Images.Media.IS_PENDING, 0)
        }
        resolver.update(uri, done, null, null)
        return uri.toString()
      } catch (e: Exception) {
        resolver.delete(uri, null, null)
        throw e
      }
    }

    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
      ?: throw EngineError("save_failed", "Unable to decode image")
    val url = MediaStore.Images.Media.insertImage(resolver, bitmap, safeName, null)
      ?: throw EngineError("save_failed", "Unable to save image to gallery")
    bitmap.recycle()
    return url
  }
}
