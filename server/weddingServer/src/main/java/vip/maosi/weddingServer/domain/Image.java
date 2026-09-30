package vip.maosi.weddingServer.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import java.io.Serializable;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@AllArgsConstructor
@NoArgsConstructor
@TableName(value = "image")
public class Image implements Serializable {
    @TableId(value = "id", type = IdType.AUTO)
    @NotNull(message = "不能为null")
    private Integer id;

    @TableField(value = "filename")
    @Size(max = 255,message = "最大长度要小于 255")
    @NotBlank(message = "不能为空")
    private String filename;

    @TableField(value = "file_type")
    @Size(max = 100,message = "最大长度要小于 100")
    @NotBlank(message = "不能为空")
    private String fileType;

    @TableField(value = "file_size")
    @NotNull(message = "不能为null")
    private Long fileSize;

    @TableField(value = "file_data")
    @NotNull(message = "不能为null")
    private byte[] fileData;

    /**
     * 是否进大屏照片墙轮播（与 {@code Media.screenEnabled} 对称，Q3 定案）。
     * 大屏照片墙 = {@code screen_enabled = true} 的图片集合；null 视作 false（历史行）。
     */
    @TableField(value = "screen_enabled")
    private Boolean screenEnabled;

    /**
     * 分组：单选归属（空串 = 未分组）。统一媒体库（docs/11 §1.4）新增，
     * 与 {@link Media#getGroupName()} 同名同义，为将来合表留平滑路径。
     */
    @TableField(value = "group_name")
    @Size(max = 255, message = "最大长度要小于 255")
    private String groupName;

    /**
     * 标签：逗号分隔的多个词。统一媒体库（docs/11 §1.4）新增，
     * 与 {@link Media#getTags()} 同名同义。
     */
    @TableField(value = "tags")
    @Size(max = 500, message = "最大长度要小于 500")
    private String tags;

    private static final long serialVersionUID = 1L;

    public static final String COL_ID = "id";

    public static final String COL_FILENAME = "filename";

    public static final String COL_FILE_TYPE = "file_type";

    public static final String COL_FILE_SIZE = "file_size";

    public static final String COL_FILE_DATA = "file_data";

    public static final String COL_SCREEN_ENABLED = "screen_enabled";

    public static final String COL_GROUP_NAME = "group_name";

    public static final String COL_TAGS = "tags";
}