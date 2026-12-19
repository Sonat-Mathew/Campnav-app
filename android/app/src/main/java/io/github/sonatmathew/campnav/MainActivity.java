package io.github.sonatmathew.campnav;

import android.Manifest;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.ArrayList;
import java.util.List;

// The Campnav site in a WebView, plus what a web page can't do: the phone's step sensor, WiFi scans and keeping the screen on.
public class MainActivity extends Activity implements SensorEventListener {
    static final String BASE = "https://sonat-mathew.github.io/Campnav-app/";
    static final int REQ_PERMS = 1, REQ_FILE = 2;

    WebView web;
    SensorManager sensors;
    Sensor stepSensor;
    boolean counting;
    ValueCallback<Uri[]> fileCallback;
    GeolocationPermissions.Callback geoCallback;
    String geoOrigin;
    WifiManager wifi;
    boolean scanning;
    final Handler handler = new Handler(Looper.getMainLooper());
    final BroadcastReceiver wifiReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) { sendScan(); }
    };
    // Ask for a scan every 4 s. Android allows 4 scans per 2 minutes unless "Wi-Fi scan throttling" is off in Developer options.
    final Runnable scanLoop = new Runnable() {
        @Override
        public void run() {
            if (!scanning) return;
            boolean ok = wifi.startScan();
            js("window.dispatchEvent(new CustomEvent('nativewifiscan',{detail:" + ok + "}))");
            handler.postDelayed(this, 4000);
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        sensors = (SensorManager) getSystemService(SENSOR_SERVICE);
        stepSensor = sensors.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
        wifi = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);

        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " CampnavApp/" + BuildConfig.VERSION_NAME);
        web.addJavascriptInterface(new Bridge(), "CampnavNative");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String url = r.getUrl().toString();
                if (url.startsWith(BASE)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                if (has(Manifest.permission.ACCESS_FINE_LOCATION)) { cb.invoke(origin, true, false); return; }
                geoCallback = cb; geoOrigin = origin;
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_PERMS);
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = p.createIntent();
                if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(i, REQ_FILE); } catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });

        askPermissions();
        if (state != null) web.restoreState(state);
        else web.loadUrl(startUrl(getIntent()));
    }

    String startUrl(Intent i) {
        Uri u = i == null ? null : i.getData();
        return u != null && u.toString().startsWith(BASE) ? u.toString() : BASE;
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i.getData() != null) web.loadUrl(startUrl(i));
    }

    void askPermissions() {
        List<String> want = new ArrayList<>();
        if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) want.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (Build.VERSION.SDK_INT >= 29 && !has(Manifest.permission.ACTIVITY_RECOGNITION)) want.add(Manifest.permission.ACTIVITY_RECOGNITION);
        if (!want.isEmpty()) requestPermissions(want.toArray(new String[0]), REQ_PERMS);
    }

    boolean has(String p) { return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (geoCallback != null) {
            geoCallback.invoke(geoOrigin, has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION), false);
            geoCallback = null;
        }
        if (counting) startSteps();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != REQ_FILE || fileCallback == null) { super.onActivityResult(code, result, data); return; }
        Uri[] uris = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                uris = new Uri[data.getClipData().getItemCount()];
                for (int k = 0; k < uris.length; k++) uris[k] = data.getClipData().getItemAt(k).getUri();
            } else if (data.getData() != null) uris = new Uri[]{data.getData()};
        }
        fileCallback.onReceiveValue(uris);
        fileCallback = null;
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        stopWifi();
        sensors.unregisterListener(this);
        web.destroy();
        super.onDestroy();
    }

    // ---- step sensor ----
    boolean startSteps() {
        if (stepSensor == null) return false;
        if (Build.VERSION.SDK_INT >= 29 && !has(Manifest.permission.ACTIVITY_RECOGNITION)) {
            requestPermissions(new String[]{Manifest.permission.ACTIVITY_RECOGNITION}, REQ_PERMS);
            return false;
        }
        return sensors.registerListener(this, stepSensor, SensorManager.SENSOR_DELAY_FASTEST);
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        if (e.sensor.getType() == Sensor.TYPE_STEP_DETECTOR) js("window.dispatchEvent(new CustomEvent('nativestep'))");
    }

    @Override
    public void onAccuracyChanged(Sensor s, int a) { }

    // ---- WiFi ----
    void startWifi() {
        if (scanning) return;
        scanning = true;
        registerReceiver(wifiReceiver, new IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION));
        sendScan();
        handler.post(scanLoop);
    }

    void stopWifi() {
        if (!scanning) return;
        scanning = false;
        handler.removeCallbacks(scanLoop);
        try { unregisterReceiver(wifiReceiver); } catch (Exception ignored) { }
    }

    void sendScan() {
        List<ScanResult> list;
        try { list = wifi.getScanResults(); } catch (SecurityException e) { return; }
        StringBuilder b = new StringBuilder("[");
        long now = android.os.SystemClock.elapsedRealtime() * 1000;
        for (ScanResult r : list) {
            if (b.length() > 1) b.append(',');
            b.append("{\"b\":\"").append(r.BSSID).append("\",\"l\":").append(r.level)
             .append(",\"f\":").append(r.frequency).append(",\"age\":").append((now - r.timestamp) / 1000000).append('}');
        }
        b.append(']');
        js("window.dispatchEvent(new CustomEvent('nativewifi',{detail:" + b + "}))");
    }

    void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

    class Bridge {
        @JavascriptInterface
        public String info() {
            return "{\"version\":\"" + BuildConfig.VERSION_NAME + "\",\"stepSensor\":" + (stepSensor != null) + ",\"wifi\":" + (wifi != null) + ",\"wifiOn\":" + (wifi != null && wifi.isWifiEnabled()) + "}";
        }

        @JavascriptInterface
        public boolean startSteps() {
            counting = true;
            return MainActivity.this.startSteps();
        }

        @JavascriptInterface
        public void stopSteps() {
            counting = false;
            sensors.unregisterListener(MainActivity.this, stepSensor);
        }

        @JavascriptInterface
        public boolean startWifi() {
            if (wifi == null) return false;
            if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) {
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION}, REQ_PERMS);
                return false;
            }
            runOnUiThread(MainActivity.this::startWifi);
            return true;
        }

        @JavascriptInterface
        public void stopWifi() { runOnUiThread(MainActivity.this::stopWifi); }

        @JavascriptInterface
        public void keepAwake(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
    }
}
