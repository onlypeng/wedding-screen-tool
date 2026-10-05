package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.ArrayList;
import java.util.List;

/**
 * 大屏需要同步的「展示状态」，由 {@code GET /config/screen-state} 下发。
 *
 * <p>大屏在每次连上通道后（首次打开、断线重连后、页面刷新）都拉一次本接口，
 * 用服务端状态覆盖本地状态——广播只覆盖当时在线的连接，投屏重连/换机器/刷新
 * 全靠这里拉齐。公开接口：只有展示类信息，不含任何敏感项。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class ScreenStateDto {
    /** 观众弹幕是否开放（运行时开关） */
    private boolean bulletEnabled;
    /** 正在展示的主持人公告；空串表示没有 */
    private String announce;
    /**
     * 正在展示的中奖名单，JSON 字符串（[{userName, prizeName, avatarUrl}]）；
     * 空串表示不展示（与主仓库一致：字符串形态，大屏端 parse 后使用）。
     */
    private String winners;
    /** 大屏是否正在展示中奖名单 */
    private boolean winnersShowing;
    /** 当前活动 code，便于大屏核对是否指向同一场 */
    private String activityCode;
    /** 大屏是否已设置访问密码（服务端派生布尔，密码本身绝不下发） */
    private boolean screenPasswordSet;
    /** 布局模板（来自生效配置） */
    private String template;
    /** 切换动画（来自生效配置） */
    private String effect;
    /** 照片填充方式（来自生效配置） */
    private String fit;
    /** 背景音乐地址（来自生效配置） */
    private String musicUrl;
    /** 背景音乐音量 0–100（来自生效配置） */
    private int musicVolume;
    /** 公告位置（来自生效配置） */
    private String announcePosition;
    /**
     * 大屏背景样式：none/stars/hearts/petals/bokeh/snow（来自生效配置，docs/08 §2.5）。
     * 大屏重连后据此对齐背景，无需再依赖一次 code 2 广播。
     */
    private String background;
    /** 纯色底 / {@code background=none} 时的底色（来自生效配置） */
    private String backgroundColor;
    /** 背景音乐播放模式 single/sequence/random/once（**已归一**，loop/order 读取时归一为 sequence） */
    private String musicMode;
    /** 大屏声音总开关（来自生效配置；全场静音 —— 音乐/视频/任何音源，只改 muted，不重载媒体） */
    private boolean masterMute;
    /** 背景歌单（来自生效配置；大屏重连后据此续播，空则按单曲 musicUrl 兜底） */
    private List<PublicConfigDto.Screen.Track> musicPlaylist = new ArrayList<>();
    /** 切换动画时长（毫秒，来自生效配置；大屏端夹取 0–2000，0 = 直接切换） */
    private int transitionMs;
    /**
     * <b>权威大屏状态快照</b>（JSON 字符串，与 WS code 21 的 data 完全同形状）。
     *
     * <p>上面那些是「配置/运行态」的散字段，本字段才是「大屏服务」持有的
     * <b>权威动态状态</b>（当前第几张照片、音乐播到哪、视频在不在播、环节与覆盖层）。
     * 大屏进页 / 断线重连 / 被手动刷新后拉一次它，即可把画面完全对齐到现场应有的样子——
     * 这正是「瞬时指令不再丢失」的保证。
     */
    private String snapshot;
}
