package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 推送到大屏播放的一首歌（瞬时指令的载荷，data 形状照 docs/08 §2.1 #4）。
 *
 * <p>管理台曲库里点一下「推到大屏」，所有在线大屏立刻切到这首歌（背景歌单让位，
 * 停在原处）；{@code url} 为空表示停止推送，大屏把歌单从让位处接回来。
 * <b>不进运行态</b>——大屏刷新后接着放半截歌比不播更尴尬，要再放一次就再点一下。
 *
 * @author Alex（工程师，SC1-BE-2）
 */
@Data
@Accessors(chain = true)
public class MusicPushDto {

    /** 音乐地址（/media/raw/{id} 或外链 mp3/m4a）。留空 = 停止推送并恢复歌单 */
    private String url;

    /** 歌名，仅用于大屏角标与管理台回显，可为空 */
    private String name;
}
