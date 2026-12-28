package com.matloo.quran

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.matloo.tasmee.MediaPlaybackState

class MainActivity : TauriActivity() {
  private var isBackHandling = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)

    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val systemBars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      view.setPadding(systemBars.left, systemBars.top, systemBars.right, systemBars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(content)

    // Added after super.onCreate so it is dispatched before Wry's own back callback
    // (OnBackPressedDispatcher runs callbacks LIFO).
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (isBackHandling) {
          return
        }
        val webView = findWebView(window.decorView)
        if (webView == null) {
          moveTaskToBack(true)
          return
        }
        isBackHandling = true
        val script =
          "(function(){try{return window.__matlooHandleAndroidBack" +
            " ? window.__matlooHandleAndroidBack() === true : false;}catch(e){return false;}})()"
        val evaluated = runCatching {
          webView.evaluateJavascript(script) { result ->
            isBackHandling = false
            if (result != "true") {
              moveTaskToBack(true)
            }
          }
        }
        if (evaluated.isFailure) {
          isBackHandling = false
          moveTaskToBack(true)
        }
      }
    })
  }

  override fun onPause() {
    super.onPause()
    if (MediaPlaybackState.isPlaying) {
      findWebView(window.decorView)?.onResume()
    }
  }

  private fun findWebView(view: View): WebView? {
    if (view is WebView) {
      return view
    }
    if (view is ViewGroup) {
      for (index in view.childCount - 1 downTo 0) {
        val found = findWebView(view.getChildAt(index))
        if (found != null) {
          return found
        }
      }
    }
    return null
  }
}
