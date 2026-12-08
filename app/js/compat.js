// Runs before everything else, in old-style JavaScript on purpose: if this device's web engine is too old
// for the app (some older TVs and Android 7 devices), say so plainly instead of stopping on a blank screen.
(function () {
  var ok = true;
  // Feature checks, not eval: the app's security policy blocks eval, which made this misfire on every device.
  // String.replaceAll and Promise.allSettled arrived with Chrome 85, after the newer syntax the app uses.
  ok = typeof ''.replaceAll === 'function' && typeof Promise.allSettled === 'function';
  if (ok) return;
  var ua = navigator.userAgent, m = ua.match(/Chrome\/(\d+)/), ver = m ? 'Chrome ' + m[1] : 'unknown';
  window.ZENITH_TOO_OLD = true;
  document.addEventListener('DOMContentLoaded', function () {
    document.body.innerHTML = '<div style="font-family:sans-serif;color:#e8e8f0;background:#0b0b10;position:fixed;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;padding:40px;text-align:center">' +
      '<div style="max-width:620px"><h1 style="font-size:28px;margin:0 0 14px">This device\'s web engine is too old</h1>' +
      '<p style="font-size:17px;line-height:1.5;color:#b8b8c8;margin:0 0 10px">Zenithfin needs a newer Android System WebView (version 85 or later). This device has ' + ver + '.</p>' +
      '<p style="font-size:17px;line-height:1.5;color:#b8b8c8;margin:0">Check for a system update in the device\'s settings, then open Zenithfin again.</p></div></div>';
  });
})();
