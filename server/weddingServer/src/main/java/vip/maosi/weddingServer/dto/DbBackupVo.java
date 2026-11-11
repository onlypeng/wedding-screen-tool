package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 数据库备份条目（{@code POST /admin/api/db/backup} 的返回与
 * {@code GET /admin/api/db/backups} 的列表项共用）。
 */
@Data
@Accessors(chain = true)
public class DbBackupVo {

    /** 备份文件名（不含目录）。 */
    private String filename;

    /** 字节数。 */
    private Long size;

    /** 备份完成时间（ISO 文本，如 2026-10-23T07:41:12）。 */
    private String createdAt;

    /**
     * 备份方式：{@code sqlite-vacuum}（在线一致性备份）/
     * {@code unsupported}（当前数据源不是 sqlite，未生成文件）。
     */
    private String kind;
}
