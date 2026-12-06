package com.glitch.zenith

import android.app.Dialog
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File

// Runs inside the Kavita page. Starts one async check and returns the last finished result as JSON text (or null).
// Same steps as the desktop bridge: find the signed-in account, then exchange its key for an app token.
private const val WEB_LOGIN_PROBE = """(function(){
if(!window.__zlBusy&&!window.__zenithLogin){window.__zlBusy=1;(async function(){try{
for(var i=0;i<localStorage.length;i++){try{var s=JSON.parse(localStorage.getItem(localStorage.key(i)));if(s&&typeof s.token==='string'&&s.token&&s.apiKey&&s.username){window.__zenithLogin={token:s.token,refreshToken:s.refreshToken||'',apiKey:s.apiKey,username:s.username};return;}}catch(e){}}
var r=await fetch('/api/Account',{credentials:'include',cache:'no-store'});if(!r.ok)return;var u=await r.json();if(!u||!u.username)return;
var keys=u.authKeys||[];var opds=keys.find(function(k){return k.name==='opds'});var key=(opds&&opds.key)||u.apiKey;
if(!key){window.__zenithLogin={error:'Kavita did not provide an API key for this account.'};return;}
var x=await fetch('/api/Plugin/authenticate?apiKey='+encodeURIComponent(key)+'&pluginName=Zenith',{method:'POST',credentials:'include'});
if(!x.ok){window.__zenithLogin={error:'Kavita could not authorize this app ('+x.status+').'};return;}
var l=await x.json();if(typeof l.token!=='string'||!l.token){window.__zenithLogin={error:'Kavita did not return an app sign-in token.'};return;}
var img=keys.find(function(k){return k.name==='image-only'});
window.__zenithLogin={token:l.token,refreshToken:l.refreshToken||'',apiKey:(img&&img.key)||l.apiKey||key,username:u.username};
}catch(e){}finally{window.__zlBusy=0}})();}
return window.__zenithLogin?JSON.stringify(window.__zenithLogin):null;})()"""

class MainActivity : TauriActivity() {
  private var mainWebView: WebView? = null
  private var webLoginDialog: Dialog? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applyBars(resources.configuration)
    // Back (phone button or TV remote) goes to the app first: it closes the player, menus and dialogs and steps
    // back through pages. Only when the app says it's at the start does Android leave it.
    onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val web = mainWebView
        if (web == null) { moveTaskToBack(true); return }
        web.evaluateJavascript("(function(){try{return !!(window.__zenithBack&&window.__zenithBack())}catch(e){return false}})()") { handled ->
          if (handled != "true") moveTaskToBack(true)
        }
      }
    })
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    mainWebView = webView
    webView.addJavascriptInterface(Updater(), "ZenithAndroid")
  }

  // Hands a downloaded update (an APK in the app's cache) to Android's installer
  inner class Updater {
    @JavascriptInterface
    fun isTelevision(): Boolean = packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK)

    // Kavita single sign-on (e.g. its Jellyfin button) on the Kavita website itself. Android has no second app
    // window, so the site opens in a full-screen view; the result goes back to window.__zenithWebLogin(nonce, data).
    @JavascriptInterface
    fun webLogin(url: String, nonce: String) {
      if (!nonce.matches(Regex("^[a-f0-9]{32}$"))) return
      runOnUiThread { openWebLogin(url, nonce) }
    }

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

  private fun openWebLogin(url: String, nonce: String) {
    webLoginDialog?.dismiss()
    val target = Uri.parse(url)
    val scheme = target.scheme
    if ((scheme != "https" && scheme != "http") || target.host.isNullOrEmpty()) { deliverWebLogin(nonce, null); return }
    val origin = "$scheme://${target.authority}"
    var delivered = false
    val handler = Handler(Looper.getMainLooper())
    val dialog = Dialog(this, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen)
    val web = WebView(this)
    web.settings.javaScriptEnabled = true
    web.settings.domStorageEnabled = true
    // Only web pages: a login page must not open other apps or local files.
    web.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val s = request.url.scheme
        return s != "https" && s != "http"
      }
    }
    fun finish(result: String?) {
      if (delivered) return
      delivered = true
      handler.removeCallbacksAndMessages(null)
      deliverWebLogin(nonce, result)
      dialog.dismiss()
    }
    val poll = object : Runnable {
      override fun run() {
        if (delivered) return
        val here = web.url?.let { Uri.parse(it) }
        // The probe only runs on the Kavita origin itself, never on an identity provider's page.
        if (here != null && "${here.scheme}://${here.authority}" == origin) {
          web.evaluateJavascript(WEB_LOGIN_PROBE) { value ->
            val json = runCatching { JSONTokener(value).nextValue() as? String }.getOrNull()
            if (!delivered && json != null) finish(json)
          }
        }
        handler.postDelayed(this, 1000)
      }
    }
    val bar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setBackgroundColor(Color.rgb(0x15, 0x15, 0x15))
      setPadding(32, 16, 24, 16)
      addView(TextView(this@MainActivity).apply { text = "Sign in to Kavita"; setTextColor(Color.WHITE); textSize = 17f },
        LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      addView(Button(this@MainActivity).apply { text = "Cancel"; setOnClickListener { finish(null) } })
    }
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      fitsSystemWindows = true
      setBackgroundColor(Color.rgb(0x15, 0x15, 0x15))
      addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    }
    dialog.setContentView(root)
    dialog.setOnDismissListener {
      handler.removeCallbacksAndMessages(null)
      if (!delivered) { delivered = true; deliverWebLogin(nonce, null) }
      web.destroy()
      if (webLoginDialog === dialog) webLoginDialog = null
    }
    webLoginDialog = dialog
    dialog.show()
    web.loadUrl("$origin/login")
    handler.postDelayed(poll, 1000)
  }

  private fun deliverWebLogin(nonce: String, json: String?) {
    val data = json?.let { runCatching { JSONObject(it).toString() }.getOrNull() } ?: "null"
    mainWebView?.evaluateJavascript("window.__zenithWebLogin&&window.__zenithWebLogin(${JSONObject.quote(nonce)},$data)", null)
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
