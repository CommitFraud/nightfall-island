package com.commitfraud.nightfallisland;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public final class GameActivity extends Activity {
    private static CompletableFuture<String> server;
    private WebView game;
    private TextView status;
    private ProgressBar progress;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setGravity(Gravity.CENTER);
        screen.setPadding(32, 24, 32, 24);
        screen.setBackgroundColor(Color.rgb(17, 27, 31));
        TextView title = new TextView(this);
        title.setText("Nightfall Island");
        title.setTextSize(32);
        title.setTextColor(Color.WHITE);
        screen.addView(title);
        status = new TextView(this);
        status.setPadding(0, 16, 0, 16);
        status.setText("Checking for updates and starting the local server…");
        status.setTextColor(Color.WHITE);
        screen.addView(status);
        progress = new ProgressBar(this);
        screen.addView(progress);
        setContentView(screen);
        startServer().whenComplete((address, error) -> runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (error != null) {
                android.util.Log.e("NightfallIsland", "Local server startup failed", error);
                progress.setVisibility(View.GONE);
                status.setText("The local server could not start. Close Nightfall Island and reopen it.");
            } else {
                showGame(address);
            }
        }));
    }

    private CompletableFuture<String> startServer() {
        synchronized (GameActivity.class) {
            if (server != null && !server.isCompletedExceptionally()) return server;
            CompletableFuture<String> ready = new CompletableFuture<>();
            server = ready;
            android.content.Context context = getApplicationContext();
            new Thread(() -> {
                try {
                    File root = new File(context.getFilesDir(), "game");
                    installGame(context, root);
                    if (!Python.isStarted()) Python.start(new AndroidPlatform(context));
                    com.chaquo.python.PyObject launcher = Python.getInstance().getModule("mobile_launcher");
                    launcher.callAttr("update", root.getPath());
                    launcher.callAttr("serve", root.getPath(), new Ready(ready));
                } catch (Exception error) {
                    ready.completeExceptionally(error);
                    synchronized (GameActivity.class) {
                        if (server == ready) server = null;
                    }
                }
            }, "Nightfall local server").start();
            return ready;
        }
    }

    public static final class Ready {
        private final CompletableFuture<String> future;
        Ready(CompletableFuture<String> future) { this.future = future; }
        public void accept(String address) { future.complete(address); }
    }

    private static void installGame(android.content.Context context, File directory) throws IOException {
        File version = new File(directory, "VERSION");
        String bundledVersion = null;
        try (ZipInputStream zip = new ZipInputStream(context.getAssets().open("NightfallIsland.zip"))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (entry.getName().equals("VERSION")) {
                    bundledVersion = readText(zip);
                    break;
                }
            }
        }
        if (bundledVersion == null) throw new IOException("Missing game version");
        if (version.isFile()) {
            try (InputStream input = new java.io.FileInputStream(version)) {
                if (compareVersions(readText(input), bundledVersion) >= 0) return;
            }
        }
        String root = directory.getCanonicalPath() + File.separator;
        try (ZipInputStream zip = new ZipInputStream(context.getAssets().open("NightfallIsland.zip"))) {
            ZipEntry entry;
            byte[] buffer = new byte[8192];
            while ((entry = zip.getNextEntry()) != null) {
                String name = entry.getName();
                if (entry.isDirectory() || name.equals("VERSION")) continue;
                File file = new File(directory, name);
                if (!file.getCanonicalPath().startsWith(root)) throw new IOException("Invalid game asset path");
                if (name.equals("update.json") && file.isFile()) continue;
                File parent = file.getParentFile();
                if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("Cannot create game directory");
                try (FileOutputStream out = new FileOutputStream(file)) {
                    int n;
                    while ((n = zip.read(buffer)) != -1) out.write(buffer, 0, n);
                }
            }
        }
        try (FileOutputStream out = new FileOutputStream(version)) {
            out.write(bundledVersion.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static String readText(InputStream input) throws IOException {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] buffer = new byte[128];
        int n;
        while ((n = input.read(buffer)) != -1) data.write(buffer, 0, n);
        return new String(data.toByteArray(), StandardCharsets.UTF_8).trim();
    }

    private static int compareVersions(String a, String b) {
        String[] installed = a.split("\\."), bundled = b.split("\\.");
        for (int i = 0; i < Math.max(installed.length, bundled.length); i++) {
            int x = i < installed.length ? Integer.parseInt(installed[i]) : 0;
            int y = i < bundled.length ? Integer.parseInt(bundled[i]) : 0;
            if (x != y) return Integer.compare(x, y);
        }
        return 0;
    }

    private void showGame(String address) {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        game = new WebView(this);
        game.getSettings().setJavaScriptEnabled(true);
        game.getSettings().setDomStorageEnabled(true);
        game.getSettings().setAllowFileAccess(false);
        game.getSettings().setAllowContentAccess(false);
        game.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String scheme = url.getScheme();
                if ("http".equals(scheme) && ("localhost".equals(url.getHost()) || "127.0.0.1".equals(url.getHost()))) {
                    return false;
                }
                if (request.isForMainFrame() && ("http".equals(scheme) || "https".equals(scheme))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url)); }
                    catch (android.content.ActivityNotFoundException ignored) { }
                }
                return true;
            }
        });
        setContentView(game);
        game.loadUrl(address);
    }

    @Override
    protected void onDestroy() {
        if (game != null) game.destroy();
        super.onDestroy();
    }
}
