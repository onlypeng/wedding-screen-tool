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
        /**
         * 地图服务商：{@code baidu} / {@code amap}（高德）。
         *
         * <p><b>它同时决定了存的是哪套坐标</b>：选百度时经度纬度是 BD-09，
         * 选高德时是 GCJ-02 —— 两套差几百米，不记下来源就换不准。
         * 导航端（微信 openLocation、高德 URI）要 GCJ-02，由前端按这个字段换算。
         */
        private String provider = "baidu";
        /** 百度地图浏览器端 AK（provider=baidu 时用） */
        private String ak;
        /** 高德 Web 端 Key（provider=amap 时用） */
        private String amapKey;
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
        /**
         * 是否开放「全场摇一摇」（关闭时小程序隐藏入口，服务端亦不再开轮 / 不计数）。
         *
         * <p>与 {@code sendBullet} 分开：摇一摇会在大屏中央弹出实时榜单，
         * 致辞等环节必须能单独关掉它，同时不影响弹幕。
         */
        private boolean shakeGame = true;
        /**
         * 是否开放「默契问答」（关闭时小程序隐藏入口，服务端亦不开题 / 不收答案）。
         *
         * <p>三款互动游戏各自独立开关：本场婚礼可能只想玩其中一两个，
         * 关掉的必须彻底从入口消失（不是置灰）。
         */
        private boolean quizGame = true;
        /** 是否开放「接福气」（关闭时小程序隐藏入口，服务端亦不开轮 / 不计分） */
        private boolean catchGame = true;
        /** 是否开放「心动投票」（关闭时小程序隐藏入口，服务端亦不发起 / 不收票） */
        private boolean voteGame = true;
    }

    /** 邀请函可配置项 */
    @Data
    @Accessors(chain = true)
    public static class Invite {
        /** 布局模板 id：classic（默认，由 Next 实现承接）/ 其余为静态模板目录名 */
        private String layout = "classic";

        /** 邀请函上展示的照片，顺序即页面上的顺序 */
        private List<Photo> photos = new ArrayList<>();

        /**
         * **每个模板各自的一组照片**（2026-11-05）：`{ 布局id: [照片...] }`。
         *
         * <p>为什么需要：`photos` 只有一份，而 9 套模板的槽位数、槽位比例各不相同
         * （film 12 个槽、chinese 11 个、forest 8 个…）。早先切换模板时，
         * 管理台会拿同一份 `photos` 按顺序循环铺满新槽位 —— 于是「2 号照片」在
         * film 里是拼贴小图、在 cream 里变成了相册第二排，换个模板照片就全错位。
         *
         * <p>约定：**渲染仍然只读 `photos`**（宾客端零改动）。这份表是管理台用来
         * 「切模板时把上一套的照片收起来、把这一套的放出来」的存档，
         * 编辑某套模板时 `photos` 始终等于该模板那一组。
         * 键是布局 id（cream / film / …），值是 `<Photo>` 数组，顺序即槽位顺序。
         */
        private Map<String, List<Photo>> photoSets = new HashMap<>();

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

        /** 宾客回执（RSVP）开关 —— 宾客端三端点由 InviteGuestController 按此值服务端强制 */
        private boolean rsvpEnabled = true;

        /**
         * 访问口令哈希（私密锁，P0-3 之后新增）。
         *
         * <p><b>这里只有哈希、没有明文</b>：管理台存入口令时服务端先哈希再落库
         * （见 {@code AccessCodeCrypto}），公开配置拿到的是 {@code SHA-256(pepper+code)}。
         * 宾客页据此判断「有没有锁」；校验走 {@code POST /invite/unlock}（服务端比较）。
         *
         * <p>空串 = 没有锁。诚实边界：门防顺手转发，不防 devtools ——
         * 邀请函内容本身就在这份公开配置里（见 {@code AccessCodeCrypto} 类注释）。
         */
        private String accessCodeHash = "";

        /**
         * 祝福留言开关 —— **默认 false：留言板（comments）后端从未实现**（docs/05 N6），
         * `/invite/comment`、`/invite/comments` 不在白名单，提交只会 401。
         * 默认 true 等于向模板承诺一个不存在的功能：哪天哪个模板加了 comments 板块，
         * 渲染出来的就是一个必坏的表单。等留言板真落地时再翻回 true（连同端点与白名单）。
         */
        private boolean commentsEnabled = false;

        /**
         * 照片槽位焦点表：**按模板分桶** —— {@code {模板 layout: {槽位号: {x, y, s}}}}。
         *
         * <p><b>为什么外头多一层模板</b>：同一个槽位号在不同模板里的相框压根不是一个形状
         * —— classic 的第 3 槽是竖幅、garden 的第 3 槽可能是横条。共用一份焦点的话，
         * 在 A 模板里刚调好的显示范围，切到 B 模板就被同一组数字套上去，位置必歪。
         * 于是每个模板各存一份，切模板时不互相干扰。
         *
         * <p><b>历史数据兼容</b>：早期是扁平的 {@code {槽位号: {x,y,s}}}，直接按新类型
         * 反序列化会整份失败（连带把同一份配置里的其余保存值一起打回 yaml 默认），
         * 由 {@code JsonUtils.normalizePhotoFocal} 在下发前折叠到当前模板名下 ——
         * 前端与管理台只认分桶后的形状。
         */
        private Map<String, Map<String, Focal>> photoFocal = new HashMap<>();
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
        /** 两张图之间「切换动画」的时长（毫秒）；大屏端会夹取 0–2000（0 = 不做过渡直接切换） */
        private int transitionMs = 1000;
        /** 显示方式：face 智能聚焦（铺满 + 自动识别主体/人脸）/ contain 完整显示（不裁剪） */
        private String fit = "auto";
        /**
         * 照片与背景之间的遮罩：off 关闭 / solid 纯色 / frost 磨砂玻璃 / gradient 图片主色渐变 /
         * blur 照片模糊 / mirror 镜像反射 / tile 平铺马赛克（未知值大屏回落 blur）。
         */
        private String mask = "blur";
        /** 遮罩不透明度 0–100（0 = 透明，与关闭等价） */
        private int maskOpacity = 60;
        /** 纯色遮罩的颜色（mask=solid 时有效），如 #101018 */
        private String maskColor = "#101018";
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
        /**
         * 大屏声音总开关（true = 全场静音：音乐 / 视频 / 任何音源一律不出声）。
         *
         * <p>只改 `muted`，**不打断播放**（保留 currentTime）；命名沿用历史的 `masterMute`
         * 以免破坏既有配置与前端契约，但语义不限于音乐。
         */
        private boolean masterMute;
        /**
         * 背景音乐静音（true = 只静音音乐，视频照常出声）。
         *
         * <p>与 {@link #masterMute} 是**两个东西**，现场语义不同：
         * <ul>
         *   <li>{@code masterMute} —— 总闸。仪式致辞 / 突发状况时一键让**全场**彻底没声音；</li>
         *   <li>{@code musicMute} —— 只针对背景音乐。比如要放一段带声的视频、
         *       但不想让背景音乐叠在上面时用它（视频声照常）。</li>
         * </ul>
         * 两者都只改 {@code muted}、不打断播放；音乐的实际静音判定是
         * 「{@code masterMute || musicMute}」，视频只看 {@code masterMute}。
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

        /**
         * 一个设置项的绑定：**开始（切入时）+ 结束（结束时）**（docs/08 §4.2）。
         *
         * <p>五个设置项（音乐 / 视频 / 图片 / 背景 / 公告）共用这一个形状，所以管理台里五行长得一样：
         * 每行两个下拉 —— 左边「开始时做什么」、右边「结束时做什么」；
         * 「开始」选了「选择资源…」才在下方展开二级列表（挑具体资源 + 参数）。
         *
         * <p>旧字段（target/name/url/startAction/endAction）保留只为读历史配置时迁移，
         * 管理台不再写入、执行不再读取。
         */
        @Data
        @Accessors(chain = true)
        public static class Channel {
            /** 开始侧（切入环节 / 进入仪式时） */
            private Start start = new Start();
            /**
             * 结束侧（结束环节 / 退出仪式时）。
             *
             * <p>与开始侧**同形**：除「不干预 / 暂停 / 停止」外也能「选择资源」——
             * 现场确实有这种需求（比如退出仪式时把照片墙换成另一组、或换一首曲子），
             * 两侧形状不同会让控件只能写一半。
             *
             * <p>仅仪式多一档 {@code restore}（恢复仪式前），它是 {@code mode} 的一个取值。
             */
            private Start end = new Start();

            // -------- 以下为旧字段：仅供迁移 --------

            /** @deprecated 迁移进 {@code start.targets} */
            @Deprecated
            private String target = "";
            /** @deprecated 兼容保留 */
            @Deprecated
            private String name = "";
            /** @deprecated 派生字段，迁移后不再使用 */
            @Deprecated
            private String url = "";
            /** @deprecated 迁移进 {@code start.mode} / {@code end.mode} */
            @Deprecated
            private String startAction = "";
            /** @deprecated 迁移进 {@code end.mode} */
            @Deprecated
            private String endAction = "";
        }

        /**
         * 一侧设置（开始侧与结束侧共用同一形状）。
         *
         * <p>{@code mode} 取值：{@code ""}=不干预（保持当前效果，默认）/ {@code pause}=暂停 /
         * {@code stop}=停止 / {@code resource}=选择资源并播放（此时 {@code targets} 才有意义）/
         * {@code restore}=恢复仪式前（**仅仪式结束侧**）。
         */
        @Data
        @Accessors(chain = true)
        public static class Start {
            /** 动作：""=不干预 / pause=暂停 / stop=停止 / resource=选择资源 / restore=恢复仪式前（仅仪式结束侧） */
            private String mode = "";
            /**
             * 资源标识（{@code resource} 模式下有效，按通道含义不同）：
             * 音乐 = media id；视频 = 播放地址；图片 = 图片 id；背景 = 样式名；公告 = 公告文本。
             */
            private List<String> targets = new ArrayList<>();
            /** 音乐 / 视频 / 图片：是否在所选组内循环（默认循环） */
            private boolean loop = true;
            /** 公告：是否常驻（false = 显示 {@code durationSec} 秒后自动关闭） */
            private boolean persist = true;
            /** 公告：显示时长（秒），{@code persist=false} 时生效 */
            private int durationSec = 30;
        }

        /** 五个设置项（音乐 / 视频 / 图片 / 背景 / 公告），顺序即管理台展示顺序 */
        @Data
        @Accessors(chain = true)
        public static class Channels {
            private Channel music = new Channel();
            private Channel video = new Channel();
            private Channel image = new Channel();
            private Channel background = new Channel();
            private Channel announce = new Channel();
        }

        /**
         * 仪式模式设置：与环节**同样的五个设置项**，外加每项结束侧多一档「恢复仪式前」。
         *
         * <p>切入仪式时按各项的「开始」生效，退出时按各项的「结束」生效 —— 与环节完全同构，
         * 所以管理台里两个弹窗共用同一套控件（{@code CueChannelRows}）。
         */
        @Data
        @Accessors(chain = true)
        public static class Ceremony {
            /** true = 切入时静默弹幕（服务端强制拒收）；退出仪式时按进入前状态还原 */
            private boolean silenceBullet = true;
            /** 五个设置项（音乐 / 视频 / 图片 / 背景 / 公告） */
            private Channels channels = new Channels();

            // -------- 以下为旧字段：仅供迁移 --------

            /** @deprecated 迁移进 {@code channels.announce.start} */
            @Deprecated
            private String announce = "";
            /** @deprecated 迁移成各项 {@code end.mode=restore}（已由每项自己的结束档取代） */
            @Deprecated
            private boolean restore = true;
            /** @deprecated 迁移进 {@code channels.music.start.mode} */
            @Deprecated
            private String musicAction = "";
            /** @deprecated 迁移进 {@code channels.background.start.targets} */
            @Deprecated
            private String background = "";
        }

        /** 单个环节（四通道绑定：音乐 / 视频 / 图片 / 背景） */
        @Data
        @Accessors(chain = true)
        public static class Item {
            /** 环节 id（短标识，如 bride / rings） */
            private String id;
            /** 环节名（按钮上的字） */
            private String name;
            /** 环节公告（空 = 不动当前公告） */
            private String announce;
            /** 环节中是否保持弹幕开放（默认保持；致辞类环节建议关闭） */
            private boolean keepBullet = true;
            /**
             * 五个设置项（音乐 / 视频 / 图片 / 背景 / 公告）——**新的唯一真源**。
             *
             * <p>下面那批 {@code musicId}/{@code mediaType}/{@code *Action} 是旧字段：
             * 只为了让历史配置能反序列化并迁移进这里，管理台不再写入、执行不再读取。
             */
            private Channels channels = new Channels();

            // ---------------- 以下为旧字段：仅供迁移，勿再使用 ----------------

            /** @deprecated 已由各项自己的结束档取代（环节不提供「恢复」档） */
            @Deprecated
            private boolean restore = true;
            /** @deprecated 迁移进 {@code channels.music.target} */
            @Deprecated
            private Integer musicId;
            /** @deprecated 迁移进 {@code channels.music.startAction} */
            @Deprecated
            private String musicAction = "";
            /** 环节音乐播放地址（服务端按 musicId 现解析，不入库） */
            @Deprecated
            private String musicUrl;
            /** 环节音乐名（服务端解析，不入库） */
            @Deprecated
            private String musicName;
            /** @deprecated 迁移进 {@code channels.image}/{@code channels.video} */
            @Deprecated
            private String mediaType = "none";
            /** @deprecated 迁移进 {@code channels.image.target} */
            @Deprecated
            private List<String> imageUrls = new ArrayList<>();
            /** @deprecated 迁移进 {@code channels.video.target} */
            @Deprecated
            private String videoUrl;
            /** @deprecated 迁移进 {@code channels.video.name} */
            @Deprecated
            private String videoName;
            /** @deprecated 兼容保留 */
            @Deprecated
            private String display = "loop";
            /** @deprecated 兼容保留 */
            @Deprecated
            private int loopSeconds = 6;
            /** @deprecated 迁移进 {@code channels.image.startAction} */
            @Deprecated
            private String imageAction = "";
            /** @deprecated 兼容保留 */
            @Deprecated
            private String imageDisplay = "";
            /** @deprecated 兼容保留 */
            @Deprecated
            private int imageLoopSeconds = 0;
            /** @deprecated 迁移进 {@code channels.video.startAction} */
            @Deprecated
            private String videoAction = "";
            /** @deprecated 兼容保留 */
            @Deprecated
            private String videoDisplay = "";
            /** @deprecated 迁移进 {@code channels.background.target} */
            @Deprecated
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

        /** 摇一摇设计 */
        private MiniShake shake = new MiniShake();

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
            /** 中奖弹窗里「好的」按钮文案 */
            private String okText = "好的";
            /** 未参与时的兜底文案（活动已开奖但本人没参与） */
            private String missedText = "哎呀，手速慢了~";
            /** 主题色（标题/倒计时/爱心/按钮） */
            private String accent = "#E08A76";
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
            private String accent = "#E08A76";
            /** 是否显示顶部照片轮播 */
            private boolean showSwiper = true;
        }

        /** 摇一摇设计（默认值需与 SiteConfigProp.Mini.Shake 逐字段一致） */
        @Data
        @Accessors(chain = true)
        public static class MiniShake {
            /** 页面标题 */
            private String title = "摇一摇";
            /** 页面副标题 / 玩法说明 */
            private String tipText = "用力摇动手机，冲上大屏榜单！";
            /** 主题色 */
            private String accent = "#E08A76";
            /** 单轮时长（秒） */
            private int durationSec = 30;
        }
    }
}
