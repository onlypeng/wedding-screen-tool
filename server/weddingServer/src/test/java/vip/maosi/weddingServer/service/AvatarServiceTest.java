package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Comparator;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@link AvatarService} 落盘契约。
 *
 * <p>钉住的是「头像不进媒体库」这条要求的可观测部分：
 * ① 存下来的直链指向 {@code /avatar/raw/{uid}} 而不是图片库的 {@code /image/raw/{id}}；
 * ② 一人一份、换头像覆盖（否则换个几次头像就在磁盘上堆一串无用文件）；
 * ③ Content-Type 按上传时记录的回（猜错 = 图片裂）。
 *
 * <p>standalone，不连数据库：目录用临时目录，{@code storagePath} 走反射注入。
 *
 * @author Alex（工程师）
 */
class AvatarServiceTest {

    private Path dir;
    private AvatarService service;

    @BeforeEach
    void setUp() throws IOException {
        dir = Files.createTempDirectory("wb-avatar-test");
        service = new AvatarService();
        ReflectionTestUtils.setField(service, "storagePath", dir.toString());
    }

    @AfterEach
    void tearDown() {
        deleteRecursively(dir);
    }

    private static void deleteRecursively(Path root) {
        if (root == null || !Files.exists(root)) return;
        try (Stream<Path> walk = Files.walk(root)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                    // 临时目录清不掉不影响测试结果
                }
            });
        } catch (IOException ignored) {
            // 同上
        }
    }

    private static MockMultipartFile png(byte[] body) {
        return new MockMultipartFile("file", "a.png", "image/png", body);
    }

    @Test
    @DisplayName("保存后直链指向独立头像目录，且字节与类型都落对了")
    void save_shouldStoreBytesAndType() throws IOException {
        byte[] body = "PNG-FAKE-BYTES".getBytes(StandardCharsets.UTF_8);
        String url = service.save(7, png(body));

        assertEquals("/avatar/raw/7", url);
        // 「不进媒体库」的可观测判据：直链不再是图片库那条
        assertFalse(url.startsWith("/image/raw"), "头像直链不该再指向图片库");

        Path file = service.diskFileOf(7);
        assertNotNull(file, "头像文件应该落盘");
        assertEquals(body.length, Files.readAllBytes(file).length);
        assertEquals("image/png", service.contentTypeOf(7));
        assertTrue(service.exists(7));
    }

    @Test
    @DisplayName("同一人换头像 = 覆盖，不留垃圾文件")
    void save_shouldOverwriteForSameUid() throws IOException {
        service.save(7, png("ONE".getBytes(StandardCharsets.UTF_8)));
        service.save(7, new MockMultipartFile("file", "b.jpg", "image/jpeg", "TWO".getBytes(StandardCharsets.UTF_8)));

        // .bin + .type 两个文件，不管换了多少次
        assertEquals(2, service.fileCount(), "同一个人换头像不该在目录里堆文件");
        assertEquals("image/jpeg", service.contentTypeOf(7));
        assertEquals("TWO", new String(Files.readAllBytes(service.diskFileOf(7)), StandardCharsets.UTF_8));
        assertEquals("/avatar/raw/7", service.save(7, png("THREE".getBytes(StandardCharsets.UTF_8))));
        assertEquals(2, service.fileCount());
    }

    @Test
    @DisplayName("没上传过的人：取不到文件，Content-Type 兜底 jpeg")
    void missingAvatar_shouldBeNullAndTyped() {
        assertNull(service.diskFileOf(404), "没上传过不该有文件");
        assertFalse(service.exists(404));
        assertEquals("image/jpeg", service.contentTypeOf(404), "类型读不出来要兜底，不能返回空");
    }

    @Test
    @DisplayName("删除时 .bin 与 .type 成对清掉")
    void removeOf_shouldDeletePair() throws IOException {
        service.save(9, png("X".getBytes(StandardCharsets.UTF_8)));
        assertEquals(2, service.fileCount());

        service.removeOf(9);
        assertEquals(0, service.fileCount());
        assertNull(service.diskFileOf(9));
    }

    @Test
    @DisplayName("目录按配置项走，不写死相对路径")
    void avatarDir_shouldFollowConfig() {
        assertEquals(Paths.get(dir.toString()).normalize(), service.avatarDir().normalize());
    }
}
