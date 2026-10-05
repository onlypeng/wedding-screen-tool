package vip.maosi.weddingServer.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.dto.ScreenSnapshotDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.MediaService;
import vip.maosi.weddingServer.service.ScreenClockService;
import vip.maosi.weddingServer.service.ScreenService;
import vip.maosi.weddingServer.service.ScreenStatusAssembler;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * 环节台（docs/08 §2.2，SC2-BE-2）：婚庆现场流程（迎宾 / 新郎上台 / 新娘入场 / …）的一键控制。
 *
 * <p>每个环节（以及仪式模式）都由**五个设置项**描述：<b>音乐 / 视频 / 图片 / 背景 / 公告</b>。
 * 每一项是一段「一侧设置」：{@code mode} 取
 * {@code ""}=不干预（默认）/ {@code pause}=暂停 / {@code stop}=停止 / {@code resource}=选择资源；
 * 仪式**结束侧**多一档 {@code restore}=恢复仪式前。
 * 开始侧与结束侧形状相同，所以「退出仪式时换成另一组照片 / 另一首曲子」同样配得出来。
 *
 * <p>点击环节 = 一次广播完成全部切换 —— 广播包里只带 {@code {cueId, action}}，
 * 绑定内容从 {@code /config/public} 的 {@code cue} 段按 id 展开执行，天然原子、无乱序。
 *
 * <p><b>服务端强制</b>的部分：公告与弹幕开关是运行态（{@link SiteRuntimeState}），
 * 音乐 / 视频 / 图片 / 背景一律改「大屏服务」的权威状态（{@link ScreenService}），
 * 各屏（含控制台预览窗）据此渲染同一份快照。
 *
 * <p><b>两套快照，职责不同</b>：
 * <ul>
 *   <li>{@link SiteRuntimeState#getCueRestore() 退出快照}：进入仪式**之前**的样子，
 *       退出仪式时按它还原（仪式各项「恢复仪式前」用它）；</li>
 *   <li>{@link SiteRuntimeState#getCueBaseline() 仪式基线}：仪式「开始」项生效**之后**的样子，
 *       每条普通环节的起点。于是环节之间不串味，现场也不必给每条环节配「结束时」把效果收回去。</li>
 * </ul>
 *
 * <p><b>持久化</b>：{@code cue/save} 写 {@code site_setting.public.cue} 覆盖值（数组整体替换）；
 * {@code cue/start|stop} 的激活态与快照写运行态——两者都落库，<b>重启后端后环节编排与激活态仍在</b>。
 *
 * <p>前缀挂在 {@code /admin/api} 下，自动被 {@code JwtAuthFilter} 的 ADMIN 规则保护。
 *
 * @author Alex（工程师，SC2-BE-2/3）
 */
@Slf4j
@RestController
@RequestMapping("/admin/api/cue")
public class CueController {

    /** 设置项动作取值（与前端下拉一一对应） */
    private static final String MODE_PAUSE = "pause";
    private static final String MODE_STOP = "stop";
    private static final String MODE_RESOURCE = "resource";
    private static final String MODE_RESTORE = "restore";

    /** 环节项里由服务端派生、不允许落库的字段（否则换曲 / 删曲后留脏地址） */
    private static final List<String> DERIVED_CUE_FIELDS = List.of("musicUrl", "musicName");

    /** 快照里「音乐是否被本环节动过」的键：只有动过才在结束时按需还原 */
    private static final String SNAP_MUSIC_TOUCHED = "musicTouched";

    /**
     * 仪式基线里**属于「媒体」**的键（其余键属于「环境」，跟着仪式走）。
     *
     * <p>为什么分这两类（2026-10-04 定案）：仪式基线是「每条环节的起点」，而仪式自己的开始动作
     * 可能停止 / 播放音乐视频、整墙换照片。这些**一次性动作**若进了基线，每条环节切进去时
     * 都会被重放一遍（或把现场拉回「音乐停止 / 照片隐藏」），现场看到的就是「记录的当前状态不对」。
     * 而背景 / 公告 / 弹幕是**仪式这一层的设定**，应当贯穿整场。
     *
     * <p>所以：媒体取「点开始仪式那一刻」的快照，环境取「仪式开始动作生效之后」的快照。
     */
    private static final List<String> BASELINE_MEDIA_KEYS = List.of(
            "music", "video",
            "musicUrl", "musicName", "musicPushed", "musicPlaying",
            "videoUrl", "videoName", "videoVisible", "videoPlaying", "videoMode", "videoLoop",
            "photoWallIds", "photoPaused", "photoHidden");

    /**
     * 「限时公告」的定时器。
     *
     * <p>刻意放在控制器里而不是运行态：它是一次**现场动作的尾巴**（公告到点自己撤掉），
     * 与「权威状态」无关；守护线程不拦住 JVM 退出，也不需要关机钩子。
     */
    private final ScheduledExecutorService announceTimer = Executors.newSingleThreadScheduledExecutor(r -> {
        val t = new Thread(r, "cue-announce-timer");
        t.setDaemon(true);
        return t;
    });

    @Autowired
    SitePublicConfigService sitePublicConfigService;
    @Autowired
    SiteSettingService siteSettingService;
    @Autowired
    SiteRuntimeState siteRuntimeState;
    @Autowired
    SessionManagerUtils sessionManagerUtils;
    @Autowired
    SiteConfigProp siteConfigProp;
    /** 图片通道「整墙替换」要写 image 表的 screen_enabled；{@code required=false} 便于单测。 */
    @Autowired(required = false)
    ImageService imageService;
    /** 音乐 / 视频资源按 id 现解析成播放地址（删了曲就跳过，绝不误播失效地址）。 */
    @Autowired(required = false)
    MediaService mediaService;
    /**
     * 控制器生命周期（三期 SC3-BE-1）：环节台触发的 code 20 也要带真实 lifecycle。
     * {@code required=false} 便于单测。
     */
    @Autowired(required = false)
    ScreenClockService screenClock;
    /**
     * 大屏服务：环节切换改的是<b>权威状态</b>（音乐 / 视频 / 图片 / 背景 / 公告），
     * 改完要播一份快照，各屏（含预览窗）据此渲染。{@code required=false} 便于单测。
     */
    @Autowired(required = false)
    ScreenService screenService;

    /** 环节配置（含已解析的派生字段）与当前激活的环节 id */
    @GetMapping("/list")
    public ResEntity<Map<String, Object>> list() {
        val cue = sitePublicConfigService.effective().getCue();
        return RGenerator.resSuccess(Map.of(
                "cue", cue,
                "active", siteRuntimeState.getCueActive()));
    }

    /**
     * 保存环节编排（整体替换 cue 段，docs/08 §2.2 #13）。
     *
     * <p>前端把编排面板的完整数据回传；深合并进覆盖值后，正在进行的环节不受影响
     * （激活态记的是 id，绑定内容下次广播时才用到）。派生字段保存前剔除。
     */
    @PostMapping(value = "/save", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResEntity<Map<String, Object>> save(@RequestBody JsonNode body) {
        val cueNode = body.path("cue");
        if (!cueNode.isObject()) return RGenerator.resCustom(-1, "缺少 cue 数据");
        // 派生的媒体地址不入库：存进库只会在换曲、删曲之后变成脏数据（地址已失效、库里还留着旧的）。
        // 注意动作与资源 id 属于用户数据，必须原样保留。
        for (val raw : cueNode.path("list")) {
            if (raw instanceof ObjectNode) {
                val item = (ObjectNode) raw;
                item.remove(DERIVED_CUE_FIELDS);
                stripDerivedChannelFields(item.path("channels"));
            }
        }
        stripDerivedChannelFields(cueNode.path("ceremony").path("channels"));
        val clean = JsonUtils.newObject();
        clean.set("list", cueNode.path("list"));
        siteSettingService.savePatch(JsonUtils.toJson(Map.of("cue", (Object) clean)));
        // 保存即广播「配置有变」（code 2）：大屏的环节配置只在打开/重连时拉一次，
        // 编辑后不刷新页面就点切入，用的还是旧绑定 —— 现场表现就是「改了不生效」。
        int delivered = broadcast("环节编排更新", null, DefinedCode.UPDATE_IMG);
        pushConsoleStatus();
        return RGenerator.resSuccess("编排已保存" + (delivered > 0
                ? "，" + delivered + " 台大屏已同步"
                : "（当前没有大屏在线，打开后自动用最新编排）"), list().getData());
    }

    /**
     * 切入环节（docs/08 §2.2 #14）。
     *
     * <p>顺序：收上一环节的尾巴 → **回到起点**（普通环节回仪式基线，无基线时沿用旧口径）
     * → 弹幕策略 → 落本项的「开始」项 → 广播 CUE start。
     *
     * <p>「回到起点」是这一版的关键：普通环节**不再继承**上一环节留下的照片墙 / 曲子，
     * 因此环节不需要配「结束时」也能各自干净。
     *
     * @param id 环节 id；{@code ceremony} 为虚似环节（仪式模式）
     */
    @PostMapping("/start")
    public ResEntity<String> start(@RequestParam String id) {
        val ceremony = "ceremony".equals(id);
        val previous = siteRuntimeState.getCueActive();
        if (ceremony && "ceremony".equals(previous)) {
            val h = "仪式模式已在进行中";
            return RGenerator.resSuccess(h, h);
        }
        PublicConfigDto.Cue.Item item = null;
        if (!ceremony) {
            item = findItem(id);
            if (item == null) return RGenerator.resCustom(-1, "环节不存在，请先在「环节编排」里配置");
            if (id.equals(previous)) {
                val sameHint = "已在环节「" + safeName(item) + "」中";
                return RGenerator.resSuccess(sameHint, sameHint);
            }
        }
        // 1) 从别处切进来：先按上一环节的「结束」档执行（旧配置里可能有，别让它凭空失效）
        if (StringUtils.isNotBlank(previous)) {
            applyItems(channelsOf(previous), false, false);
        }
        // 2) 起点
        ObjectNode ceremonyBefore = null;
        if (ceremony) {
            // 进入仪式：记下「进入之前」的样子 —— 两个用途：
            //   ① 退出仪式时按它还原（各项的「恢复仪式前」）；
            //   ② 拼仪式基线时提供**媒体**部分（见 baselineSnapshot）。
            ceremonyBefore = idleSnapshot();
            siteRuntimeState.setCueRestore(JsonUtils.toJson(ceremonyBefore));
        } else if (hasBaseline()) {
            // 普通环节：先回到「开启仪式时」的样子（含弹幕策略），再落自己的开始项。
            // 传 false：不在这里生成新快照——否则每条环节都会把「上一条留下的现场」记成快照，
            // 那正是「环节之间互相串味」的来源。
            restoreBaseline();
        } else {
            // 没开过仪式（把环节台当独立功能用）：沿用旧口径——弹幕按上一环节进入前的状态还原，
            // 再把当前状态记成快照，这样「结束环节」仍能把音乐 / 照片墙恢复回切入之前。
            restoreRuntime(false);
            siteRuntimeState.setCueRestore(JsonUtils.toJson(idleSnapshot()));
        }

        val done = new ArrayList<String>();
        // 3) 弹幕：仪式按 silenceBullet，普通环节按 keepBullet；服务端强制（宾客端拒收才算数）
        val silence = ceremony ? ceremonyCfg().isSilenceBullet() : item != null && !item.isKeepBullet();
        if (silence && siteRuntimeState.isBulletEnabled()) {
            siteRuntimeState.setBulletEnabled(false);
            broadcast("弹幕开关", "false", DefinedCode.BULLET_SWITCH);
            done.add("弹幕已静默");
        }
        // 4) 落本环节 / 仪式的「开始」项
        done.addAll(applyItems(ceremony ? ceremonyCfg().getChannels() : item.getChannels(), true, ceremony));
        if (ceremony) {
            // 仪式基线：**媒体取「点击那一刻」（ceremonyBefore）、环境取「开始项生效之后」（现在）**。
            // 只取后者会让媒体被仪式自身的一次性动作污染 —— 实测基线里会存着
            // 「音乐已停止 / 照片墙已隐藏」（因为仪式开始档就是「停止」），
            // 于是每条环节切进去都先回到「停着的、没照片的」那一版，现场看到的正是
            // 「仪式开始时记录的状态不对，被后续播放的视频 / 音乐 / 图片覆盖了」。
            siteRuntimeState.setCueBaseline(JsonUtils.toJson(baselineSnapshot(ceremonyBefore, idleSnapshot())));
        }
        siteRuntimeState.setCueActive(id);
        val delivered = broadcast("切入环节",
                JsonUtils.toJson(Map.of("cueId", id, "action", "start")), DefinedCode.CUE);
        pushConsoleStatus();
        val head = ceremony ? "仪式模式已开启" : "已切入「" + safeName(item) + "」";
        val hint = head + "：" + (done.isEmpty() ? "各项均为不干预" : String.join(" · ", done))
                + offlineHint(delivered);
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 结束环节 / 退出仪式（docs/08 §2.2 #15）。
     *
     * <p>顺序：先落「结束」档 → 再收尾环境。
     * <ul>
     *   <li><b>退出仪式</b>：各项默认就是 {@code restore}（恢复仪式前），不用配也能回到进来之前；
     *       配了 {@code resource} 的项目就切到所选资源（显式配置优先）。</li>
     *   <li><b>结束普通环节</b>：回到仪式基线（回到「开启仪式时」的样子）。</li>
     * </ul>
     */
    @PostMapping("/stop")
    public ResEntity<String> stop() {
        val active = siteRuntimeState.getCueActive();
        if (StringUtils.isBlank(active)) {
            val noCue = "当前没有进行中的环节";
            return RGenerator.resSuccess(noCue, noCue);
        }
        val ceremony = "ceremony".equals(active);
        val done = applyItems(channelsOf(active), false, ceremony);
        // 弹幕是「策略」不是五项之一：退出时按进入前的状态还原
        restoreRuntime(true);
        if (ceremony) {
            // 仪式散了，基线随之失效：之后再单独点环节，就按「没有仪式」的口径处理
            siteRuntimeState.setCueBaseline("");
        } else {
            // 普通环节结束 = 回到仪式初始状态（没有基线时是空操作）
            restoreBaseline();
        }
        siteRuntimeState.setCueActive("");
        val payload = JsonUtils.newObject();
        payload.put("cueId", active);
        payload.put("action", "stop");
        // 兼容载荷：老版本大屏（还没升到「只认快照」的那批）靠它自己恢复背景与音乐。
        // 新版屏完全不看 code 8，留着只为滚动升级期间不劣化。
        payload.set("restore", buildRestorePayload());
        val delivered = broadcast("结束环节", JsonUtils.toJson(payload), DefinedCode.CUE);
        pushConsoleStatus();
        val hint = (ceremony ? "仪式模式已结束" : "已结束环节") + "："
                + (done.isEmpty() ? "按「结束」档执行（未配的项目保持原样）" : String.join(" · ", done))
                + offlineHint(delivered);
        return RGenerator.resSuccess(hint, hint);
    }

    // ------------------------------------------------------------------
    //  五个设置项的执行
    // ------------------------------------------------------------------

    /** 取某个环节（或仪式）的五项配置 */
    private PublicConfigDto.Cue.Channels channelsOf(String activeId) {
        if ("ceremony".equals(activeId)) return ceremonyCfg().getChannels();
        val item = findItem(activeId);
        return item == null ? null : item.getChannels();
    }

    /**
     * 落五项在某一侧（开始 / 结束）的设置。
     *
     * @param ceremony true = 仪式（结束侧多一档「恢复仪式前」）
     * @return 干了哪些事（拼提示语用）
     */
    private List<String> applyItems(PublicConfigDto.Cue.Channels items, boolean start, boolean ceremony) {
        val done = new ArrayList<String>();
        if (items == null) return done;
        applyMusic(items.getMusic(), start, done);
        applyVideo(items.getVideo(), start, done);
        applyImage(items.getImage(), start, done);
        applyBackground(items.getBackground(), start, done);
        applyAnnounce(items.getAnnounce(), start, done);
        return done;
    }

    /**
     * 取某一侧的设置。
     *
     * <p>两侧同形（都是 {@link PublicConfigDto.Cue.Start}），所以五个 applier 不必分两套写——
     * 「选择资源」在两个方向上是同一段逻辑，分成两套必然漂移（一侧修了另一侧忘）。
     */
    private static PublicConfigDto.Cue.Start sideOf(PublicConfigDto.Cue.Channel item, boolean start) {
        if (item == null) return null;
        val side = start ? item.getStart() : item.getEnd();
        return side == null ? new PublicConfigDto.Cue.Start() : side;
    }

    private void applyMusic(PublicConfigDto.Cue.Channel item, boolean start, List<String> done) {
        val s = sideOf(item, start);
        if (s == null) return;
        if (MODE_RESOURCE.equals(s.getMode())) {
            val tracks = resolveMusicTracks(s.getTargets());
            if (tracks.isEmpty()) {
                done.add("音乐：所选曲目已不在曲库，跳过");
            } else if (tracks.size() == 1) {
                if (screenService != null) screenService.onMusicPush(tracks.get(0).getUrl(), tracks.get(0).getName());
                done.add("音乐：" + StringUtils.defaultIfBlank(tracks.get(0).getName(), tracks.get(0).getUrl()));
            } else {
                if (screenService != null) screenService.onMusicPushGroup(tracks, s.isLoop());
                done.add("音乐：" + tracks.size() + " 首" + (s.isLoop() ? "循环" : "顺序播完"));
            }
            markMusicTouched();
            return;
        }
        if (MODE_PAUSE.equals(s.getMode())) {
            if (screenService != null) screenService.onMusicCtrl(MODE_PAUSE);
            markMusicTouched();
            done.add("音乐已暂停");
            return;
        }
        if (MODE_STOP.equals(s.getMode())) {
            if (screenService != null) screenService.onMusicCtrl(MODE_STOP);
            markMusicTouched();
            done.add("音乐已停止");
            return;
        }
        if (!start && MODE_RESTORE.equals(s.getMode())) {
            restoreMusic(snapshotNode());
            done.add("音乐已恢复仪式前");
        }
    }

    private void applyVideo(PublicConfigDto.Cue.Channel item, boolean start, List<String> done) {
        val s = sideOf(item, start);
        if (s == null) return;
        val screen = sitePublicConfigService.effective().getScreen();
        val mode = screen == null ? "full" : StringUtils.defaultIfBlank(screen.getVideoMode(), "full");
        val autoPause = screen == null || screen.isVideoAutoPause();
        if (MODE_RESOURCE.equals(s.getMode())) {
            val tracks = resolveVideoTracks(s.getTargets());
            if (tracks.isEmpty()) {
                done.add("视频：所选视频已不在媒体库，跳过");
            } else if (tracks.size() == 1) {
                if (screenService != null) screenService.onVideo(tracks.get(0).getUrl(), mode, tracks.get(0).getName(),
                        s.isLoop(), false, autoPause);
                done.add("视频：" + StringUtils.defaultIfBlank(tracks.get(0).getName(), tracks.get(0).getUrl()));
            } else {
                // 多选：组内顺序推进由服务端负责，不能用 <video> 原生 loop（否则永远不「播完」）
                if (screenService != null) screenService.onVideoGroup(tracks, s.isLoop(), mode, false, autoPause);
                done.add("视频：" + tracks.size() + " 段" + (s.isLoop() ? "循环" : "顺序播完"));
            }
            return;
        }
        if (MODE_PAUSE.equals(s.getMode())) {
            if (screenService != null) screenService.onVideoCtrl(MODE_PAUSE);
            done.add("视频已暂停");
            return;
        }
        if (MODE_STOP.equals(s.getMode())) {
            if (screenService != null) screenService.onVideoCtrl(MODE_STOP);
            done.add("视频已收起");
            return;
        }
        if (!start && MODE_RESTORE.equals(s.getMode())) {
            restoreVideo(snapshotNode());
            done.add("视频已恢复仪式前");
        }
    }

    private void applyImage(PublicConfigDto.Cue.Channel item, boolean start, List<String> done) {
        val s = sideOf(item, start);
        if (s == null) return;
        if (MODE_RESOURCE.equals(s.getMode())) {
            val ids = parseIds(s.getTargets());
            if (ids.isEmpty() || imageService == null) {
                done.add("图片：未选到有效照片，跳过");
            } else {
                // 整墙替换：这组图就是现在的照片墙，其它图退出轮播
                imageService.replaceScreenWall(ids);
                if (screenService != null) screenService.invalidatePhotoTotal();
                if (screenService != null) screenService.setPhotoLoop(s.isLoop());
                if (screenService != null) screenService.onPhotoJump(0);
                broadcast("照片墙", null, DefinedCode.UPDATE_IMG);
                done.add("照片墙换为 " + ids.size() + " 张" + (s.isLoop() ? "" : "（只放一遍）"));
            }
            return;
        }
        if (MODE_PAUSE.equals(s.getMode())) {
            if (screenService != null) screenService.onPhotoCtrl(MODE_PAUSE);
            done.add("照片墙已暂停轮播");
            return;
        }
        if (MODE_STOP.equals(s.getMode())) {
            if (screenService != null) screenService.onPhotoCtrl("hide");
            done.add("照片墙已隐藏");
            return;
        }
        if (!start && MODE_RESTORE.equals(s.getMode())) {
            restoreImage(snapshotNode());
            done.add("照片墙已恢复仪式前");
        }
    }

    private void applyBackground(PublicConfigDto.Cue.Channel item, boolean start, List<String> done) {
        val s = sideOf(item, start);
        if (s == null) return;
        if (MODE_RESOURCE.equals(s.getMode()) && !s.getTargets().isEmpty()) {
            val style = StringUtils.trimToEmpty(s.getTargets().get(0));
            if (StringUtils.isNotBlank(style)) {
                applyBackground(style);
                if (screenService != null) screenService.setCueStyle(style);
                done.add("背景已切换");
            }
            return;
        }
        if (MODE_STOP.equals(s.getMode())) {
            // 背景是静态样式，「停止」= 回到配置里的背景（没有「暂停一个样式」这回事）
            applyBackground(configuredBackground());
            if (screenService != null) screenService.setCueStyle("");
            done.add("背景已恢复配置");
            return;
        }
        if (!start && MODE_RESTORE.equals(s.getMode())) {
            val snap = snapshotNode();
            if (snap == null) return;
            val style = snap.path("backgroundStyle").asText(configuredBackground());
            applyBackground(style);
            if (screenService != null) screenService.setCueStyle("");
            done.add("背景已恢复仪式前");
        }
    }

    private void applyAnnounce(PublicConfigDto.Cue.Channel item, boolean start, List<String> done) {
        val s = sideOf(item, start);
        if (s == null) return;
        if (MODE_RESOURCE.equals(s.getMode())) {
            val text = s.getTargets().isEmpty() ? "" : StringUtils.trimToEmpty(s.getTargets().get(0));
            if (StringUtils.isBlank(text)) return;
            siteRuntimeState.setAnnounce(text);
            broadcast("主持人公告", text, DefinedCode.ANNOUNCE);
            done.add("公告已推送");
            if (!s.isPersist()) {
                val seconds = Math.max(1, s.getDurationSec());
                scheduleAnnounceClose(text, seconds);
                done.add(seconds + " 秒后自动关闭");
            }
            return;
        }
        if (MODE_STOP.equals(s.getMode())) {
            clearAnnounce();
            done.add("公告已关闭");
            return;
        }
        if (!start && MODE_RESTORE.equals(s.getMode())) {
            val snap = snapshotNode();
            val text = snap == null ? "" : snap.path("announce").asText("");
            if (!text.equals(siteRuntimeState.getAnnounce())) {
                siteRuntimeState.setAnnounce(text);
                broadcast("主持人公告", text, DefinedCode.ANNOUNCE);
            }
            done.add("公告已恢复仪式前");
        }
    }

    // ------------------------------------------------------------------
    //  资源解析 / 单通道还原
    // ------------------------------------------------------------------

    /** 曲目 id → 播放地址与曲名（已删除的曲目直接跳过，绝不误播失效地址） */
    private List<ScreenSnapshotDto.CueTrack> resolveMusicTracks(List<String> targets) {
        val tracks = new ArrayList<ScreenSnapshotDto.CueTrack>();
        if (targets == null || mediaService == null) return tracks;
        for (String target : targets) {
            val id = parseId(target);
            if (id == null) continue;
            val media = mediaService.getById(id);
            if (media == null) continue;
            val meta = mediaService.toMeta(media);
            tracks.add(new ScreenSnapshotDto.CueTrack()
                    .setUrl(meta.getUrl())
                    .setName(StringUtils.defaultIfBlank(meta.getName(), meta.getFilename())));
        }
        return tracks;
    }

    /**
     * 视频地址 → 播放地址与片名。
     *
     * <p>地址形如 {@code /media/raw/44.mp4}，尾段的数字就是 media id，据此取回片名给大屏角标用；
     * 取不到就退回地址本身（外链视频没有片名可查）。
     */
    private List<ScreenSnapshotDto.CueTrack> resolveVideoTracks(List<String> targets) {
        val tracks = new ArrayList<ScreenSnapshotDto.CueTrack>();
        if (targets == null) return tracks;
        for (String target : targets) {
            val url = StringUtils.trimToEmpty(target);
            if (StringUtils.isBlank(url)) continue;
            String name = url;
            val id = parseId(mediaIdFromUrl(url));
            if (id != null && mediaService != null) {
                val media = mediaService.getById(id);
                if (media != null) {
                    val meta = mediaService.toMeta(media);
                    name = StringUtils.defaultIfBlank(meta.getName(), meta.getFilename());
                }
            }
            tracks.add(new ScreenSnapshotDto.CueTrack().setUrl(url).setName(name));
        }
        return tracks;
    }

    /** {@code /media/raw/44.mp4} → {@code "44"}（取不到返回空串） */
    private static String mediaIdFromUrl(String url) {
        val cut = Math.max(url.lastIndexOf('/'), url.lastIndexOf(':'));
        val tail = cut >= 0 ? url.substring(cut + 1) : url;
        val dot = tail.indexOf('.');
        val digits = dot >= 0 ? tail.substring(0, dot) : tail;
        return StringUtils.isNumeric(digits) ? digits : "";
    }

    private static Integer parseId(String raw) {
        val trimmed = StringUtils.trimToEmpty(raw);
        return StringUtils.isNumeric(trimmed) ? Integer.valueOf(trimmed) : null;
    }

    private static List<Integer> parseIds(List<String> raw) {
        val ids = new ArrayList<Integer>();
        if (raw == null) return ids;
        for (String part : raw) {
            for (String piece : StringUtils.trimToEmpty(part).split(",")) {
                val id = parseId(piece);
                if (id != null) ids.add(id);
            }
        }
        return ids;
    }

    private void clearAnnounce() {
        if (StringUtils.isBlank(siteRuntimeState.getAnnounce())) return;
        siteRuntimeState.setAnnounce("");
        broadcast("主持人公告", "", DefinedCode.ANNOUNCE);
    }

    /**
     * 公告到点自动关闭。
     *
     * <p>到点时先核对「还是不是那一条」：期间操作者可能已经换了公告或手动关闭，
     * 那种情况下不能把人家的新公告撤掉（这是最容易写出「过了一会儿公告自己没了」的坑）。
     */
    private void scheduleAnnounceClose(String text, int seconds) {
        try {
            announceTimer.schedule(() -> {
                try {
                    if (!text.equals(siteRuntimeState.getAnnounce())) return;
                    siteRuntimeState.setAnnounce("");
                    broadcast("主持人公告", "", DefinedCode.ANNOUNCE);
                    pushConsoleStatus();
                } catch (Exception e) {
                    log.warn("[环节] 公告自动关闭失败：{}", e.getMessage());
                }
            }, seconds, TimeUnit.SECONDS);
        } catch (Exception e) {
            log.warn("[环节] 公告自动关闭未能排期：{}", e.getMessage());
        }
    }

    /** 把音乐还原成快照里的样子；**没有快照就什么都不做**（不能凭空调成「停止」） */
    private void restoreMusic(JsonNode snap) {
        if (snap == null) return;
        val music = snap.path("music");
        if (screenService != null) screenService.onMusicRestore(
                music.path("url").asText(""),
                music.path("name").asText(""),
                music.path("pushed").asBoolean(false),
                music.path("playing").asBoolean(false));
    }

    /** 把视频层还原成快照里的样子；没有快照时**收起视频**是安全的（本来就没有「之前那段」可放） */
    private void restoreVideo(JsonNode snap) {
        if (snap == null) return;
        val video = snap.path("video");
        if (screenService != null) screenService.onVideoRestore(
                video.path("url").asText(""),
                video.path("name").asText(""),
                video.path("visible").asBoolean(false),
                video.path("playing").asBoolean(false),
                video.path("mode").asText("full"),
                video.path("loop").asBoolean(false));
    }

    /**
     * 把照片墙还原成快照里的样子。
     *
     * <p>没有快照时**必须直接返回**：下面会把「快照里的 id 列表」整墙写进 image 表，
     * 快照为空就等于把整面墙清空——那是不可逆的破坏，不能因为「拿不到快照」就发生。
     */
    private void restoreImage(JsonNode snap) {
        if (snap == null) return;
        if (imageService != null) {
            val wall = snap.path("photoWallIds").asText("");
            imageService.replaceScreenWall(parseIds(List.of(wall)));
            if (screenService != null) screenService.invalidatePhotoTotal();
            broadcast("照片墙", null, DefinedCode.UPDATE_IMG);
        }
        if (screenService != null) screenService.setPhotoLoop(true);
        val paused = snap.path("photoPaused").asBoolean(false);
        val hidden = snap.path("photoHidden").asBoolean(false);
        if (screenService != null) screenService.onPhotoCtrl(paused ? MODE_PAUSE : "resume");
        if (screenService != null) screenService.onPhotoCtrl(hidden ? "hide" : "show");
    }

    /**
     * 回到**仪式基线**（「开启仪式时」的样子）。普通环节切入 / 结束都走它。
     *
     * <p>连弹幕开关一起回：它是仪式那一层定下的策略（{@code silenceBullet}），
     * 环节只在此基础上按自己的 {@code keepBullet} 再决定要不要静默。
     * 少了这一步就会出现「A 环节静音之后，B 环节再也放不开弹幕」。
     *
     * <p>没有基线（没开过仪式）时是空操作——那时沿用旧口径，由 {@code cueRestore} 负责。
     */
    private void restoreBaseline() {
        val baseline = baselineNode();
        if (baseline == null) return;
        val bullets = baseline.path("bulletEnabled").asBoolean(true);
        if (bullets != siteRuntimeState.isBulletEnabled()) {
            siteRuntimeState.setBulletEnabled(bullets);
            broadcast("弹幕开关", String.valueOf(bullets), DefinedCode.BULLET_SWITCH);
        }
        restoreMusic(baseline);
        restoreVideo(baseline);
        restoreImage(baseline);
        val style = baseline.path("backgroundStyle").asText(configuredBackground());
        applyBackground(style);
        if (screenService != null) screenService.setCueStyle("");
        val text = baseline.path("announce").asText("");
        if (!text.equals(siteRuntimeState.getAnnounce())) {
            siteRuntimeState.setAnnounce(text);
            broadcast("主持人公告", text, DefinedCode.ANNOUNCE);
        }
    }

    /** 当前是否有仪式基线（有 = 正处在「仪式」这一层的框架里） */
    private boolean hasBaseline() {
        return StringUtils.isNotBlank(siteRuntimeState.getCueBaseline());
    }

    // ------------------------------------------------------------------
    //  内部工具
    // ------------------------------------------------------------------

    /** 按 id 找环节（找不到返回 null） */
    private PublicConfigDto.Cue.Item findItem(String id) {
        val cue = sitePublicConfigService.effective().getCue();
        if (cue == null || cue.getList() == null) return null;
        return cue.getList().stream().filter(c -> id.equals(c.getId())).findFirst().orElse(null);
    }

    /**
     * 拼「仪式基线」：**媒体取进入仪式那一刻、环境取仪式开始动作生效之后**（见 {@link #BASELINE_MEDIA_KEYS}）。
     *
     * @param media 点击「开始仪式」那一刻的快照（仪式动作生效**之前**）
     * @param env   仪式「开始」项生效**之后**的快照（提供背景 / 公告 / 弹幕）
     */
    private static ObjectNode baselineSnapshot(JsonNode media, ObjectNode env) {
        val out = env.deepCopy();
        if (media == null) return out;
        for (String key : BASELINE_MEDIA_KEYS) {
            if (media.has(key)) {
                out.set(key, media.get(key));
            } else {
                out.remove(key);
            }
        }
        return out;
    }

    /**
     * 进入环节 / 仪式前的现场快照。
     *
     * <p>记全才有资格谈「恢复仪式前」：公告 / 弹幕 / 背景 / 音乐（播放地址与是否在放）/
     * 视频（是否在放哪一段）/ 照片墙（是哪几张、暂停还是隐藏）。
     * 音乐与视频的**播放位置**不记：位置不可回溯，恢复时从该媒体的开头继续。
     */
    private ObjectNode idleSnapshot() {
        val snapshot = JsonUtils.newObject();
        snapshot.put("announce", siteRuntimeState.getAnnounce());
        snapshot.put("bulletEnabled", siteRuntimeState.isBulletEnabled());
        snapshot.put("backgroundStyle", configuredBackground());
        snapshot.put(SNAP_MUSIC_TOUCHED, false);
        val screenSnap = screenService == null ? null : screenService.snapshot();
        if (screenSnap != null) {
            val m = screenSnap.getMusic();
            snapshot.put("musicUrl", m.getUrl());
            snapshot.put("musicName", m.getName());
            snapshot.put("musicPushed", m.isPushed());
            snapshot.put("musicPlaying", m.isPlaying());
            val v = screenSnap.getVideo();
            snapshot.put("videoUrl", v.isVisible() ? v.getUrl() : "");
            snapshot.put("videoName", v.getName());
            snapshot.put("videoVisible", v.isVisible());
            snapshot.put("videoPlaying", v.isPlaying());
            snapshot.put("videoMode", v.getMode());
            snapshot.put("videoLoop", v.isLoop());
            snapshot.put("photoPaused", screenSnap.getPhoto().isPaused());
            snapshot.put("photoHidden", screenSnap.getPhoto().isHidden());
        }
        if (imageService != null) {
            snapshot.put("photoWallIds", StringUtils.join(imageService.screenWallIds(), ","));
        }
        // 兼容旧快照口径：音乐 / 视频分别放进子对象，还原时按字段名取
        val music = snapshot.putObject("music");
        music.put("url", snapshot.path("musicUrl").asText(""));
        music.put("name", snapshot.path("musicName").asText(""));
        music.put("pushed", snapshot.path("musicPushed").asBoolean(false));
        music.put("playing", snapshot.path("musicPlaying").asBoolean(false));
        val video = snapshot.putObject("video");
        video.put("url", snapshot.path("videoUrl").asText(""));
        video.put("name", snapshot.path("videoName").asText(""));
        video.put("visible", snapshot.path("videoVisible").asBoolean(false));
        video.put("playing", snapshot.path("videoPlaying").asBoolean(false));
        video.put("mode", snapshot.path("videoMode").asText("full"));
        video.put("loop", snapshot.path("videoLoop").asBoolean(false));
        return snapshot;
    }

    /** 读回「进入仪式之前」的快照（没有返回 null） */
    private JsonNode snapshotNode() {
        val raw = siteRuntimeState.getCueRestore();
        return StringUtils.isBlank(raw) ? null : JsonUtils.readTree(raw);
    }

    /** 读回仪式基线（没有返回 null） */
    private JsonNode baselineNode() {
        val raw = siteRuntimeState.getCueBaseline();
        return StringUtils.isBlank(raw) ? null : JsonUtils.readTree(raw);
    }

    /** 在快照里记「音乐被本环节动过」，退出时据此决定是否按需还原 */
    private void markMusicTouched() {
        val raw = siteRuntimeState.getCueRestore();
        if (StringUtils.isBlank(raw)) return;
        val node = JsonUtils.readTree(raw);
        if (!(node instanceof ObjectNode)) return;
        ((ObjectNode) node).put(SNAP_MUSIC_TOUCHED, true);
        siteRuntimeState.setCueRestore(node.toString());
    }

    /**
     * 还原「过程性」状态：弹幕开关（**总要**还原，它是策略不是五项之一）。
     *
     * @param clearActive 是否一并清掉退出快照（结束时 true；「切到下一个环节」时 false）
     */
    private void restoreRuntime(boolean clearActive) {
        val snap = snapshotNode();
        if (snap != null) {
            val prevBullet = snap.path("bulletEnabled").asBoolean(true);
            if (prevBullet != siteRuntimeState.isBulletEnabled()) {
                siteRuntimeState.setBulletEnabled(prevBullet);
                broadcast("弹幕开关", String.valueOf(prevBullet), DefinedCode.BULLET_SWITCH);
            }
        }
        if (clearActive) {
            siteRuntimeState.setCueRestore("");
        }
    }

    /**
     * 老版本大屏仍认的还原载荷（背景样式 + 音乐意图）。
     *
     * <p>新模型里各项的还原已经由服务端经**快照**完成（{@code restore} 档），
     * 这个包只服务滚动升级期间的旧屏，别在它上面加新语义。
     */
    private ObjectNode buildRestorePayload() {
        val snap = snapshotNode();
        val restore = JsonUtils.newObject();
        restore.put("backgroundStyle",
                snap == null ? configuredBackground() : snap.path("backgroundStyle").asText(configuredBackground()));
        restore.put("musicIntent",
                snap == null ? false : snap.path("music").path("playing").asBoolean(false));
        return restore;
    }

    /** 后台配置的背景样式（空值兜底 stars，与大屏端兜底一致） */
    private String configuredBackground() {
        val screen = sitePublicConfigService.effective().getScreen();
        return screen == null || StringUtils.isBlank(screen.getBackground())
                ? "stars" : screen.getBackground();
    }

    /** 仪式模式的各项设置（配置缺失时兜底默认值） */
    private PublicConfigDto.Cue.Ceremony ceremonyCfg() {
        val cue = sitePublicConfigService.effective().getCue();
        val cfg = cue == null ? null : cue.getCeremony();
        return cfg == null ? new PublicConfigDto.Cue.Ceremony() : cfg;
    }

    /**
     * 把背景样式写进配置并广播：与大屏的背景渲染唯一同步渠道是配置下发
     * （大屏在「配置有变」信号里重拉 /config/public 再应用背景），
     * 所以这里不能只发一条瞬时指令，必须落覆盖值。
     */
    private void applyBackground(String style) {
        siteSettingService.savePatch(JsonUtils.toJson(
                Map.of("screen", Map.of("background", style))));
        broadcast("背景切换", null, DefinedCode.UPDATE_IMG);
    }

    private static String safeName(PublicConfigDto.Cue.Item item) {
        return item == null ? "" : StringUtils.defaultIfBlank(item.getName(), item.getId());
    }

    /**
     * 广播统一入口（服务端 → 大屏）。
     *
     * @return 成功投递的大屏台数（0 = 无大屏在线）
     */
    private int broadcast(String msg, String data, DefinedCode code) {
        val pair = sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), msg, data, code);
        return pair.getLeft() == 0 ? Math.max(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name()), 1) : 0;
    }

    /**
     * 把最新状态推给管理台观察会话（code 20），data 与 {@code GET /screen/status} 同源同形状。
     * 只发 ADMIN_WATCH，绝不打扰现场大屏。
     */
    private void pushConsoleStatus() {
        if (screenService != null) {
            // 大屏服务在场：由它统一「广播权威快照 + 推控制台状态」
            screenService.publishSnapshot();
            return;
        }
        sessionManagerUtils.sendMessageToAll(SessionKeys.ADMIN_WATCH.name(), "控制台状态",
                JsonUtils.toJson(ScreenStatusAssembler.assemble(
                        siteConfigProp, siteRuntimeState, sessionManagerUtils, sitePublicConfigService, screenClock)),
                DefinedCode.CONSOLE_STATUS);
    }

    /** 没有大屏在线时补一句说明，避免操作者对着“成功”提示却看不到任何反应 */
    private String offlineHint(int delivered) {
        return delivered > 0 ? "" : "（当前没有大屏在线，打开后会自动对齐）";
    }

    /**
     * 剔除设置项里的派生字段。
     *
     * <p>现在的模型里 {@code start.targets} 是资源 id / 地址（用户数据，必须留）；
     * 只有旧模型遗留的 {@code url}/{@code name} 是服务端派生的，落库只会变成脏数据。
     */
    private static void stripDerivedChannelFields(JsonNode channels) {
        if (channels == null || !channels.isObject()) return;
        for (val channel : channels) {
            if (channel instanceof ObjectNode) {
                ((ObjectNode) channel).remove("url");
                ((ObjectNode) channel).remove("name");
            }
        }
    }
}
