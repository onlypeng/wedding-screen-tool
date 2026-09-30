package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 下发给浏览器端的公开配置（字段按 docs/06 §4.3 的 worktree 契约，
 * 管理台覆盖值会深合并到本 DTO 的 yaml 默认值之上）。
 *
 * <p>刻意与 {@link vip.maosi.weddingServer.meta.SiteConfigProp} 分开建类：
 * 这里只挑「可以公开」的字段，避免将来往配置类里加了密钥后被顺手带出去。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class PublicConfigDto {

    private String activityCode;

    private Brand brand = new Brand();
    private MapConfig map = new MapConfig();
    private Share share = new Share();
    private Features features = new Features();

    /** 邀请函：照片、音乐、模板、文案 */
    private Invite invite = new Invite();

    /** 现场大屏：布局模板与图片切换动画（密码字段绝不出现在这里） */
    private Screen screen = new Screen();

    /** 环节台：婚庆流程环节与其绑定（音乐 / 媒体 / 公告 / 弹幕策略，二期消费，一期先定形状） */
    private Cue cue = new Cue();

    /** 小程序互动页（抽奖页 / 弹幕页）的设计配置 */
    private Mini mini = new Mini();

    /** 微信相关能力是否已配置（未配置时前端不调用微信接口，避免报错） */
    private boolean wechatEnabled;

    @Data
    @Accessors(chain = true)
    public static class Brand {
        private String groom;
        private String bride;
        /** 阳历婚期（YYYY-MM-DD），页面据此自动换算农历 */
        private String weddingDate;
        /** 短日期，如「10月3日」 */
        private String dateShort;
        /** 地点简称 */
        private String place;
        /** 地点详址 */
        private String address;
        private String contact;
        private String title;
    }

    @Data
    @Accessors(chain = true)
    public static class MapConfig {
        /** 百度地图浏览器端 AK */
        private String ak;
        private double longitude;
        private double latitude;
        private int zoom;
        private String placeName;
    }

    @Data
    @Accessors(chain = true)
    public static class Share {
        private String link;
        private String title;
        private String desc;
        private String imageUrl;
    }

    @Data
    @Accessors(chain = true)
    public static class Features {
        private boolean sendBullet;
    }

    /** 邀请函可配置项 */
    @Data
    @Accessors(chain = true)
    public static class Invite {
        /** 布局模板 id：classic（默认，由 Next 实现承接）/ 其余为静态模板目录名 */
        private String layout = "classic";

        /** 邀请函上展示的照片，顺序即页面上的顺序 */
        private List<Photo> photos = new ArrayList<>();

        /** 背景音乐地址，通常是 /media/raw/{id}，也支持外链 */
        private String musicUrl;
        /** 音乐名称，仅用于管理台显示 */
        private String musicName;
        /** 是否显示页面上的音乐开关 */
        private boolean musicEnabled = true;

        /** 「视频邀约」板块视频地址；留空表示不展示该板块（本轮非目标，仅留配置位） */
        private String videoUrl;

        /** 模板文案覆盖表 {文案键: 文本} */
        private Map<String, String> copy = new HashMap<>();

        /** 宾客回执（RSVP）开关 */
        private boolean rsvpEnabled = true;

        /** 祝福留言开关 */
        private boolean commentsEnabled = true;

        /** 照片槽位焦点表 {槽位号: {x, y, s}} */
        private Map<String, Focal> photoFocal = new HashMap<>();
    }

    /** 一张照片。id 指向 image 表，url 可直接引用 */
    @Data
    @Accessors(chain = true)
    public static class Photo {
        private Integer id;
        private String url;
    }

    /** 照片槽位的显示焦点与缩放 */
    @Data
    @Accessors(chain = true)
    public static class Focal {
        /** 焦点横坐标（0–100，object-position 的百分比） */
        private double x = 50;
        /** 焦点纵坐标（0–100） */
        private double y = 50;
        /** 缩放倍数（1 = 原始 cover 尺寸，最大 3） */
        private double s = 1;
    }

    /** 大屏图片墙的展示配置 */
    @Data
    @Accessors(chain = true)
    public static class Screen {
        /** 布局模板：full / frame / polaroid / kenburns */
        private String template = "full";
        /** 切换动画：fade / slide / cube / flip / coverflow / random */
        private String effect = "fade";
        /** 每张图停留秒数 */
        private int intervalSeconds = 5;
        /** 两张图之间「切换动画」的时长（毫秒）；大屏端会夹取 200–5000 */
        private int transitionMs = 1000;
        /** 照片填充方式：auto / cover / contain / blur */
        private String fit = "auto";
        /** 背景样式：none / stars / hearts / petals / bokeh / snow（未知值大屏回落 stars） */
        private String background = "stars";
        /** 纯色底 / background=none 时的底色，如 #000000 */
        private String backgroundColor = "#000000";
        /** 背景音乐地址（通常是 /media/raw/{id}，也支持外链）；歌单为空时回落它 */
        private String musicUrl;
        /** 曲目名 */
        private String musicName;
        /** 大屏是否播放背景音乐 */
        private boolean musicEnabled;
        /** 音量 0–100 */
        private int musicVolume = 60;
        /** 播放模式：single / sequence / random / once（旧值 loop / order 由服务端归一为 sequence） */
        private String musicMode = "sequence";
        /** 大屏音乐 / 视频总开关（true = 全场静默，只改 muted，不打断播放） */
        private boolean masterMute;
        /** 背景音乐播放列表；为空时回落到单曲 musicUrl */
        private List<Track> musicPlaylist = new ArrayList<>();
        /** 推送视频的音量 0–100 */
        private int videoVolume = 80;
        /** 视频默认播放方式：full 整屏 / window 窗口 */
        private String videoMode = "full";
        /** 视频循环档：one / loop / order / random / once */
        private String videoLoopMode = "one";
        /** 视频起播时是否让背景音乐自动暂停让位（结束 / 收起恢复） */
        private boolean videoAutoPause = true;
        /** 视频占屏期间是否让照片墙轮播让位 */
        private boolean videoPhotoYield = true;
        /** 视频暂停定格时是否让背景音乐填回 */
        private boolean videoPauseRestore = true;
        /** 视频暂停定格时是否让照片墙轮播填回 */
        private boolean videoPhotoPauseRestore = true;
        /** 全屏视频期间是否暂停背景粒子（省 GPU；窗口模式不暂停） */
        private boolean videoPauseEffect = true;
        /**
         * 大屏是否启用了专属密码（服务端派生：site.screen.password 非空即为 true）。
         * 只下发「要不要验证」，密码本身绝不出后端；校验走 POST /config/screen-verify。
         */
        private boolean passwordRequired;
        /** 公告位置：top / bottom / center */
        private String announcePosition = "bottom";

        /** 播放列表里的一首曲目。id 指向 media 表，url 可直接给 &lt;audio&gt; 用 */
        @Data
        @Accessors(chain = true)
        public static class Track {
            private Integer id;
            private String url;
            private String name;
        }
    }

    /**
     * 环节台配置（形状照参考实现，一期先定形状，二期由 CueController 落地读写）。
     *
     * <p>绑定存在 {@code site_setting} 覆盖值的 {@code cue} 键下（{@code list} 数组，
     * 顺序即环节台按钮顺序），随 {@code /config/public} 下发。
     */
    @Data
    @Accessors(chain = true)
    public static class Cue {

        /** 环节清单（顺序即大屏 / 管理台展示顺序） */
        private List<Item> list = new ArrayList<>();

        /** 仪式模式（虚拟环节「ceremony」）的各项设置 */
        private Ceremony ceremony = new Ceremony();

        /** 仪式模式设置（四字段）：切入时只做环境动作，结束按快照回落 */
        @Data
        @Accessors(chain = true)
        public static class Ceremony {
            /** 切入时推送的公告（留空 = 不动当前公告） */
            private String announce = "";
            /** true = 切入时静默弹幕（服务端强制拒收） */
            private boolean silenceBullet = true;
            /** 音乐动作：{@code pause} = 切入暂停·结束恢复；空 = 不干预 */
            private String musicAction = "";
            /** 背景样式：none / stars / hearts / petals / bokeh / snow；空 = 不干预 */
            private String background = "";
        }

        /** 单个环节（四通道绑定：音乐 / 媒体 / 公告 / 背景） */
        @Data
        @Accessors(chain = true)
        public static class Item {
            /** 环节 id（短标识，如 bride / rings） */
            private String id;
            /** 环节名（按钮上的字） */
            private String name;
            /** 环节音乐（media 表 id；空表示不切歌） */
            private Integer musicId;
            /** 环节音乐动作（空 / pause 暂停 / stop 停止） */
            private String musicAction = "";
            /** 环节音乐播放地址（服务端按 musicId 现解析，不入库） */
            private String musicUrl;
            /** 环节音乐名（服务端解析，不入库） */
            private String musicName;
            /** 环节公告（空 = 不动当前公告） */
            private String announce;
            /** 环节中是否保持弹幕开放（默认保持；致辞类环节建议关闭） */
            private boolean keepBullet = true;
            /** 展示媒体类型：none / image / video */
            private String mediaType = "none";
            /** 图片组地址（mediaType=image 时按顺序轮播） */
            private List<String> imageUrls = new ArrayList<>();
            /** 视频地址（mediaType=video 时播放） */
            private String videoUrl;
            /** 视频名（角标显示用） */
            private String videoName;
            /** 展示方式（旧字段，兼容保留） */
            private String display = "loop";
            /** 全屏轮播每张停留秒数（旧字段，兼容保留） */
            private int loopSeconds = 6;
            /** 环节图片动作：空 / pause / stop */
            private String imageAction = "";
            /** 图片展示模式：loop / hold（空回落旧字段 display） */
            private String imageDisplay = "";
            /** 全屏轮播每张停留秒数（0 回落旧字段 loopSeconds） */
            private int imageLoopSeconds = 0;
            /** 环节视频动作：空 / pause / stop */
            private String videoAction = "";
            /** 视频展示方式：full / window（空回落旧字段 display） */
            private String videoDisplay = "";
            /** 环节背景样式（空 = 不改变背景） */
            private String background = "";
        }
    }

    /** 小程序互动页设计配置（字段默认值需与小程序端内置默认值保持一致） */
    @Data
    @Accessors(chain = true)
    public static class Mini {

        /** 抽奖页设计 */
        private MiniAct activity = new MiniAct();

        /** 弹幕页设计 */
        private MiniBul bullet = new MiniBul();

        @Data
        @Accessors(chain = true)
        public static class MiniAct {
            /** 倒计时上方的大标题 */
            private String title = "开奖倒计时";
            /** 参与按钮文案 */
            private String joinText = "点击送祝福 参与抽奖";
            /** 已参与未开奖的文案 */
            private String joinedText = "已参与，等待开奖";
            /** 中奖文案 */
            private String winText = "恭喜你，已中奖！";
            /** 未中奖文案 */
            private String loseText = "未中奖，谢谢参与~";
            /** 主题色（标题/倒计时/爱心/按钮） */
            private String accent = "#f2786d";
            /** 背景图，空串用小程序内置背景 */
            private String bgImage = "";
            /** 是否显示奖品列表 */
            private boolean showPrizeList = true;
        }

        @Data
        @Accessors(chain = true)
        public static class MiniBul {
            /** 输入框占位文案 */
            private String placeholder = "新婚快乐~";
            /** 发送按钮文案 */
            private String sendText = "立即发送";
            /** 没有弹幕时的空态文案 */
            private String emptyText = "赶快发送祝福吧~";
            /** 弹幕开关关闭时的横幅文案 */
            private String offText = "弹幕已关闭，请稍后再来~";
            /** 主题色 */
            private String accent = "#f2786d";
            /** 是否显示顶部照片轮播 */
            private boolean showSwiper = true;
        }
    }
}
