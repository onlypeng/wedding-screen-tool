package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 推送到大屏播放的视频（瞬时指令的载荷，data 形状照 docs/08 §2.1 #8）。
 *
 * <p>一段「瞬时指令」：管理台点一次，所有在线大屏立刻起播 / 收屏。<b>不进运行态</b>——
 * 视频是有头有尾的观看行为，大屏刷新后继续放一段推到一半的片子，比不播更尴尬。
 * 要接着看，再点一次即可。
 *
 * <p>一期只定义形状（{@code /screen/video} 端点属二期 SC2-BE-1），先行建类便于
 * 定义 code 7 的 data 契约时对齐字段。
 *
 * @author Alex（工程师，SC1-BE-2）
 */
@Data
@Accessors(chain = true)
public class VideoPushDto {

    /** 视频地址（/media/raw/{id} 或外链 mp4/webm）。留空 = 停止播放 */
    private String url;

    /**
     * 播放模式：{@code full} 整屏铺满 / {@code window} 居中窗口（四周仍露照片墙）。
     */
    private String mode = "full";

    /** 视频名，仅用于大屏角标与管理台回显，可为空 */
    private String name;

    /** 是否循环播放（窗口花絮常用；不传时按模式取默认：窗口=循环、整屏=不循环） */
    private boolean loop;

    /** 是否静音推送 */
    private boolean muted;

    /** 是否自动暂停背景音乐（默认开） */
    private boolean pauseMusic = true;
}
