package com.glitch.zenith

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applyBars(resources.configuration)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(Updater(), "ZenithAndroid")
  }

  // Hands a downloaded update (an APK in the app's cache) to Android's installer
  inner class Updater {
    @JavascriptInterface
    fun isTelevision(): Boolean = packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK)

    @JavascriptInterface
    fun install(path: String) {
      val file = File(path)
      if (!file.exists() || !file.canonicalPath.startsWith(cacheDir.canonicalPath)) return
      val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      runOnUiThread { startActivity(intent) }
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyBars(newConfig)
  }

  // Turned sideways (watching something): hide the status and gesture bars. Upright: show them.
  private fun applyBars(config: Configuration) {
    val c = WindowCompat.getInsetsController(window, window.decorView)
    if (config.orientation == Configuration.ORIENTATION_LANDSCAPE) {
      c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      c.hide(WindowInsetsCompat.Type.systemBars())
    } else {
      c.show(WindowInsetsCompat.Type.systemBars())
    }
  }
}
