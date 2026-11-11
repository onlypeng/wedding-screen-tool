package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.mapper.ImageMapper;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * 存量一键治理（{@link ImageService#clampExisting()}）的契约：
 * 超限图按上传同一套规则<b>原地重编码</b>（id 不动），合规图/GIF 一个字节不碰，
 * 治理结果必然更小（不会越压越糊），重复跑不再动（幂等）。
 *
 * <p><b>为什么值得单测</b>：这条链路任何一环退化的表现都不是报错，而是
 * 「点了治理、库里那张 21MB 的 PNG 还在」或者「id 被换掉、分享封面 404」——
 * 后者正是「删旧封面前先看配置指向谁」那个坑的放大版。规则全是纯函数行为，
 * standalone（mock 掉 baseMapper）就能钉死。
 *
 * <p>standalone：{@code baseMapper} 用 Mockito 替掉，捕获 updateById 的实体，不碰数据库。
 */
class ImageServiceClampExistingTest {

    /** 造一个带 id 和字节的库内行 */
    private static Image row(int id, byte[] data, String type, String name) {
        Image img = new Image();
        img.setId(id);
        img.setFileData(data);
        img.setFileType(type);
        img.setFilename(name);
        img.setFileSize((long) data.length);
        return img;
    }

    /**
     * 跑一次 clampExisting：selectList 返回 rows，updateById 的实体捕获回来看。
     *
     * @return [报告, 被更新的实体(无更新为 null)]
     */
    private static Object[] runClamp(List<Image> rows) {
        ImageMapper mapper = Mockito.mock(ImageMapper.class);
        when(mapper.selectList(any())).thenReturn(rows);
        final Image[] updated = new Image[1];
        when(mapper.updateById(any())).thenAnswer(inv -> {
            updated[0] = inv.getArgument(0);
            return 1;
        });
        ImageService service = new ImageService();
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
        ImageService.ExistingClampReport report = service.clampExisting();
        return new Object[]{report, updated[0]};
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

    private static int maxEdge(byte[] bytes) throws IOException {
        BufferedImage img = ImageIO.read(new java.io.ByteArrayInputStream(bytes));
        assertNotNull(img, "字节应可解码");
        return Math.max(img.getWidth(), img.getHeight());
    }

    @Test
    @DisplayName("超大图被原地治理：id 不变、字节更小、边长夹到 1920、类型与 fileSize 一致")
    void bigImage_shouldBeClampedInPlace() throws IOException {
        byte[] big = jpeg(3000, 2000);
        Image before = row(7, big, "image/jpeg", "big.jpg");

        Object[] out = runClamp(List.of(before));
        @SuppressWarnings("unchecked")
        ImageService.ExistingClampReport report = (ImageService.ExistingClampReport) out[0];
        Image after = (Image) out[1];

        assertNotNull(after, "超限图应被更新");
        assertEquals(7, after.getId(), "id 必须不变：share.imageUrl / photos[].url / 大屏勾选都指着它");
        assertTrue(after.getFileData().length < big.length, "治完应该更小");
        assertEquals(1920, maxEdge(after.getFileData()));
        assertEquals("image/jpeg", after.getFileType());
        assertEquals(after.getFileData().length, after.getFileSize().intValue(),
                "fileSize 必须与真实字节一致：媒体库的体积列按它展示");
        // 报告：管理台要照它汇报
        assertEquals(1, report.scanned);
        assertEquals(1, report.clamped);
        assertEquals(0, report.untouched);
        assertEquals(big.length - after.getFileData().length, report.savedBytes);
        assertEquals(1, report.items.size());
        assertEquals(7, report.items.get(0).id);
    }

    @Test
    @DisplayName("合规小图一个字节不动：不重编码、不写库")
    void smallImage_shouldNotBeTouched() throws IOException {
        byte[] small = jpeg(800, 600);
        Image before = row(8, small, "image/jpeg", "small.jpg");

        Object[] out = runClamp(List.of(before));
        ImageService.ExistingClampReport report = (ImageService.ExistingClampReport) out[0];

        assertEquals(null, out[1], "合规图不该被 update");
        assertEquals(1, report.untouched);
        assertEquals(0, report.clamped);
        assertEquals(0, report.savedBytes);
    }

    @Test
    @DisplayName("GIF 等治不了的格式原样留着：治理不能把动图治成静态图")
    void gif_shouldNotBeTouched() {
        byte[] gif = "GIF89a-some-body-bytes-here".getBytes();
        Image before = row(9, gif, "image/gif", "dance.gif");

        Object[] out = runClamp(List.of(before));
        ImageService.ExistingClampReport report = (ImageService.ExistingClampReport) out[0];

        assertEquals(null, out[1]);
        assertEquals(1, report.untouched);
    }

    @Test
    @DisplayName("幂等：治理后的行再跑一遍，一个字节都不再动")
    void secondRun_shouldBeNoOp() throws IOException {
        byte[] big = jpeg(3000, 2000);
        Object[] first = runClamp(List.of(row(10, big, "image/jpeg", "big.jpg")));
        Image clamped = (Image) first[1];
        assertNotNull(clamped, "第一遍应治理");

        // 第二遍：库里已经是治理后的行
        Object[] second = runClamp(List.of(row(10, clamped.getFileData(),
                clamped.getFileType(), clamped.getFilename())));
        ImageService.ExistingClampReport report2 = (ImageService.ExistingClampReport) second[0];

        assertEquals(null, second[1], "第二遍不该再写库");
        assertEquals(1, report2.untouched);
        assertEquals(0, report2.clamped);
    }

    @Test
    @DisplayName("混合库：只治该治的，报告逐项对得上")
    void mixedLibrary_shouldOnlyClampWhatNeedsIt() throws IOException {
        byte[] big = jpeg(2600, 1800);
        byte[] small = jpeg(640, 480);
        byte[] gif = "GIF89a-body".getBytes();

        Object[] out = runClamp(List.of(
                row(1, big, "image/jpeg", "a.jpg"),
                row(2, small, "image/jpeg", "b.jpg"),
                row(3, gif, "image/gif", "c.gif")));
        ImageService.ExistingClampReport report = (ImageService.ExistingClampReport) out[0];
        Image updated = (Image) out[1];

        assertEquals(3, report.scanned);
        assertEquals(1, report.clamped);
        assertEquals(2, report.untouched);
        assertEquals(1, updated.getId(), "只有 id=1 那张超限图该被更新");
        assertTrue(report.savedBytes > 0);
    }

    @Test
    @DisplayName("写库失败只记 skipped：不影响其它图被治理")
    void updateFailure_shouldCountSkippedNotThrow() throws IOException {
        byte[] big = jpeg(3000, 2000);
        ImageMapper mapper = Mockito.mock(ImageMapper.class);
        when(mapper.selectList(any())).thenReturn(List.of(row(11, big, "image/jpeg", "x.jpg")));
        when(mapper.updateById(any())).thenReturn(0);   // 模拟写库失败

        ImageService service = new ImageService();
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
        ImageService.ExistingClampReport report = service.clampExisting();

        assertEquals(1, report.skipped);
        assertEquals(0, report.clamped);
    }

    @Test
    @DisplayName("空行防御：null 行 / 无字节行直接跳过，不炸")
    void nullRow_shouldBeSkipped() {
        Image noBytes = new Image();
        noBytes.setId(12);
        Object[] out = runClamp(List.of(noBytes));
        ImageService.ExistingClampReport report = (ImageService.ExistingClampReport) out[0];
        assertEquals(1, report.scanned);
        assertEquals(0, report.clamped);
        assertEquals(0, report.untouched, "无字节行不计入 untouched（它什么都没扫描到）");
    }
}
