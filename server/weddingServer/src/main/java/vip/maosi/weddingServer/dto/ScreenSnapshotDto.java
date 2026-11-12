package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.ArrayList;
import java.util.List;

/**
 * 大屏展示状态快照（权威），由 {@code ScreenService} 持有并广播。
 *
 * <p><b>它解决什么问题</b>：改造前服务端只做「纯广播 + 不记状态」，展示状态散落在每一块
 * 屏幕的本地（各自的轮播计时器、各自的 {@code <audio>}）。于是「现场大屏」与「控制台预览窗」
 * 天然不同步，且任何一块屏刷新/重连后瞬时指令全丢、只能回到配置默认态。
 * 引入本快照后：<b>屏幕退化为纯渲染器，状态只有这一份</b>，所有屏（含预览窗）逐帧一致。
 *
 * <p><b>边界（刻意不放进快照的字段）</b>：模板 / 动画 / 填充 / 背景样式与颜色 / 照片间隔 /
 * 歌单 / 音量 / 播放模式 / 公告位置 —— 这些是<b>配置</b>，继续走 {@code GET /config/public}
 * 与 code 2 重拉链路。本快照只承载<b>随时间或操作变化的权威动态状态</b>，
 * 这样配置链一行都不用改，两边不会打架。
 *
 * <p><b>时间轴约定（关键）</b>：媒体进度不等于「当前秒数」，而是
 * <b>「定位点 + 定位时刻」</b>：{@code position} 是某一刻的播放头，{@code positionedAt} 是那一刻的
 * epoch 毫秒。客户端据此自行推算当前进度
 * （{@code current = position + (now - positionedAt)/1000}，暂停态不加），
 * 因此服务端不必每秒推送，而进度条在断线期间照样走。客户端上报只用于<b>纠偏</b>。
 *
 * @author Alex（工程师，大屏服务）
 */
@Data
@Accessors(chain = true)
public class ScreenSnapshotDto {

    /** 状态版本号：每次权威状态变更 +1。客户端据此判断「这份快照是否比手上的新」。 */
    private long rev;

    /** 快照生成时刻（epoch 毫秒）。客户端可用它与本地时钟做偏移估算。 */
    private long ts;

    /** 照片墙权威进度 */
    private Photo photo = new Photo();

    /** 背景音乐权威走带 */
    private Music music = new Music();

    /** 推送视频权威状态 */
    private Video video = new Video();

    /** 覆盖层与运行态（弹幕 / 公告 / 中奖 / 环节） */
    private Overlay overlay = new Overlay();

    /** 资源缓存预取进度（由大屏上行回报） */
    private Cache cache = new Cache();

    /** 照片墙：谁在第几张、什么时候进入的（服务端推进，客户端只画） */
    @Data
    @Accessors(chain = true)
    public static class Photo {
        /** 当前张下标（0 起） */
        private int index;
        /**
         * 照片墙是否被「停止」（控制台的 ⏹）：true = 大屏不显示照片（背景/弹幕照常）。
         *
         * <p>与 {@code paused} 的区别：paused 只是停住轮播节拍、画面仍停在某一张；
         * hidden 是整层收起——现场要清屏讲话、或临时只放视频时用。
         */
        private boolean hidden;
        /** 自动轮播是否暂停（手动跳张不受限） */
        private boolean paused;
        /** 暂停发生的时刻（epoch 毫秒）；恢复时把这段时长顺延进 {@code enteredAt}，剩余停留时间不变 */
        private long pausedAt;
        /** 进入当前张的时刻（epoch 毫秒）——客户端据此渲染过渡、服务端据此推进 */
        private long enteredAt;
        /** 自动轮播间隔（秒），取自生效配置 */
        private int intervalSec = 5;
        /** 可轮播照片总数（服务端按「进大屏照片墙」的集合算；客户端不必自己数） */
        private long total;
        /** 每次推进 / 暂停 / 跳转 +1，供客户端强制重放一次入场动画 */
        private long seq;
        /**
         * 照片墙是否循环轮播（环节「选择资源」里关掉循环时为 false）。
         *
         * <p>false 时整墙走完一轮就自动暂停，停在最后一张——「这组照片放一遍」的现场语义。
         */
        private boolean loop = true;
    }

    /** 背景音乐走带：播哪首、播到哪、是否在放 */
    @Data
    @Accessors(chain = true)
    public static class Music {
        /** 当前曲目地址（站内相对路径或外链）；空 = 没有可播内容 */
        private String url = "";
        /** 曲名（大屏角标 / 控制台展示） */
        private String name = "";
        /** 歌单下标（{@code pushed=true} 时无意义） */
        private int playlistIndex;
        /** true = 处于「推送指定音乐」状态（歌单让位）；false = 按歌单走 */
        private boolean pushed;
        /** 当前是否在播 */
        private boolean playing;
        /** 是否已停止（区别于暂停：stop / once 播完）。停止态不自动续播 */
        private boolean stopped;
        /**
         * 是否因「视频让位」而被服务端暂停。
         * 只有它是 true 时，视频结束/收起才会自动把音乐接回来——
         * 避免把操作者主动暂停的音乐在视频播完后擅自续播。
         */
        private boolean yieldedByVideo;
        /** 定位点的播放头（秒） */
        private double position;
        /** 定位时刻（epoch 毫秒） */
        private long positionedAt;
        /**
         * 曲目总时长（秒）。服务端算不出来（不做媒体解析），由大屏上行回报后记在这里，
         * 供控制台画进度条刻度；0 = 未知。
         */
        private double duration;
        /** 每次走带动作 +1，客户端据此判断是否需要重新对齐 audio */
        private long seq;
        /**
         * 下一首的地址（{@code sequence} 模式下有效，其余为空）。
         *
         * <p>给大屏**提前预加载**用：切歌时的空白几乎全花在「新曲目下载 + 缓冲」上，
         * 提前一首的工夫把它拉进缓存，切过去就是即时的。顺序播放之外的模式
         * （random / single / once）下一首不可预测或本就是同一首，留空让客户端别白下。
         */
        private String nextUrl = "";

        /**
         * 环节 / 仪式推送的**曲目组**（「选择资源」多选时）。
         *
         * <p>非空时取代配置歌单成为「下一首放什么」的依据；空 = 跟配置歌单。
         * 客户端不认这个字段——换曲仍由服务端改 {@code url} 下发，客户端只是执行器。
         */
        private List<CueTrack> cuePlaylist = new ArrayList<>();
        /** 曲目组是否循环（{@code cuePlaylist} 非空时有效）；false = 播完最后一首停住 */
        private boolean cueLoop = true;
    }

    /**
     * 环节资源组里的一首曲子 / 一段视频。
     *
     * <p>只在快照里用：资源由管理台按 id / 地址选定，服务端推进到下一项时直接改 {@code url}，
     * 各屏（含预览窗）还是照旧渲染同一份快照。
     */
    @Data
    @Accessors(chain = true)
    public static class CueTrack {
        private String url = "";
        private String name = "";
    }

    /** 推送视频：可见性、播到哪 */
    @Data
    @Accessors(chain = true)
    public static class Video {
        /** 是否正在占屏（false = 视频层收起） */
        private boolean visible;
        /** 视频地址；空 = 无 */
        private String url = "";
        /** 视频名（角标） */
        private String name = "";
        /** {@code full} 整屏 / {@code window} 窗口 */
        private String mode = "full";
        /** 是否循环 */
        private boolean loop;
        /** 是否静音推送 */
        private boolean muted;
        /** 当前是否在播 */
        private boolean playing;
        /** 定位点的播放头（秒） */
        private double position;
        /** 定位时刻（epoch 毫秒） */
        private long positionedAt;
        /** 视频总时长（秒），由大屏上行回报；0 = 未知 */
        private double duration;
        /** 每次视频动作 +1 */
        private long seq;
        /** 环节 / 仪式推送的视频组（同 {@link Music#getCuePlaylist()}）；空 = 单段 */
        private List<CueTrack> cuePlaylist = new ArrayList<>();
        /** 视频组是否循环；false = 播完最后一段收起 */
        private boolean cueLoop;
    }

    /** 覆盖层与运行态：弹幕开关 / 清屏信号 / 公告 / 中奖名单 / 环节 / 环节背景覆盖 */
    @Data
    @Accessors(chain = true)
    public static class Overlay {
        /** 观众弹幕是否开放（同时写运行态，小程序端也读它） */
        private boolean bulletEnabled = true;
        /** 清屏信号：每点一次「清空弹幕」+1，客户端据此清空飘动弹幕 */
        private long clearSeq;
        /** 正在展示的主持人公告；空串 = 关闭 */
        private String announce = "";
        /** 中奖名单 JSON 字符串（[{userName,prizeName,avatarUrl}]）；空串 = 关闭 */
        private String winners = "";
        /** 当前激活环节 id（含 {@code ceremony}）；空串 = 空闲态 */
        private String cueActive = "";
        /** 环节临时背景覆盖（空串 = 不覆盖，回落配置背景），环节结束即清除 */
        private String cueStyle = "";
    }

    /** 资源缓存预取进度（大屏上行回报，控制台展示） */
    @Data
    @Accessors(chain = true)
    public static class Cache {
        /** 已缓存条数 */
        private int cached;
        /** 需缓存总条数 */
        private int total;
        /** 是否正在缓存 */
        private boolean caching;
        /** 进度更新时间（epoch 毫秒）；用于「超过 N 秒无更新则隐藏」判定 */
        private long ts;

        /** 是否没有任何缓存进度（控制台据此隐藏整块进度） */
        public boolean isEmpty() {
            return total <= 0 && !caching;
        }
    }
}
