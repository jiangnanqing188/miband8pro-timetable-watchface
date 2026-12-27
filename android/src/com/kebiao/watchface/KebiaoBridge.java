package com.kebiao.watchface;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** 只向本地编辑器提供私有作品库和固定的导出类型，不接受网页指定的路径。 */
public class KebiaoBridge {
    private final MainActivity act;

    KebiaoBridge(MainActivity act) {
        this.act = act;
    }

    private interface ProjectAction {
        String run(ProjectStore store) throws IOException, JSONException;
    }

    @JavascriptInterface
    public boolean isPageReady() {
        return act.isPageReady();
    }

    @JavascriptInterface
    public void setProjectDialogOpen(boolean open) {
        if (act.isPageReady()) act.runOnUiThread(() -> act.setProjectDialogOpen(open));
    }

    private String projects(ProjectAction action) {
        if (!act.isPageReady()) return "ERR:仅允许本地编辑器访问";
        try {
            return "OK:" + action.run(new ProjectStore(act.getFilesDir()));
        } catch (ProjectStore.Failure e) {
            return "ERR:" + e.getMessage();
        } catch (JSONException e) {
            return "ERR:作品信息无效";
        } catch (IOException | RuntimeException e) {
            return "ERR:无法读写我的表盘，请检查本机可用空间";
        }
    }

    @JavascriptInterface
    public String listProjects() {
        return projects(store -> {
            JSONArray list = new JSONArray();
            for (String meta : store.list()) {
                if (meta == null) { list.put(JSONObject.NULL); continue; }
                try { list.put(new JSONObject(meta)); }
                catch (JSONException e) { list.put(JSONObject.NULL); }
            }
            return list.toString();
        });
    }

    @JavascriptInterface
    public String readProject(String id, int revision) {
        return projects(store -> store.read(id, revision));
    }

    @JavascriptInterface
    public String writeProject(String id, int expectedRevision, String meta, String raw) {
        return projects(store -> {
            if (meta == null || meta.length() > ProjectStore.MAX_META) throw new ProjectStore.Failure("作品信息无效");
            JSONObject info = new JSONObject(meta);
            String name = info.getString("name"), thumb = info.getString("thumb");
            Object rev = info.get("rev"), updated = info.get("updated");
            if (info.length() != 5 || id == null || !id.equals(info.get("id"))
                    || !(rev instanceof Integer || rev instanceof Long) || info.getLong("rev") != expectedRevision + 1L
                    || !(updated instanceof Long || updated instanceof Integer) || info.getLong("updated") <= 0
                    || !(info.get("name") instanceof String) || name.trim().isEmpty() || name.length() > 32
                    || !thumb.matches("data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}")) {
                throw new ProjectStore.Failure("作品信息无效");
            }
            store.write(id, expectedRevision, info.toString(), raw);
            return "";
        });
    }

    @JavascriptInterface
    public String deleteProject(String id, int revision) {
        return projects(store -> { store.delete(id, revision); return ""; });
    }

    private static String mimeType(String filename) {
        if ("kebiao.face".equals(filename)) return "application/octet-stream";
        if ("表盘工程.json".equals(filename) || "表盘组件.json".equals(filename)
                || "动态背景.json".equals(filename) || "表盘作品备份.json".equals(filename)) return "application/json";
        if ("表盘背景.png".equals(filename)) return "image/png";
        return null;
    }

    /** 同步协议：OK:Download/实际文件名:字节数 或 ERR:原因。 */
    @JavascriptInterface
    public String saveFile(String base64, String filename) {
        if (!act.isPageReady()) return "ERR:仅允许本地编辑器导出";
        String mime = mimeType(filename);
        if (mime == null) return "ERR:不支持的导出文件名";
        // 网页通过 btoa 传入纯 Base64；Android 解码器本身会跳过非法字符。
        if (base64 == null || base64.length() % 4 != 0 || !base64.matches("[A-Za-z0-9+/]+={0,2}")) {
            return "ERR:文件数据为空或编码无效";
        }
        boolean legacy = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q;
        if (legacy && act.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            act.requestWritePermission();
            return "ERR:未保存，请允许存储权限后再次导出";
        }
        try {
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            String name = legacy ? writeLegacy(filename, data) : writeDownload(filename, mime, data);
            return "OK:" + Environment.DIRECTORY_DOWNLOADS + "/" + name + ":" + data.length;
        } catch (IOException | RuntimeException e) {
            return "ERR:下载目录写入失败：" + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
        }
    }

    // Android 10+：写完、关闭、发布均成功才返回 OK；同名时使用系统实际分配的名称。
    private String writeDownload(String filename, String mime, byte[] data) throws IOException {
        ContentResolver resolver = act.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("无法创建文件");
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("无法打开文件");
                out.write(data);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1) throw new IOException("无法发布文件");
            // 解除 pending 时系统仍可能为同名文件改名。
            try (Cursor cursor = resolver.query(uri, new String[]{MediaStore.MediaColumns.DISPLAY_NAME},
                    null, null, null)) {
                if (cursor == null || !cursor.moveToFirst() || cursor.isNull(0)) {
                    throw new IOException("无法确认文件名");
                }
                return cursor.getString(0);
            }
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
    }

    // Android 7–9：公共 Download 目录，不覆盖已有工程或同名文件。
    private static String writeLegacy(String filename, byte[] data) throws IOException {
        if (!Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState())) {
            throw new IOException("存储空间不可写");
        }
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("无法创建下载目录");
        int dot = filename.lastIndexOf('.');
        for (int i = 0; i < 100; i++) {
            String name = i == 0 ? filename : filename.substring(0, dot) + " (" + i + ")" + filename.substring(dot);
            File file = new File(dir, name);
            if (!file.createNewFile()) continue;
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(data);
            } catch (IOException | RuntimeException e) {
                if (!file.delete()) throw new IOException("写入失败，请清理下载目录中的残留文件 " + name, e);
                throw e;
            }
            return name;
        }
        throw new IOException("同名文件过多，请先整理下载目录");
    }

    @JavascriptInterface
    public void toast(String message) {
        if (act.isPageReady()) act.runOnUiThread(() -> act.showMessage(message));
    }

    @JavascriptInterface
    public String version() {
        if (!act.isPageReady()) return "ERR:仅允许本地编辑器访问";
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }
}
