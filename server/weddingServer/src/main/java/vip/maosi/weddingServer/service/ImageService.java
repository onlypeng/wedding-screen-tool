package vip.maosi.weddingServer.service;

import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.mapper.ImageMapper;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.dto.ImageMetaDto;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 图片库：全站相册都存这里（{@code file_data} 为整图 longblob）。
 *
 * <p>统一媒体库（docs/11）为图片补齐与 {@code media} 同构的分组/标签元信息，
 * 并新增单条元信息维护方法；所有写操作**只 set 点名的列**，
 * 绝不整实体回写 {@code file_data}（否则等于把整张图读进堆再写回，内存灾难）。
 *
 * @author Alex（工程师，移植）
 */
@Slf4j
@Service
public class ImageService extends ServiceImpl<ImageMapper, Image> {

    public boolean saveImage(MultipartFile file) throws IOException {
        Image image = new Image();
        image.setFilename(file.getOriginalFilename());
        image.setFileType(file.getContentType());
        image.setFileSize(file.getSize());
        image.setFileData(file.getBytes());
        // 新上传一律不进大屏照片墙：库是全站相册，大屏只轮播显式勾选的那批（Q3）
        image.setScreenEnabled(false);
        // 统一媒体库（docs/11）：新图默认未分组、无标签
        image.setGroupName("");
        image.setTags("");
        return save(image);
    }

    public Image getImage(Integer id) {
        val image = getById(id);
        return image;
    }

    /**
     * 全量图片（含 {@code file_data} 整图 BLOB）。
     *
     * <p><b>排序必须与 {@link #screenListMeta()} / {@code /admin/api/image/list} 一致（id 倒序）</b>：
     * 大屏按下标取第几张，控制台缩略走带显示的也是下标，两侧顺序不同就会出现
     * 「控制台高亮的当前张」与「大屏实际在放的那张」不是同一张。
     */
    public List<Image> getImages() {
        return list(Wrappers.<Image>lambdaQuery().orderByDesc(Image::getId));
    }

    /**
     * 照片墙元信息列表：**只 select 点名的列，绝不带出 {@code file_data} 整图 BLOB**。
     *
     * <p>为什么要有它：{@link #getImages()}（{@code /image/list}）会把每张图的二进制一起
     * 序列化成 Base64 回给大屏——现场 25 张照片实测 <b>62 MB</b> 一个响应。新开一块屏要先把
     * 这 62 MB 下载完、再 JSON 解析完才出得来第一张图，表现就是「大屏同步很慢」；而且图片
     * 后面还要按 {@code /image/raw/{id}} 再取一遍，同一批字节传了两趟。
     *
     * <p>元信息列表只有几 KB，图片统一走可缓存的直链，新屏秒级对齐当前张。
     *
     * @return 全部图片的元信息（前端按 {@code screenEnabled} 自行筛「进照片墙」的那批）
     */
    public List<ImageMetaDto> screenListMeta() {
        val images = list(Wrappers.<Image>lambdaQuery()
                .select(Image::getId, Image::getFilename, Image::getFileType, Image::getFileSize,
                        Image::getScreenEnabled, Image::getGroupName, Image::getTags)
                // id 倒序：与 /admin/api/image/list（控制台）同一顺序，否则「第 N 张」两侧对不上
                .orderByDesc(Image::getId));
        val out = new ArrayList<ImageMetaDto>(images.size());
        for (val image : images) {
            out.add(toMeta(image));
        }
        return out;
    }

    /**
     * 控制台用的「大屏照片墙」清单：**与 {@link #screenListMeta()} 同库、同序（id 倒序），
     * 并在这里就把「没标记就退回全部」的兜底规则做掉**。
     *
     * <p>为什么另开一个方法而不是让控制台自己 filter：兜底规则一旦在两处各写一遍就会漂移——
     * 大屏是「一张都没标记 → 退回全部」，控制台若只 filter 就会得到空列表，
     * 于是「控制台显示第 0 张、大屏在放另一张」。同一份规则由服务端给出，控制台与大屏
     * 拿到的<b>就是同一个列表</b>，下标天然对齐。
     *
     * @return 照片墙清单（已按「标记优先、无标记则全部」收敛），只含元信息
     */
    public List<ImageMetaDto> screenWallMeta() {
        val all = screenListMeta();
        val marked = new ArrayList<ImageMetaDto>(all.size());
        for (val meta : all) {
            if (Boolean.TRUE.equals(meta.getScreenEnabled())) marked.add(meta);
        }
        return marked.isEmpty() ? all : marked;
    }

    public List<Image> getImagesByIds(List<Integer> imgIds) {
        return listByIds(imgIds);
    }

    /**
     * 图片元信息转换：不含二进制，{@code url} 指向公开直链 {@code /image/raw/{id}}。
     *
     * <p>{@code groupName}/{@code tags} 统一把 null 归一为空串，与
     * {@code MediaService.toMeta} 保持一致（前端分池、筛选不受 null 干扰）。
     */
    public ImageMetaDto toMeta(Image image) {
        return new ImageMetaDto()
                .setId(image.getId())
                .setFilename(image.getFilename())
                .setFileType(image.getFileType())
                .setFileSize(image.getFileSize())
                .setUrl("/image/raw/" + image.getId())
                .setScreenEnabled(Boolean.TRUE.equals(image.getScreenEnabled()))
                .setGroupName(image.getGroupName() == null ? "" : image.getGroupName())
                .setTags(image.getTags() == null ? "" : image.getTags());
    }

    /**
     * 只取元信息（{@code select} 点名，绝不带出 {@code file_data} 整图 BLOB）。
     *
     * @return 元信息；图片不存在返回 {@code null}
     */
    public ImageMetaDto metaOf(Integer id) {
        if (id == null) return null;
        val image = getOne(Wrappers.<Image>lambdaQuery()
                .select(Image::getId, Image::getFilename, Image::getFileType, Image::getFileSize,
                        Image::getScreenEnabled, Image::getGroupName, Image::getTags)
                .eq(Image::getId, id));
        return image == null ? null : toMeta(image);
    }

    /**
     * 改文件名（统一媒体库 C-2，图片只有 {@code filename} 一个名，Q2 定案不改 {@code name}）。
     *
     * <p>只改**展示文件名**，{@code /image/raw/{id}} 地址不变，引用它的照片槽位不受影响。
     *
     * @return 是否更新成功（文件名空 或 图片不存在 → false）
     */
    public boolean rename(Integer id, String filename) {
        if (id == null || StringUtils.isBlank(filename)) return false;
        if (count(Wrappers.<Image>lambdaQuery().eq(Image::getId, id)) == 0) return false;
        return update(Wrappers.<Image>lambdaUpdate()
                .eq(Image::getId, id)
                .set(Image::getFilename, filename.trim()));
    }

    /**
     * 改分组 / 标签 / 「大屏照片墙轮播」标记（统一媒体库 C-1）。
     *
     * <p>语义铁律「**省略=不动，空串=清空**」：{@code groupName}/{@code tags} 传 null 表示
     * 这次不动这一项，传空串表示清空；{@code screenEnabled} 传 null 表示不触碰。
     * 只 set 点名列，绝不整实体回写（{@code file_data} 是整图 BLOB）。
     *
     * @return 是否更新成功（图片不存在 → false；三字段全 null → 视为空操作成功）
     */
    public boolean updateMeta(Integer id, String groupName, String tags, Boolean screenEnabled) {
        if (id == null) return false;
        if (count(Wrappers.<Image>lambdaQuery().eq(Image::getId, id)) == 0) return false;
        // 三个字段都没点名 = 无需改动，直接视作成功（也避免生成无 SET 的非法 UPDATE）
        if (groupName == null && tags == null && screenEnabled == null) return true;
        val update = Wrappers.<Image>lambdaUpdate().eq(Image::getId, id);
        if (groupName != null) update.set(Image::getGroupName, groupName);
        if (tags != null) update.set(Image::getTags, tags);
        if (screenEnabled != null) update.set(Image::getScreenEnabled, screenEnabled);
        return update(update);
    }

    /**
     * 批量把图片设 / 取消「进大屏照片墙轮播」，返回受影响条数。
     *
     * <p>与 {@code MediaService.setScreenEnabled} 对称（Q3）——只更新点名的列，
     * 绝不回写整实体（否则会把 {@code file_data} 整张图带出来重存一遍）。
     */
    public int setScreenEnabled(List<Integer> ids, boolean enabled) {
        if (ids == null || ids.isEmpty()) return 0;
        val update = Wrappers.<Image>lambdaUpdate()
                .in(Image::getId, ids)
                .set(Image::getScreenEnabled, enabled);
        return update(update) ? ids.size() : 0;
    }

    /**
     * **整墙替换**大屏照片墙：先把所有图片的「进大屏」标记清掉，再把给定的这批标上。
     *
     * <p>语义是「这一组图就是现在的照片墙」——环节 / 仪式的图片通道用它一次性换掉整面墙
     * （用户明确要「整墙替换」，而不是增量加入）。返回最终在墙上的张数。
     *
     * <p>两次都是**只 set 点名的列**，绝不整实体回写 {@code file_data}。
     */
    public int replaceScreenWall(List<Integer> ids) {
        val clear = Wrappers.<Image>lambdaUpdate().set(Image::getScreenEnabled, false);
        update(clear);
        if (ids == null || ids.isEmpty()) return 0;
        return setScreenEnabled(ids, true);
    }

    /**
     * 当前「进大屏」的图片 id（id 升序，与照片墙的展示顺序一致）。
     *
     * <p>环节开始前先取一份，结束时才能把照片墙**还原成原样**（环节快照的一部分）。
     */
    public List<Integer> screenWallIds() {
        return list(Wrappers.<Image>lambdaQuery()
                .eq(Image::getScreenEnabled, true)
                .orderByAsc(Image::getId))
                .stream().map(Image::getId).toList();
    }

    // ==================================================================
    //  缩略图（列表页专用）
    // ==================================================================

    /** 缩略图允许的边长区间（前端传什么都会夹到这里，防止被拿来当全尺寸转码器） */
    private static final int THUMB_MIN_EDGE = 64;
    private static final int THUMB_MAX_EDGE = 1280;

    /** 缩略图缓存条数上限（LRU）：一张约 20–60 KB，200 条约几 MB，够整个控制台与媒体库用 */
    private static final int THUMB_CACHE_MAX = 200;

    /** id+尺寸 → JPEG 字节。LRU：按最近使用淘汰，避免现场大图把堆吃满 */
    private final Map<String, byte[]> thumbCache = Collections.synchronizedMap(
            new LinkedHashMap<>(32, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, byte[]> eldest) {
                    return size() > THUMB_CACHE_MAX;
                }
            });

    /**
     * 生成缩略图（等比缩到最长边 {@code maxEdge} 的 JPEG）。
     *
     * <p><b>为什么必须有它</b>：控制台的三联缩略、照片列表，以及媒体库的图片格子，都在
     * 用小尺寸图位直连<b>原图</b>。现场 25 张照片里有 21 MB 的 PNG，一张列表就要下几十 MB：
     * 表现是「图片列表半天出不来 / 有的格子一直空着」，而大屏那边本来也要再取一遍原图，
     * 同一批字节传了两趟。列表要的是「认得出是哪张」，几百像素足够。
     *
     * <p>原图直链 {@code /image/raw/{id}} 保持不动：大屏全屏轮播与「本机预览」都该看原图。
     *
     * @param maxEdge 期望的最长边像素（会夹到 {@value #THUMB_MIN_EDGE}–{@value #THUMB_MAX_EDGE}）
     * @return JPEG 字节；图片不存在、或该图浏览器解不了（如 HEIC）时返回 {@code null}，
     *         由调用方退回原图，绝不因为「缩不了」就给出裂图
     */
    public byte[] thumbBytes(Integer id, int maxEdge) {
        if (id == null) return null;
        val edge = Math.min(Math.max(maxEdge, THUMB_MIN_EDGE), THUMB_MAX_EDGE);
        val key = id + "@" + edge;
        val cached = thumbCache.get(key);
        if (cached != null) return cached;

        val image = getImage(id);
        if (image == null || image.getFileData() == null) return null;

        try {
            val source = ImageIO.read(new ByteArrayInputStream(image.getFileData()));
            if (source == null) return null;
            val w = source.getWidth();
            val h = source.getHeight();
            if (w <= 0 || h <= 0) return null;
            val scale = Math.min(1.0, (double) edge / Math.max(w, h));
            val tw = Math.max(1, (int) Math.round(w * scale));
            val th = Math.max(1, (int) Math.round(h * scale));

            // TYPE_INT_RGB 没有 alpha：透明区必须先铺白，否则透明 PNG 会变黑块
            val out = new BufferedImage(tw, th, BufferedImage.TYPE_INT_RGB);
            val g = out.createGraphics();
            try {
                g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,
                        RenderingHints.VALUE_INTERPOLATION_BILINEAR);
                g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
                g.setColor(Color.WHITE);
                g.fillRect(0, 0, tw, th);
                g.drawImage(source, 0, 0, tw, th, null);
            } finally {
                g.dispose();
            }
            val bytes = new ByteArrayOutputStream();
            ImageIO.write(out, "jpg", bytes);
            val result = bytes.toByteArray();
            thumbCache.put(key, result);
            return result;
        } catch (Exception e) {
            // 解不了就交给调用方退回原图（现场可能传来 HEIC / 异常编码的图）
            log.warn("[图片] 生成缩略图失败（id={}）：{}", id, e.getMessage());
            return null;
        }
    }
}
