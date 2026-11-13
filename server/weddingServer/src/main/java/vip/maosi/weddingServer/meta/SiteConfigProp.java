package vip.maosi.weddingServer.meta;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Configuration;

import java.util.ArrayList;
import java.util.List;

/**
 * 站点业务配置的唯一来源（前缀 {@code site}，移植自主仓库 {@code SiteConfigProp}，
 * 字段命名按 docs/06 §7.2 的 worktree 契约）。
 *
 * <p>设计原则：<b>凡是「换一场婚礼就要改」的东西，都放在这里</b>。
 * 配置写在 {@code application.yaml} 的 {@code site:} 下，支持环境变量覆盖；
 * 管理台保存的覆盖值（{@code site_setting} key=public）会在下发前深合并到本默认值之上。
 *
 * <p>注意：{@link Admin#getPassword()} 与 {@link Screen#getPassword()} 属敏感信息，
 * <b>不会</b>通过 {@code /config/public} 下发。
 *
 * <p>兼容读取（Q10）：旧顶层键 {@code admin-password} / {@code send-bullet-able} / {@code share.*}
 * 保留一个版本期；{@code site.admin.password} 等经 yaml 占位符链回退到旧键
 * （{@code ${SITE_ADMIN_PASSWORD:${admin-password:}}}），环境变量优先。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Configuration
@ConfigurationProperties(prefix = "site")
public class SiteConfigProp {

    /** 默认活动 code：小程序抽奖与大屏共用，避免前端各写一份 */
    private String activityCode = "timePrize";

    private Brand brand = new Brand();
    private MapConfig map = new MapConfig();
    private Share share = new Share();
    private Admin admin = new Admin();
    private Features features = new Features();
    private Screen screen = new Screen();
    /**
     * 小程序互动页（抽奖页 / 弹幕页）的文案与配色。
     *
     * <p>新增这组是为了让「换一场婚礼」不再需要改小程序源码重新发版：
     * 默认值与 {@link vip.maosi.weddingServer.dto.PublicConfigDto.Mini} 逐字段对齐，
     * 经 {@code /config/public} 下发给小程序；小程序端再各自内置一份同样的兜底值。
     */
    private Mini mini = new Mini();
    private Cue cue = new Cue();
    private Media media = new Media();

    /** 品牌文案：邀请函与大屏上出现的固定文字（无默认值，占位由前端兜底） */
    @Data
    public static class Brand {
        /** 新郎称呼 */
        private String groom;
        /** 新娘称呼 */
        private String bride;
        /** 阳历婚期（YYYY-MM-DD），页面据此自动换算农历 */
        private String weddingDate;
        /** 短日期，如「10月3日」 */
        private String dateShort;
        /** 地点简称，如「城市名 · 某酒店」 */
        private String place;
        /** 地点详址（含路口等补充信息） */
        private String address;
        /** 联系说明 */
        private String contact;
        /** 页面标题，如「张先生&李女士 的婚礼邀请函」 */
        private String title;
    }

    /**
     * 邀请函地图页配置。
     *
     * <p><b>坐标系跟着 {@code provider} 走</b>：百度 = BD-09，高德 = GCJ-02。
     * 两套差几百米，所以「服务商」和「坐标」必须一起记，换服务商时前端要顺带换算
     * （见 web 侧 {@code lib/geo.ts}）。
     *
     * <p>坐标默认 {@code 0} 表示「还没配」：前端据此隐藏地图并给出说明。
     */
    @Data
    public static class MapConfig {
        /** {@code baidu} / {@code amap}；未知值一律按百度处理 */
        private String provider = "baidu";
        /** 百度地图浏览器端 AK；只从环境变量取，仓库里不留值 */
        private String ak;
        /** 高德 Web 端 Key；同样只从环境变量取 */
        private String amapKey = "";
        private double longitude;
        private double latitude;
        private int zoom = 15;
        /** 地图标注文字 */
        private String placeName;
    }

    /** 微信分享卡片 */
    @Data
    public static class Share {
        private String link;
        private String title;
        private String desc;
        private String imageUrl;
    }

    /** 管理后台 */
    @Data
    public static class Admin {
        /**
         * 管理密码：敏感项无默认值（{@code SITE_ADMIN_PASSWORD} 由部署注入），
         * 未配置时管理台明确拒绝登录而不是放行任何人。
         */
        private String password;
        /** 管理端 token 有效期（秒） */
        private long tokenTtlSeconds = 7200;
    }

    /** 功能开关 */
    @Data
    public static class Features {
        /** 是否允许现场观众发送弹幕（初始值；运行时可经大屏控制临时切换） */
        private boolean sendBullet = true;
        /**
         * 是否开放「全场摇一摇」集体游戏。
         *
         * <p><b>为什么它必须有个开关，而不能像照片轮播那样常年开着</b>：
         * 摇一摇是唯一一个「宾客一动就占大屏中央」的功能 —— 只要有一桌人开始摇，
         * 大屏就会弹出实时榜单。致辞 / 交换戒指 / 敬酒这些环节里，这是纯粹的干扰。
         * 关掉之后服务端直接闭门（不再开轮、上报也不计数），小程序入口同时隐藏，
         * 不是「前端藏了个按钮」那种纸糊开关。
         *
         * <p><b>刻意不跟现场弹幕开关（{@code siteRuntimeState.isBulletEnabled()}）联动</b>：
         * 弹幕与祝福会抢镜，仪式中要静默；而摇一摇恰恰是「司仪喊一声大家一起摇」这类
         * 助燃环节的玩法，仪式中反而常常最需要它。两者现场取舍相反，共用一个开关只会互相掣肘。
         */
        private boolean shakeGame = true;
        /**
         * 是否开放「默契问答」。三款互动游戏各自独立开关：本场只想玩其中一两个时，
         * 关掉的会从小程序入口彻底消失，服务端也一并闭门。
         */
        private boolean quizGame = true;
        /** 是否开放「接福气」 */
        private boolean catchGame = true;
        /** 是否开放「心动投票」 */
        private boolean voteGame = true;
    }

    /**
     * 小程序互动页配置（抽奖页 {@code activity} / 弹幕页 {@code bullet}）。
     *
     * <p><b>这里的默认值必须与 {@code PublicConfigDto.Mini} 逐字段一致</b>：
     * 小程序端也内置了同一份兜底值，三处不一致就会出现「改了配置但小程序还是旧文案」。
     * 想留空表示「用小程序内置的」时，字符串字段填空串、布尔字段按注释取值。
     */
    @Data
    public static class Mini {
        /** 抽奖页设计 */
        private Act activity = new Act();
        /** 弹幕页设计 */
        private Bul bullet = new Bul();
        /** 摇一摇设计 */
        private Shake shake = new Shake();

        /** 抽奖页设计 */
        @Data
        public static class Act {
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
            /** 主题色（标题 / 倒计时 / 爱心 / 按钮） */
            private String accent = "#E08A76";
            /** 背景图，空串用小程序内置背景 */
            private String bgImage = "";
            /** 是否显示奖品列表 */
            private boolean showPrizeList = true;
            /** 中奖弹窗里的“好的”按钮文案 */
            private String okText = "好的";
            /** 未参与时的兜底文案（活动已开奖但本人没参与） */
            private String missedText = "哎呀，手速慢了~";
        }

        /** 弹幕页设计 */
        @Data
        public static class Bul {
            /** 输入框占位文案 */
            private String placeholder = "新婚快乐~";
            /** 发送按钮文案 */
            private String sendText = "立即发送";
            /** 没有弹幕时的空态文案 */
            private String emptyText = "赶快发送祝福吧~";
            /** 弹幕开关关闭时的横幅文案 */
            private String offText = "弹幕已关闭，请稍后再来~";
            /** 主题色 */
            private String accent = "#E08A76";
            /** 是否显示顶部照片轮播 */
            private boolean showSwiper = true;
        }

        /** 摇一摇设计（页面文案 + 轮次时长）。默认值与 PublicConfigDto.Mini.Shake 对齐。 */
        @Data
        public static class Shake {
            /** 页面标题 */
            private String title = "摇一摇";
            /** 页面副标题 / 玩法说明 */
            private String tipText = "用力摇动手机，冲上大屏榜单！";
            /** 主题色 */
            private String accent = "#E08A76";
            /** 单轮时长（秒），服务端夹取 10–300 */
            private int durationSec = 30;
        }
    }

    /**
     * 大屏展示配置。{@code password} 为大屏专属访问密码（留空 = 不启用），
     * 绝不进 {@code PublicConfigDto}，公开配置里只有派生的 passwordRequired 布尔值。
     */
    @Data
    public static class Screen {
        /** 布局模板：full（全屏）/ frame（相框）/ polaroid（拍立得）/ kenburns（推近） */
        private String template = "full";
        /** 切换动画：fade / slide / cube / flip / coverflow / random */
        private String effect = "fade";
        /** 每张图停留秒数 */
        private int intervalSeconds = 5;
        /** 两张图之间「切换动画」的时长（毫秒）；大屏端夹取 0–2000（0 = 直接切换） */
        private int transitionMs = 1000;
        /** 显示方式：face 智能聚焦（铺满 + 主体/人脸定位）/ contain 完整显示（不裁切） */
        private String fit = "auto";
        /** 照片与背景之间的遮罩：off / solid / frost / gradient / blur / mirror / tile */
        private String mask = "blur";
        /** 遮罩不透明度 0–100 */
        private int maskOpacity = 60;
        /** 纯色遮罩颜色（mask=solid 时有效） */
        private String maskColor = "#101018";
        /** 背景样式：none / stars / hearts / petals / bokeh / snow / aurora / fireflies / confetti / bubbles / dawn / sakuraLight */
        private String background = "stars";
        /** 纯色底 / background=none 时的底色 */
        private String backgroundColor = "#000000";
        /** 背景音乐地址（通常是 /media/raw/{id}，也支持外链） */
        private String musicUrl;
        /** 曲目名，仅用于管理台显示与现场核对 */
        private String musicName;
        /** 大屏是否播放背景音乐 */
        private boolean musicEnabled;
        /** 音量 0–100，现场司仪讲话时可调小 */
        private int musicVolume = 60;
        /** 播放模式：single / sequence / random / once（旧值 loop / order 读取时归一为 sequence） */
        private String musicMode = "sequence";
        /**
         * 大屏声音总开关（true = 全场静音：音乐 / 视频 / 任何音源一律不出声）。
         * 只改 muted，不打断播放（保留 currentTime）。命名是历史遗留，语义不限于音乐。
         */
        private boolean masterMute;
        /**
         * 背景音乐静音（true = 只静音音乐，视频照常出声）。
         * 与 masterMute（总闸）是两个东西：前者只针对背景音乐，后者让全场没声音。
         * 音乐的实际静音判定是「masterMute || musicMute」，视频只看 masterMute。
         */
        private boolean musicMute;
        /** 背景音乐播放列表；为空时回落到单曲 musicUrl */
        private List<Track> musicPlaylist = new ArrayList<>();
        /** 推送视频的音量 0–100 */
        private int videoVolume = 80;
        /** 视频默认播放方式：full 整屏 / window 窗口 */
        private String videoMode = "full";
        /** 视频循环档：one / loop / order / random / once */
        private String videoLoopMode = "one";
        /** 视频起播时是否让背景音乐自动暂停让位 */
        private boolean videoAutoPause = true;
        /** 视频占屏期间是否让照片墙轮播让位 */
        private boolean videoPhotoYield = true;
        /** 视频暂停定格时是否让背景音乐填回 */
        private boolean videoPauseRestore = true;
        /** 视频暂停定格时是否让照片墙轮播填回 */
        private boolean videoPhotoPauseRestore = true;
        /** 全屏视频期间是否暂停背景粒子 */
        private boolean videoPauseEffect = true;
        /** 大屏访问密码；留空表示不启用 */
        private String password;
        /** 公告位置：top / bottom / center */
        private String announcePosition = "bottom";

        /** 播放列表里的一首曲目 */
        @Data
        public static class Track {
            /** media 表 id，可为空（外链曲目） */
            private Integer id;
            /** 播放地址（/media/raw/{id} 或外链） */
            private String url;
            /** 曲目名 */
            private String name;
        }
    }

    /**
     * 环节台配置（一期先定形状，二期由 CueController 落地读写）。
     * 默认空 list，配置由管理台「编辑环节」写入 {@code setting/public.cue} 覆盖值。
     */
    @Data
    public static class Cue {
        /** 环节清单 */
        private List<Item> list = new ArrayList<>();
        /** 仪式模式设置 */
        private Ceremony ceremony = new Ceremony();

        /** 仪式模式设置：与环节同样的五个设置项 + 每项结束侧多一档「恢复仪式前」 */
        @Data
        public static class Ceremony {
            private boolean silenceBullet = true;
            private Channels channels = new Channels();
            /** @deprecated 旧字段，读旧配置时迁移进 channels，不再写入 */
            @Deprecated
            private String announce = "";
            /** @deprecated 见 {@link #announce} */
            @Deprecated
            private boolean restore = true;
            /** @deprecated 见 {@link #announce} */
            @Deprecated
            private String musicAction = "";
            /** @deprecated 见 {@link #announce} */
            @Deprecated
            private String background = "";
        }

        /** 五个设置项（与 {@link vip.maosi.weddingServer.dto.PublicConfigDto.Cue.Channels} 同形状） */
        @Data
        public static class Channels {
            private Channel music = new Channel();
            private Channel video = new Channel();
            private Channel image = new Channel();
            private Channel background = new Channel();
            private Channel announce = new Channel();
        }

        /** 一个设置项：开始 + 结束（两侧同形，结束侧同样可「选择资源」） */
        @Data
        public static class Channel {
            private Start start = new Start();
            private Start end = new Start();
        }

        /** 一侧设置：""=不干预 / pause / stop / resource；restore 仅仪式结束侧 */
        @Data
        public static class Start {
            private String mode = "";
            private List<String> targets = new ArrayList<>();
            private boolean loop = true;
            private boolean persist = true;
            private int durationSec = 30;
        }

        /** 单个环节（四通道绑定） */
        @Data
        public static class Item {
            private String id;
            private String name;
            private String announce;
            private boolean keepBullet = true;
            /** @deprecated 已由各项自己的结束档取代（环节不提供「恢复」档） */
            @Deprecated
            private boolean restore = true;
            /** 五个设置项（新结构的真源） */
            private Channels channels = new Channels();

            // 以下旧字段仅供历史配置反序列化 / 迁移，管理台不再写入
            private Integer musicId;
            private String musicAction = "";
            private String mediaType = "none";
            private List<String> imageUrls = new ArrayList<>();
            private String videoUrl;
            private String videoName;
            private String display = "loop";
            private int loopSeconds = 6;
            private String imageAction = "";
            private String imageDisplay = "";
            private int imageLoopSeconds = 0;
            private String videoAction = "";
            private String videoDisplay = "";
            private String background = "";
        }
    }

    /** 曲库媒体配置 */
    @Data
    public static class Media {
        /** 音频落盘目录（{@code SITE_MEDIA_PATH}），默认 ./data/media */
        private String storagePath = "./data/media";
    }
}
