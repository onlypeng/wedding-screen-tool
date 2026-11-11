package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.mapper.ImageMapper;

import javax.imageio.ImageIO;
import java.awt.AlphaComposite;
import java.awt.Color;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * 上传治理（{@link ImageService#saveImageEntity} 走 {@code clampForStorage}）的契约：
 * 超限图夹到 1920 边 / 1MB，合规图一个字节不动，格式按魔数判而非客户端 Content-Type，
 * 透明 PNG 保 PNG、不透明 PNG 转 JPEG，解不了的格式原样入库。
 *
 * <p><b>为什么值得单测</b>：这条链路任何一环退化的表现都不是报错，而是
 * 「库里又躺了一张 21MB 的图」或者「装饰图的透明变白块」——都要等到婚礼当天
 * 首屏转圈才能发现。而这些规则（透明判定、魔数判定、降级原样）全是纯函数行为，
 * standalone 就能钉死。
 *
 * <p>standalone：{@code baseMapper} 用 Mockito 替掉，捕获 insert 的实体，不碰数据库。
 *
 * @author Alex（工程师）
 */
class ImageServiceUploadClampTest {

    /** 跑一次 saveImageEntity，把 insert 进库的实体捕获回来（MP 的 save → baseMapper.insert） */
    private static Image saveCapturing(MockMultipartFile file, String group) throws IOException {
        ImageMapper mapper = Mockito.mock(ImageMapper.class);
        final Image[] captured = new Image[1];
        when(mapper.insert(any())).thenAnswer(inv -> {
            captured[0] = inv.getArgument(0);
            return 1;
        });
        ImageService service = new ImageService();
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
        service.saveImageEntity(file, group);
        assertNotNull(captured[0], "实体应被 insert");
        return captured[0];
    }

    private static byte[] encode(BufferedImage img, String format) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(img, format, out), "测试图编码失败：" + format);
        return out.toByteArray();
    }

    /** 渐变 JPEG：纯色图压完太小，渐变才像张真照片 */
    private static byte[] jpeg(int w, int h) throws IOException {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setPaint(new GradientPaint(0, 0, Color.CYAN, w, h, Color.MAGENTA));
        g.fillRect(0, 0, w, h);
        g.dispose();
        return encode(img, "jpg");
    }

    /** 不透明 PNG（照片存 PNG 的浪费场景） */
    private static byte[] opaquePng(int w, int h) throws IOException {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setPaint(new GradientPaint(0, 0, Color.ORANGE, w, h, Color.BLUE));
        g.fillRect(0, 0, w, h);
        g.dispose();
        return encode(img, "png");
    }

    /** 带真实透明区的 PNG（装饰素材）：四角透明、中间不透明色块 */
    private static byte[] transparentPng(int w, int h) throws IOException {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setComposite(AlphaComposite.Clear);
        g.fillRect(0, 0, w, h);                       // 全透明底
        g.setComposite(AlphaComposite.SrcOver);
        g.setColor(new Color(220, 40, 60));
        g.fillRect(w / 4, h / 4, w / 2, h / 2);       // 中间不透明
        g.dispose();
        return encode(img, "png");
    }

    private static BufferedImage decode(byte[] bytes) throws IOException {
        return ImageIO.read(new java.io.ByteArrayInputStream(bytes));
    }

    private static int maxEdge(byte[] bytes) throws IOException {
        BufferedImage img = decode(bytes);
        assertNotNull(img, "入库字节应可解码");
        return Math.max(img.getWidth(), img.getHeight());
    }

    @Test
    @DisplayName("超大 JPEG 被夹到 1920 边 / 1MB 以内，类型仍是 jpeg")
    void bigJpeg_shouldClampToMaxEdgeAndBytes() throws IOException {
        byte[] input = jpeg(3000, 2000);
        assertTrue(input.length > 0);

        Image saved = saveCapturing(
                new MockMultipartFile("file", "big.jpg", "image/jpeg", input), "");

        assertEquals("image/jpeg", saved.getFileType());
        assertEquals(1920, maxEdge(saved.getFileData()));
        assertEquals(1280, decode(saved.getFileData()).getHeight());
        assertTrue(saved.getFileSize() <= ImageService.UPLOAD_MAX_BYTES,
                "应压到字节上限以内，实际 " + saved.getFileSize());
        assertTrue(saved.getFileSize() < input.length, "夹了应该更小");
        // fileSize 必须与真实字节一致：媒体库的体积列按它展示
        assertEquals(saved.getFileData().length, saved.getFileSize().intValue());
    }

    @Test
    @DisplayName("合规小图原样入库：字节逐一相同，不二次压缩")
    void smallJpeg_shouldStayUntouched() throws IOException {
        byte[] input = jpeg(800, 600);

        Image saved = saveCapturing(
                new MockMultipartFile("file", "small.jpg", "image/jpeg", input), "");

        assertEquals("image/jpeg", saved.getFileType());
        assertArrayEquals(input, saved.getFileData(), "合规图不该被重编码");
        assertEquals(input.length, saved.getFileSize().intValue());
    }

    @Test
    @DisplayName("不透明大 PNG 转 JPEG：类型、扩展名、边长全部跟着换")
    void opaquePng_shouldConvertToJpeg() throws IOException {
        byte[] input = opaquePng(2500, 1500);

        Image saved = saveCapturing(
                new MockMultipartFile("file", "poster.png", "image/png", input), "");

        assertEquals("image/jpeg", saved.getFileType());
        assertEquals("poster.jpg", saved.getFilename(), "扩展名应跟着格式走");
        assertEquals(1920, maxEdge(saved.getFileData()));
        assertTrue(saved.getFileSize() < input.length,
                "照片存 PNG 是纯浪费，转了应该小一个量级");
    }

    @Test
    @DisplayName("带透明区的大 PNG 保 PNG：透明不能变白块，扩展名不动")
    void transparentPng_shouldKeepPngWithAlpha() throws IOException {
        byte[] input = transparentPng(2500, 1500);

        Image saved = saveCapturing(
                new MockMultipartFile("file", "deco.png", "image/png", input), "");

        assertEquals("image/png", saved.getFileType());
        assertEquals("deco.png", saved.getFilename());
        assertEquals(1920, maxEdge(saved.getFileData()));
        assertTrue(decode(saved.getFileData()).getColorModel().hasAlpha(),
                "透明区必须保住：转 JPEG 会把装饰素材的透明压成白块");
    }

    @Test
    @DisplayName("格式按魔数判：客户端 Content-Type 撒赖也不影响治理")
    void wrongContentType_shouldStillClampByMagicBytes() throws IOException {
        byte[] input = jpeg(2800, 1800);

        Image saved = saveCapturing(
                new MockMultipartFile("file", "mystery.bin", "application/octet-stream", input), "");

        assertEquals("image/jpeg", saved.getFileType(), "类型按真实格式修正，不信客户端");
        assertEquals(1920, maxEdge(saved.getFileData()));
    }

    @Test
    @DisplayName("GIF 等治不了的格式原样入库：治理不能把动图治成静态图")
    void gif_shouldStayAsIs() throws IOException {
        byte[] input = "GIF89a-some-body-bytes-here".getBytes();

        Image saved = saveCapturing(
                new MockMultipartFile("file", "dance.gif", "image/gif", input), "");

        assertArrayEquals(input, saved.getFileData());
        assertEquals("image/gif", saved.getFileType());
        assertEquals("dance.gif", saved.getFilename());
    }

    @Test
    @DisplayName("解码不了的字节（坏 JPEG 头）原样入库，不把上传搞失败")
    void corruptJpeg_shouldStayAsIs() throws IOException {
        // 魔数是 JPEG（FF D8 FF），后面是垃圾：ImageIO.read 返回 null
        byte[] input = new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0,
                0, 0x10, 'J', 'F', 'I', 'F', 0, 0, 'g', 'a', 'r', 'b', 'a', 'g', 'e'};

        Image saved = saveCapturing(
                new MockMultipartFile("file", "broken.jpg", "image/jpeg", input), "");

        assertArrayEquals(input, saved.getFileData());
        assertEquals("image/jpeg", saved.getFileType());
        assertFalse(saved.getScreenEnabled(), "新上传默认不上墙（既有契约不被治理破坏）");
    }
}
