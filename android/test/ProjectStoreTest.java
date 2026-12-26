package com.kebiao.watchface;

import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

/** 只测私有目录文件层；用临时文件，不依赖 Android 或设备。 */
public final class ProjectStoreTest {
    private static final String ID = "0123456789abcdef0123456789abcdef";
    private static final String OTHER = "11111111111111111111111111111111";
    private static final String META = "{\"name\":\"初雪\"}";
    private static final String DATA = "{\"title\":\"山与月\"}";
    private interface Operation { void run() throws IOException; }

    private static void fails(Operation action) throws IOException {
        try { action.run(); throw new AssertionError("应拒绝本次操作"); }
        catch (IOException expected) { /* 原文件在调用后单独核对 */ }
    }
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("作品库状态不符");
    }
    private static String repeat(char ch, int size) {
        char[] data = new char[size];
        Arrays.fill(data, ch);
        return new String(data);
    }

    public static void main(String[] args) throws IOException {
        Path root = Files.createTempDirectory("watchface-test-");
        try {
            ProjectStore store = new ProjectStore(root.toFile());
            check(store.list().isEmpty());
            String large = "{\"photo\":\"" + repeat('a', 3 * 1024 * 1024) + "\"}";
            store.write(ID, 0, META, large);
            ProjectStore reopened = new ProjectStore(root.toFile());
            check(reopened.list().equals(Collections.singletonList(META)) && reopened.read(ID, 1).equals(large));
            fails(() -> reopened.write(ID, 0, META, DATA));
            fails(() -> reopened.read(ID, 0));
            fails(() -> reopened.write("../" + ID, 0, META, DATA));
            fails(() -> reopened.delete(OTHER, 1));
            check(store.read(ID, 1).equals(large));
            reopened.write(ID, 1, META, DATA);
            fails(() -> store.read(ID, 1));
            fails(() -> store.write(ID, 1, META, large));
            fails(() -> store.delete(ID, 1));
            fails(() -> store.write(ID, 2, repeat('云', 50000), DATA));
            fails(() -> store.write(ID, 2, META, repeat('雪', 3 * 1024 * 1024)));
            check(store.read(ID, 2).equals(DATA));

            Path dir = root.resolve("watchface-projects");
            Path temp = Files.createDirectory(dir.resolve("project-" + ID + ".tmp"));
            fails(() -> store.write(ID, 2, META, large));
            Files.delete(temp);
            check(reopened.read(ID, 2).equals(DATA));
            Path other = dir.resolve("project-" + OTHER);
            Files.createSymbolicLink(other, dir.resolve("project-" + ID));
            fails(() -> reopened.read(OTHER, 2));
            fails(() -> reopened.delete(OTHER, 2));
            Files.delete(other);
            store.write(OTHER, 0, "{}", DATA);
            try (RandomAccessFile bad = new RandomAccessFile(other.toFile(), "rw")) {
                bad.seek(bad.length() - 1); bad.writeByte(0);
                check(store.list().size() == 2); // 列表不会读正文，打开或写入时必须拒绝坏数据。
                fails(() -> store.read(OTHER, 1));
                fails(() -> store.write(OTHER, 1, META, DATA));
                bad.setLength(5);
            }
            List<String> partial = store.list();
            check(partial.size() == 2 && partial.contains(META) && partial.contains(null) && Files.size(other) == 5);
            reopened.delete(ID, 2);
            check(store.list().equals(Collections.singletonList(null)));
            fails(() -> store.write(ID, 2, META, DATA));
            System.out.println("✓ 作品私有存储：大工程、重开、版本冲突、路径与字节上限、写入失败、损坏隔离和删除");
        } finally {
            try (Stream<Path> paths = Files.walk(root)) {
                for (Path p : paths.sorted(Comparator.reverseOrder()).toArray(Path[]::new)) Files.delete(p);
            }
        }
    }
}
