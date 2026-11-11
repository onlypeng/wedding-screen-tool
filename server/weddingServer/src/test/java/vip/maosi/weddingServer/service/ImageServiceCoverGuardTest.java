package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.mapper.ImageMapper;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 分享封面链路的两个「边界守卫」契约：入参夹紧（{@link ImageService#clampCoverEdge} /
 * {@link ImageService#clampCoverMaxBytes}）与轻量存在性查询（{@link ImageService#existsByIdLite}）。
 *
 * <p><b>为什么值得单测</b>：夹紧值同时决定「画出来的图」与「回报给管理台的数字」——
 * 两处漂移的后果不是报错，而是 VO 汇报一个没被使用的边长（界面数字说谎）。
 * 存在性查询则是「配置指的图还在不在」这条自愈判断的地基，它必须只查 id 列：
 * 按实体全列查会把整图 BLOB 读进堆，现场照片 2MB 一张。
 *
 * <p>standalone：{@code baseMapper} 用 Mockito 替掉，不碰数据库。
 *
 * @author Alex（工程师）
 */
class ImageServiceCoverGuardTest {

    @Test
    @DisplayName("封面边长入参夹到 64–1280，null 回落默认 300")
    void clampCoverEdge_shouldClampIntoRange() {
        assertEquals(300, ImageService.clampCoverEdge(null));
        assertEquals(64, ImageService.clampCoverEdge(1));
        assertEquals(64, ImageService.clampCoverEdge(-500));
        assertEquals(1280, ImageService.clampCoverEdge(99999));
        assertEquals(600, ImageService.clampCoverEdge(600));
    }

    @Test
    @DisplayName("封面字节上限入参下限 4KB，null 回落默认 28KB")
    void clampCoverMaxBytes_shouldClampIntoRange() {
        assertEquals(28 * 1024, ImageService.clampCoverMaxBytes(null));
        assertEquals(4 * 1024, ImageService.clampCoverMaxBytes(1));
        assertEquals(4 * 1024, ImageService.clampCoverMaxBytes(0));
        assertEquals(64 * 1024, ImageService.clampCoverMaxBytes(64 * 1024));
    }

    @Test
    @DisplayName("existsByIdLite：查不到 = false，null 一律 false，且只发一次 selectList")
    void existsByIdLite_shouldBeSelectOnlyAndNullSafe() {
        ImageMapper mapper = Mockito.mock(ImageMapper.class);
        when(mapper.selectList(any())).thenReturn(List.of());

        ImageService service = new ImageService();
        ReflectionTestUtils.setField(service, "baseMapper", mapper);

        assertFalse(service.existsByIdLite(1));
        assertFalse(service.existsByIdLite(null));
        verify(mapper, Mockito.times(1)).selectList(any());
    }

    /**
     * dropPreviousCovers：除了带分组保留字的现役封面产物，**没分组的老封面
     * （文件名 share-cover 开头）也要删掉**。
     *
     * <p>背景：分组保留字是后来才有的，在它之前裁出来的封面 group_name 是空的 ——
     * 只按分组删，这些老产物会永远混在相册里（实测 id=62/77/78 三张 15KB 小图）。
     *
     * <p><b>为什么用 spy  stub 掉 list/removeById 而不是 mock mapper</b>：MP 3.5.3.1 的
     * {@code removeById} 内部要读 {@code TableInfo.isWithLogicDelete()}，standalone 下
     * tableInfo 为 null 直接 NPE（写操作在这套单测里跑不了真身）。这里要钉的是
     * **「选哪些行删」的逻辑**（keepId 双保险、老封面补扫、普通照片不碰），
     * MP 的删除机制本身由端到端脚本打真库验证。
     */
    @Test
    @DisplayName("dropPreviousCovers：keepId 不碰；没分组但文件名是封面的老产物也删；普通照片不删")
    void dropPreviousCovers_shouldSweepLegacyUngroupedCoversToo() {
        Image keep = new Image();
        keep.setId(88);
        keep.setFilename("share-cover-1792631408.jpg");
        keep.setGroupName(ImageService.GROUP_SHARE_COVER);
        Image legacy = new Image();
        legacy.setId(62);
        legacy.setFilename("share-cover.jpg");
        legacy.setGroupName("");
        Image photo = new Image();
        photo.setId(30);
        photo.setFilename("0bb95f578a6bcc3bdd5262.jpg");
        photo.setGroupName("");

        ImageService service = Mockito.spy(new ImageService());
        // mock 不过滤：SQL 里的 ne(id, keepId) 不会生效，三行都会回来 ——
        // 正好用来验证循环里那道双保险（keepId 无论如何不能碰）
        doReturn(List.of(keep, legacy, photo)).when(service).list(any());
        doReturn(true).when(service).removeById(any());

        service.dropPreviousCovers(88);

        verify(service, times(1)).removeById(62);   // 没分组的老封面：删
        verify(service, never()).removeById(88);    // keepId：双保险拦住
        verify(service, never()).removeById(30);    // 普通照片：不碰
    }
}
