package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 曲库条目元信息（不含音频二进制；形状照主仓库）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class MediaMetaDto {
    private Integer id;
    /** 展示名，管理台里认的名字 */
    private String name;
    private String filename;
    private String fileType;
    private Long fileSize;
    private String mediaKind;
    /** 可直接用于 {@code <audio src>} 的相对地址 */
    private String url;

    /** 分组（单选归属），空串 = 未分组 */
    private String groupName;
    /** 标签（逗号分隔的原始串，前端自行 split） */
    private String tags;
    /** 是否已加入「大屏专用库」 */
    private Boolean screenEnabled;
    /** 媒体时长（毫秒），null = 尚未探测到（由前端上传时计算传入） */
    private Long durationMs;
}
