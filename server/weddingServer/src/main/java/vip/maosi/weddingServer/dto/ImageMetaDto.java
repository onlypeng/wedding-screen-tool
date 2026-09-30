package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 图片元信息（不含二进制内容；形状照主仓库）。
 *
 * <p>{@code image.file_data} 是整张图的二进制，列表里绝不能带出来；
 * 真正的图片走 {@code GET /image/raw/{id}}，还能让浏览器正常缓存。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class ImageMetaDto {
    private Integer id;
    private String filename;
    private String fileType;
    private Long fileSize;
    /** 可直接用于 {@code <img src>} 的相对地址 */
    private String url;
    /**
     * 是否进大屏照片墙轮播（Q3 定案：image 表 {@code screen_enabled} 标记）。
     * 管理台「图片控制台」据此回显勾选态，null 视作 false。
     */
    private Boolean screenEnabled;

    /** 分组（单选归属），空串 = 未分组（统一媒体库 docs/11 §1.3，与 MediaMetaDto 对齐） */
    private String groupName;
    /** 标签（逗号分隔的原始串，前端自行 split）（统一媒体库 docs/11 §1.3） */
    private String tags;
}
