package vip.maosi.weddingServer.service;

import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.mapper.ImageMapper;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.dto.ImageMetaDto;

import java.io.IOException;
import java.util.List;

/**
 * 图片库：全站相册都存这里（{@code file_data} 为整图 longblob）。
 *
 * <p>统一媒体库（docs/11）为图片补齐与 {@code media} 同构的分组/标签元信息，
 * 并新增单条元信息维护方法；所有写操作**只 set 点名的列**，
 * 绝不整实体回写 {@code file_data}（否则等于把整张图读进堆再写回，内存灾难）。
 *
 * @author Alex（工程师，移植）
 */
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

    public List<Image> getImages() {
        return list();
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
}
