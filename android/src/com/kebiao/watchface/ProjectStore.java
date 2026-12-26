package com.kebiao.watchface;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.CRC32;

import static java.nio.charset.StandardCharsets.UTF_8;

/** 仅保存本机作品。元数据由桥接层校验，版本只取自文件头。 */
final class ProjectStore {
    static final int MAX_META = 128 * 1024;
    private static final int MAX_RAW = 8 * 1024 * 1024;
    private static final String PREFIX = "project-";
    private static final int MAGIC = 0x57465031; // WFP1
    private static final String CONFLICT = "作品已更改或删除，请刷新作品列表后重试";
    private final File dir;

    // 只有这些错误可以直接展示给网页，不暴露系统异常里的私有路径。
    static final class Failure extends IOException {
        Failure(String reason) { super(reason); }
    }

    ProjectStore(File filesDir) throws IOException {
        if (filesDir == null) throw new IOException();
        dir = new File(filesDir.getCanonicalFile(), "watchface-projects");
        if (!dir.equals(dir.getCanonicalFile()) || (!dir.isDirectory() && !dir.mkdir() && !dir.isDirectory())) {
            throw new IOException();
        }
    }

    private File file(String id) throws IOException {
        if (id == null || !id.matches("[0-9a-f]{32}")) throw new Failure("作品编号无效");
        File file = new File(dir, PREFIX + id);
        if (!file.equals(file.getCanonicalFile())) throw new Failure("作品路径无效");
        return file;
    }

    List<String> list() throws IOException {
        String[] names = dir.list();
        if (names == null) throw new IOException();
        List<String> result = new ArrayList<>();
        for (String name : names) {
            if (!name.startsWith(PREFIX) || name.endsWith(".tmp")) continue;
            try {
                result.add(new String(load(file(name.substring(PREFIX.length())), 0), UTF_8));
            } catch (IOException e) {
                // 用空项让界面提示列表不完整，不修复、不删除原文件，也不暴露路径。
                result.add(null);
            }
        }
        return result;
    }

    String read(String id, int revision) throws IOException {
        if (revision <= 0) throw new Failure("作品版本无效");
        return new String(load(file(id), revision), UTF_8);
    }

    private static int checksum(File file, int revision, byte[] data) {
        CRC32 crc = new CRC32();
        crc.update((file.getName() + ":" + revision + ":").getBytes(UTF_8));
        crc.update(data);
        return (int) crc.getValue();
    }

    // 仅列表用 0：不预读正文。长度与数据来自同一个打开的文件，避免替换时混读两版。
    private static byte[] load(File file, int expected) throws IOException {
        if (!file.isFile()) throw new Failure(CONFLICT);
        try (FileInputStream stream = new FileInputStream(file);
             DataInputStream in = new DataInputStream(stream)) {
            int magic = in.readInt(), rev = in.readInt(), metaSize = in.readInt(), rawSize = in.readInt();
            int metaCrc = in.readInt(), rawCrc = in.readInt();
            if (magic != MAGIC || rev <= 0 || metaSize <= 0 || metaSize > MAX_META
                    || rawSize <= 0 || rawSize > MAX_RAW || stream.getChannel().size() != 24L + metaSize + rawSize) {
                throw new Failure("作品文件损坏");
            }
            byte[] meta = new byte[metaSize];
            in.readFully(meta);
            if (checksum(file, rev, meta) != metaCrc) throw new Failure("作品信息损坏");
            if (expected == 0) return meta;
            if (rev != expected) throw new Failure(CONFLICT);
            byte[] raw = new byte[rawSize];
            in.readFully(raw);
            if (checksum(file, rev, raw) != rawCrc) throw new Failure("作品内容损坏");
            return raw;
        }
    }

    private static byte[] encode(String text, int limit, String error) throws IOException {
        if (text == null || text.isEmpty() || text.length() > limit) throw new Failure(error);
        byte[] data = text.getBytes(UTF_8);
        if (data.length > limit) throw new Failure(error);
        return data;
    }

    void write(String id, int expected, String meta, String raw) throws IOException {
        if (expected < 0 || expected == Integer.MAX_VALUE) throw new Failure("作品版本无效");
        File target = file(id);
        byte[] info = encode(meta, MAX_META, "作品信息为空或超过 128 KiB");
        byte[] data = encode(raw, MAX_RAW, "工程为空或超过 8 MiB");
        int rev = expected + 1;
        // 同一 App 进程的多个 Activity/桥接实例共用锁，检查与提交不可分割。
        synchronized (ProjectStore.class) {
            if (expected == 0) {
                if (target.exists()) throw new Failure(CONFLICT);
            } else {
                load(target, expected);
            }
            File temp = new File(dir, target.getName() + ".tmp");
            if (temp.isFile() && !temp.delete()) throw new IOException();
            if (!temp.createNewFile()) throw new IOException();
            try {
                try (FileOutputStream stream = new FileOutputStream(temp);
                     DataOutputStream out = new DataOutputStream(stream)) {
                    out.writeInt(MAGIC);
                    out.writeInt(rev);
                    out.writeInt(info.length);
                    out.writeInt(data.length);
                    out.writeInt(checksum(target, rev, info));
                    out.writeInt(checksum(target, rev, data));
                    out.write(info);
                    out.write(data);
                    out.flush();
                    stream.getFD().sync();
                }
                // Android 同目录 rename 原子替换，绝不先删除原件。
                if (!temp.renameTo(target)) throw new IOException();
            } finally {
                if (temp.exists()) temp.delete();
            }
        }
    }

    void delete(String id, int revision) throws IOException {
        if (revision <= 0) throw new Failure("作品版本无效");
        File target = file(id);
        synchronized (ProjectStore.class) {
            load(target, revision);
            if (!target.delete()) throw new IOException();
        }
    }
}
