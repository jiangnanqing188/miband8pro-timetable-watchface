package com.kebiao.watchface;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.provider.OpenableColumns;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.util.Arrays;
import java.util.Locale;

/** 表盘工坊：只加载 APK 内的单页编辑器，保留旧版草稿的本地地址。 */
public class MainActivity extends Activity {
    private static final String PAGE = "file:///android_asset/index.html";
    private static final int PICK_FILE = 1, WRITE_DOWNLOADS = 2;
    private static final int MAX_ANIMATION_FILES = 16;
    private static final String[] IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp"};
    private static final String[] FONT_TYPES = {"font/ttf", "font/otf", "application/x-font-ttf",
            "application/x-font-opentype", "application/font-sfnt", "application/octet-stream"};
    private static final String[] ANIMATION_TYPES = {"image/gif", "image/webp", "image/png", "image/jpeg"};
    // 老系统的文件管理器可能不认识 .json，选中后再核对文件名。
    private static final String[] JSON_TYPES = {
            "application/json", "text/json", "text/plain", "application/octet-stream"};

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private boolean pickingImage;
    private boolean pickingFont;
    private boolean pickingAnimation;
    private boolean requestingWrite;
    private boolean projectDialogOpen;
    private Runnable unregisterDialogBack;
    private volatile boolean pageReady; // JS 桥接线程只读该标记，不跨线程调用 WebView。

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(0xFF000000);
        getWindow().setNavigationBarColor(0xFF000000);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        setContentView(web, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false); // 不影响 APK 自带的 android_asset。
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setBlockNetworkLoads(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);

        web.setBackgroundColor(0xFF000000);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // 初次加载由下方 loadUrl 发起，单页编辑器无需发起任何导航。
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                pageReady = false;
                setProjectDialogOpen(false);
                finishPicker(null);
                if (!PAGE.equals(url)) view.stopLoading();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = view == web && PAGE.equals(url) && PAGE.equals(view.getUrl());
                if (pageReady) view.evaluateJavascript("window.dispatchEvent(new Event('kebiao-ready'))", null);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                int mode = params.getMode();
                boolean multiple = mode == FileChooserParams.MODE_OPEN_MULTIPLE;
                boolean image = false, font = false;
                for (String type : params.getAcceptTypes()) {
                    if (type.startsWith("image/")) image = true;
                    if (type.startsWith("font/") || ".ttf".equals(type) || ".otf".equals(type)) font = true;
                }
                // 本地页只有动图入口允许多选，普通照片和 JSON 仍限单选。
                boolean supported = mode == FileChooserParams.MODE_OPEN || (multiple && image);
                if (!pageReady || fileCallback != null || !supported) {
                    callback.onReceiveValue(null);
                    return true;
                }
                fileCallback = callback;
                pickingImage = image;
                pickingFont = font;
                pickingAnimation = multiple;
                try {
                    String[] types = multiple ? ANIMATION_TYPES : image ? IMAGE_TYPES : font ? FONT_TYPES : JSON_TYPES;
                    Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
                            .setType(image ? "image/*" : "*/*")
                            .putExtra(Intent.EXTRA_MIME_TYPES, types);
                    startActivityForResult(pick, PICK_FILE);
                } catch (ActivityNotFoundException | SecurityException e) {
                    finishPicker(null);
                    showMessage("无法打开系统文件选择器");
                }
                return true;
            }
        });
        web.addJavascriptInterface(new KebiaoBridge(this), "KebiaoApp");
        web.loadUrl(PAGE);
    }

    boolean isPageReady() {
        return pageReady;
    }

    // 只在作品窗口打开时接管返回手势，其他时间保留系统默认行为。
    void setProjectDialogOpen(boolean open) {
        if (projectDialogOpen == open || (open && !pageReady)) return;
        projectDialogOpen = open;
        if (Build.VERSION.SDK_INT >= 33 && open) {
            android.window.OnBackInvokedCallback callback = this::closeProjectDialog;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            unregisterDialogBack = () -> getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(callback);
        } else if (unregisterDialogBack != null) {
            unregisterDialogBack.run();
            unregisterDialogBack = null;
        }
    }

    private void closeProjectDialog() {
        if (pageReady) web.evaluateJavascript("Projects.back()", null);
    }

    @Override
    public void onBackPressed() {
        if (projectDialogOpen) closeProjectDialog();
        else super.onBackPressed();
    }

    private void finishPicker(Uri[] uris) {
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        if (callback != null) callback.onReceiveValue(uris);
    }

    private boolean accepts(Uri uri, int count) {
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())
                || checkUriPermission(uri, Process.myPid(), Process.myUid(),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) return false;
        ContentResolver resolver = getContentResolver();
        String type = resolver.getType(uri);
        if (pickingAnimation && count == 1) {
            // 静态、动态 WebP 的 MIME 相同，实际帧数由编辑器解码时检查。
            return "image/gif".equals(type) || "image/webp".equals(type);
        }
        if (pickingImage) return Arrays.asList(IMAGE_TYPES).contains(type);
        if (!pickingFont && ("application/json".equals(type) || "text/json".equals(type))) return true;
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst()) return false;
            String name = cursor.getString(0);
            if (name == null) return false;
            name = name.toLowerCase(Locale.ROOT);
            return pickingFont ? name.endsWith(".ttf") || name.endsWith(".otf") : name.endsWith(".json");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_FILE || fileCallback == null) return;
        Uri[] selected = null;
        try {
            if (resultCode == RESULT_CANCELED || !pageReady) return;
            if (resultCode != RESULT_OK || data == null) {
                showMessage("无法获取所选文件，请重新选择");
                return;
            }
            ClipData clip = data.getClipData();
            int count = clip == null ? 1 : clip.getItemCount();
            if (pickingAnimation && count > MAX_ANIMATION_FILES) {
                showMessage("图片序列最多选择 " + MAX_ANIMATION_FILES + " 张，请重新选择");
                return;
            }
            if (count < 1 || (!pickingAnimation && count != 1)) {
                showMessage("请选择一个文件");
                return;
            }
            Uri[] uris = new Uri[count];
            for (int i = 0; i < count; i++) {
                Uri uri = clip == null ? data.getData() : clip.getItemAt(i).getUri();
                if (!accepts(uri, count)) {
                    showMessage(pickingAnimation
                            ? "请选择可读取的 GIF 或动态 WebP，或 2 至 " + MAX_ANIMATION_FILES + " 张 PNG/JPG/WebP 图片"
                            : pickingImage ? "请选择可读取的 PNG、JPG 或 WebP 图片"
                            : pickingFont ? "请选择可读取的 TTF 或 OTF 字体" : "请选择可读取的 JSON 文件");
                    return;
                }
                uris[i] = uri;
            }
            selected = uris; // 整批通过校验后才交给 WebView。
        } catch (RuntimeException e) {
            showMessage("无法读取所选文件，请重新选择");
        } finally {
            finishPicker(selected);
        }
    }

    // 仅 Android 7–9 首次导出时请求；不保留文件数据、不在授权回调里补写。
    void requestWritePermission() {
        runOnUiThread(() -> {
            if (!pageReady || requestingWrite || isFinishing()) return;
            requestingWrite = true;
            try {
                requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, WRITE_DOWNLOADS);
            } catch (ActivityNotFoundException | SecurityException e) {
                requestingWrite = false;
                showMessage("无法申请存储权限，请在系统设置中授权后重试");
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != WRITE_DOWNLOADS) return;
        requestingWrite = false;
        showMessage(grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED
                ? "已授权，请再次导出" : "未保存，请在系统设置中允许存储权限后重试");
    }

    void showMessage(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    @Override
    protected void onDestroy() {
        pageReady = false;
        setProjectDialogOpen(false);
        finishPicker(null);
        web.removeJavascriptInterface("KebiaoApp");
        if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        web = null;
        super.onDestroy();
    }
}
