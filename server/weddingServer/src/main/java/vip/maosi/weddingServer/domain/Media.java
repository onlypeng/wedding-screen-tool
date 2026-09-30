package vip.maosi.weddingServer.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serializable;
import java.util.Date;

/**
 * 曲库里的一个媒体文件（移植自主仓库，本worktree按 Q11 调整：音频一律落盘，
 * {@code file_data} 保留同构字段但存空值，绕开 {@code max_allowed_packet} 与内存压力）。
 *
 * <p>刻意与 {@link Image} 表分开：照片墙的每张图都会进大屏轮播，
 * 音频混进 image 表就得到处加「这是歌不是照片」的判断。
 *
 * @author Alex（工程师，移植）
 */
@Data
@AllArgsConstructor
@NoArgsConstructor
@TableName(value = "media")
public class Media implements Serializable {

    @TableId(value = "id", type = IdType.AUTO)
    private Integer id;

    /**
     * 展示名（管理台里显示的曲目名）。
     * 与 {@link #filename} 分开：上传文件名往往带前后缀，现场按名字挑歌不好认。
     */
    @TableField(value = "name")
    private String name;

    /** 原始文件名（取扩展名用） */
    @TableField(value = "filename")
    private String filename;

    /** MIME 类型 */
    @TableField(value = "file_type")
    private String fileType;

    /** 字节数 */
    @TableField(value = "file_size")
    private Long fileSize;

    /** 媒体类型：audio / video（本轮只消费 audio） */
    @TableField(value = "media_kind")
    private String mediaKind;

    /**
     * 保留字段（与 image 表同构）。音频一律落盘，本列存空值（Q11）。
     * 标注 {@code select = false}：查询默认不捞大列。
     */
    @TableField(value = "file_data", select = false)
    private byte[] fileData;

    /** 分组：单选归属（空串 = 未分组） */
    @TableField(value = "group_name")
    private String groupName;

    /** 标签：逗号分隔的多个词 */
    @TableField(value = "tags")
    private String tags;

    /** 是否加入「大屏专用库」；只有 true 的音视频会被大屏调用 */
    @TableField(value = "screen_enabled")
    private Boolean screenEnabled;

    /** 媒体时长（毫秒），null = 未探测到；由前端上传时经 Audio 元数据计算传入 */
    @TableField(value = "duration_ms")
    private Long durationMs;

    /** 上传时间 */
    @TableField(value = "create_date")
    private Date createDate;

    private static final long serialVersionUID = 1L;

    public static final String KIND_AUDIO = "audio";
    public static final String KIND_VIDEO = "video";
}
