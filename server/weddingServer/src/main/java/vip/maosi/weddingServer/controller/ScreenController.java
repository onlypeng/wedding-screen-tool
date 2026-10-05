package vip.maosi.weddingServer.controller;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.MusicPushDto;
import vip.maosi.weddingServer.dto.ScreenLiveStateDto;
import vip.maosi.weddingServer.dto.ScreenStatusDto;
import vip.maosi.weddingServer.dto.VideoPushDto;
import vip.maosi.weddingServer.dto.WinnerShowDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.ScreenClockService;
import vip.maosi.weddingServer.service.ScreenService;
import vip.maosi.weddingServer.service.ScreenStatusAssembler;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.ArrayList;
import java.util.List;

/**
 * 大屏控制接口（docs/06 §4.5 6 端点 + docs/08 §2.1 一期扩展），由管理台「大屏控制」页调用。
 *
 * <p><b>本类的角色：操纵「大屏服务」的入口</b>。每条指令做两件事——
 * ① 改 {@link ScreenService} 里的权威状态；② 广播旧指令码（兼容滚动升级期可能还在跑的旧大屏）。
 * 服务改完状态会 {@code publish()} 一份<b>全量快照</b>（{@link DefinedCode#SCREEN_SNAPSHOT}），
 * 现场大屏与控制台预览窗都只是这份快照的渲染器，因此天然逐帧一致、刷新也不失真。
 * 旧指令码对<b>新客户端是冗余的</b>：新大屏只认快照，否则同一件事会做两遍。
 *
 * <p>「要一直挂着」的内容（公告 / 中奖名单 / 弹幕开关 / 清屏信号 / 走带进度）不再各存一处：
 * 它们都在快照里，而快照由服务端持有，所以大屏刷新、重连、甚至换一块屏都不会丢。
 * 运行态 {@link SiteRuntimeState} 只作历史出口保留（旧契约不变），不再是权威源。
 *
 * <p><b>管理台状态推送 code 20</b>：每个控制动作之后由 {@code ScreenService#publishSnapshot()}
 * 一并推一份 {@link ScreenStatusDto}（{@link DefinedCode#CONSOLE_STATUS}）。管理台不占
 * 大屏在线台数，只在独立会话键上收状态；推送形状与 {@code GET /screen/status} 同源
 * （{@link #buildStatus()}），杜绝「HTTP 与推送两处字段漂移」。
 *
 * <p>前缀挂在 {@code /admin/api} 下，由 {@code JwtAuthFilter} 的 ADMIN 规则保护——
 * 这些接口能让全场大屏变脸，绝不能裸露。
 *
 * @author Alex（工程师，移植 / SC1-BE-2/3）
 */
@RestController
@RequestMapping("/admin/api/screen")
public class ScreenController {

    @Autowired
    SiteConfigProp siteConfigProp;
    @Autowired
    SiteRuntimeState siteRuntimeState;
    @Autowired
    SessionManagerUtils sessionManagerUtils;
    /** 大屏密码要读「yaml + 后台覆盖」，状态接口据此回填「是否已设密码」 */
    @Autowired
    SitePublicConfigService sitePublicConfigService;
    /**
     * 控制器生命周期（三期 SC3-BE-1）：{@code status.lifecycle} 由一期的静态 {@code ACTIVE}
     * 换为真实值；{@code live-state} 的轮询同时作为「管理台消费者」心跳。
     * {@code required=false}：standalone 单测不装配 Spring，字段为空时回落静态 ACTIVE。
     */
    @Autowired(required = false)
    ScreenClockService screenClock;
    /**
     * <b>大屏服务</b>：所有控制指令除了照旧广播（兼容旧大屏），还要<b>镜像进权威状态</b>——
     * 这是「大屏与预览窗由同一个控制器统一控制」的落点。
     * {@code required=false}：standalone 单测不装配 Spring，为空时退化为改造前的纯广播行为，
     * 既有断言不受影响。
     */
    @Autowired(required = false)
    ScreenService screenService;

    /** 大屏当前状态：在线数、弹幕开关、活动 code、正在展示的内容、走带进度 */
    @GetMapping("/status")
    public ResEntity<ScreenStatusDto> status() {
        return RGenerator.resSuccess(buildStatus());
    }

    /**
     * 管理台「大屏正在播放」实时快照（docs/08 §8.3 SC3-BE-2），1 秒轻量轮询。
     *
     * <p>与 {@code GET /config/screen-state} 的三个瞬态字段同源同值，但单独挂在
     * {@code /admin/api} 下：反向代理只转发 {@code /admin/} 时管理台够不到根路径的公开接口，
     * 进度条就会永远停在占位态——统一走管理台自己的 API 族，可达性与其它功能一致。
     *
     * <p><b>消费者心跳</b>：本端点每被调用一次即 {@link ScreenClockService#keepAwake()}
     * 续期一次（控制台 1 秒轮询 = 有人在看 = 控制器应保持 ACTIVE）。{@code peek=true} 供
     * 诊断 / 探针：只读快照、<b>不</b>续期（否则冻结测试永远无法观察到 IDLE）。
     *
     * @param peek {@code true} = 只读不续期（默认 {@code false}）
     */
    @GetMapping("/live-state")
    public ResEntity<ScreenLiveStateDto> liveState(
            @RequestParam(name = "peek", required = false, defaultValue = "false") boolean peek) {
        if (!peek && screenClock != null) {
            screenClock.keepAwake();
        }
        // 进度一律以「大屏服务」的权威状态现算：不依赖某块屏是否在线上报，
        // 多屏时也不会「谁最后说话就代表谁」。
        return RGenerator.resSuccess(ScreenStatusAssembler.liveState(siteRuntimeState, screenClock,
                screenService == null ? null : screenService.snapshot()));
    }

    /**
     * 让大屏把某路媒体的播放头拨到指定秒数（docs/08 §2.1 #2，data = {@code {type, current}}）。
     *
     * <p>管理台进度条可拖动：拖完松手发这里。后端既改「大屏服务」的权威状态
     * （{@link ScreenService#onMediaSeek}），也广播旧指令码 {@link DefinedCode#MEDIA_SEEK}
     * 给滚动升级期的旧大屏；新大屏只认快照，所以拖动后的位置刷新、重连都不会丢。
     *
     * @param type    {@code music} 背景音乐歌单 / {@code video} 正在推送的视频
     * @param current 目标秒数（0 起算；越界拒绝）
     */
    @PostMapping("/media-seek")
    public ResEntity<String> mediaSeek(@RequestParam String type,
                                       @RequestParam Double current) {
        val kind = "video".equalsIgnoreCase(type) ? "video" : "music";
        if (current == null || current.isNaN() || current.isInfinite()
                || current < 0 || current > 86400) {
            return RGenerator.resCustom(-1, "跳转位置不合法");
        }
        val payload = JsonUtils.newObject();
        payload.put("type", kind);
        payload.put("current", current);
        val delivered = broadcast("媒体跳转", JsonUtils.toJson(payload), DefinedCode.MEDIA_SEEK);
        // 镜像进权威状态：之后所有屏（含预览窗）都从同一份快照渲染，进度不再各算各的
        if (screenService != null) screenService.onMediaSeek(kind, current);
        pushConsoleStatus();
        val hint = delivered == 0
                ? "当前没有大屏在线，无需跳转"
                : "已跳转到 " + (int) Math.floor(current) + " 秒";
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 背景音乐远程控制（docs/08 §2.1 #3，data = {@code {action}}）。
     *
     * <p>管理台音乐控制台的走带按钮直达这里，与「推送一首歌」互不干扰：
     * 推送中的歌暂停 / 继续照常作用于它；上一曲 / 下一曲由大屏自行结束推送、回歌单再切片。
     *
     * @param action prev / next / pause / resume / stop
     */
    @PostMapping("/music-ctrl")
    public ResEntity<String> musicCtrl(@RequestParam String action) {
        val act = action == null ? "" : action.trim().toLowerCase();
        if (!act.matches("prev|next|pause|resume|stop")) {
            return RGenerator.resCustom(-1, "不支持的控制动作：" + act);
        }
        val payload = JsonUtils.newObject();
        payload.put("action", act);
        val delivered = broadcast("音乐控制", JsonUtils.toJson(payload), DefinedCode.MUSIC_CTRL);
        if (screenService != null) screenService.onMusicCtrl(act);
        pushConsoleStatus();
        val label = java.util.Map.of("prev", "上一曲", "next", "下一曲",
                "pause", "暂停", "resume", "继续", "stop", "停止");
        val hint = "已发令：" + label.get(act) + offlineHint(delivered);
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 向大屏推送一首指定的歌（docs/08 §2.1 #4，data = {@code {url, name}}）。
     *
     * <p>所有在线大屏立刻切到它，背景歌单暂停让位（停在原处）；{@code url} 传空表示
     * 停止推送，大屏把歌单从让位处接回来。权威状态由 {@link ScreenService#onMusicPush}
     * 持有，所以推送的歌在刷新 / 重连后仍在播（不再是「一刷新就回到歌单第一首」）。
     *
     * @param url  音乐地址，通常来自曲库（/media/raw/{id}），也支持外链
     * @param name 歌名，仅用于大屏角标
     */
    @PostMapping("/music")
    public ResEntity<String> music(@RequestParam(required = false) String url,
                                   @RequestParam(required = false) String name) {
        val stop = StringUtils.isBlank(url);
        val dto = new MusicPushDto()
                .setUrl(stop ? "" : url.trim())
                .setName(stop ? "" : StringUtils.trimToEmpty(name));
        val delivered = broadcast(stop ? "停止推送音乐" : "推送音乐",
                JsonUtils.toJson(dto), DefinedCode.MUSIC_PUSH);
        if (screenService != null) screenService.onMusicPush(dto.getUrl(), dto.getName());
        pushConsoleStatus();
        // 响应的 msg 与 data 同为提示文案（docs/08 §2.1 示例：两者同值），管理台直接取 msg 展示
        val hint = stop
                ? "已通知大屏停止推送，歌单继续" + offlineHint(delivered)
                : "已推送「" + StringUtils.defaultIfBlank(dto.getName(), "指定音乐") + "」"
                        + (delivered > 0 ? "（" + delivered + " 台大屏）"
                        : "：当前没有大屏在线，打开大屏后再点一次即可");
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 向大屏推送一段视频：整屏铺满或居中窗口播放（docs/08 §2.1 #8，data = {@code {url,mode,name,loop,muted,pauseMusic}}）。
     *
     * <p>视频状态同样进「大屏服务」的权威快照（{@link ScreenService#onVideo}）：所有屏看到的是同一段、
     * 同一播放头，刷新 / 重连后接着放，而不是某一屏从零开始。视频<b>播完由服务端判定</b>
     * （时长取自媒体库，一块屏都不在线也照样收场），并把让位的背景音乐自动接回来。
     *
     * @param url        视频地址，通常来自视频库（/media/raw/{id}），也支持外链；传空表示停止播放
     * @param mode       {@code full} 整屏 / {@code window} 窗口
     * @param name       视频名，仅用于大屏角标
     * @param loop       是否循环播放（不传时按模式取默认：窗口=循环，整屏=不循环）
     * @param muted      是否静音推送（致辞时想放画面又不想盖住人声）
     * @param pauseMusic 是否自动暂停背景音乐（默认开；视频收起/播完自动恢复）
     */
    @PostMapping("/video")
    public ResEntity<String> video(@RequestParam(required = false) String url,
                                   @RequestParam(defaultValue = "full") String mode,
                                   @RequestParam(required = false) String name,
                                   @RequestParam(required = false) Boolean loop,
                                   @RequestParam(required = false) Boolean muted,
                                   @RequestParam(required = false) Boolean pauseMusic) {
        val stop = StringUtils.isBlank(url);
        val videoMode = "window".equalsIgnoreCase(mode) ? "window" : "full";
        val dto = new VideoPushDto()
                .setUrl(stop ? "" : url.trim())
                .setMode(videoMode)
                .setName(stop ? "" : StringUtils.trimToEmpty(name))
                // 窗口模式默认循环：花絮是给人「路过看两眼」的，播完就黑掉很突兀
                .setLoop(loop != null ? loop : "window".equals(videoMode))
                .setMuted(muted != null && muted)
                .setPauseMusic(pauseMusic == null || pauseMusic);
        val delivered = broadcast(stop ? "停止视频" : "播放视频",
                JsonUtils.toJson(dto), DefinedCode.VIDEO);
        if (screenService != null) {
            screenService.onVideo(dto.getUrl(), dto.getMode(), dto.getName(),
                    dto.isLoop(), dto.isMuted(), dto.isPauseMusic());
        }
        pushConsoleStatus();
        if (stop) {
            val stopHint = "已通知大屏收起视频" + offlineHint(delivered);
            return RGenerator.resSuccess(stopHint, stopHint);
        }
        val hint = "已推送视频"
                + ("window".equals(videoMode) ? "（窗口播放）" : "（整屏播放）")
                + (dto.isLoop() ? " · 循环" : "")
                + (dto.isMuted() ? " · 静音" : "")
                + (delivered > 0 ? "（" + delivered + " 台大屏）"
                : "：当前没有大屏在线，打开大屏后再点一次即可");
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 推送视频的远程控制：上一片 / 下一片 / 暂停 / 继续 / 停止（docs/08 §2.1 #9，data = {@code {action}}）。
     *
     * <p>与音乐控制同构：管理台视频控制台的走带按钮直达这里，改的是权威状态
     * （{@link ScreenService#onVideoCtrl}），因此各屏（含控制台预览窗）的走带永远一致。
     *
     * @param action prev / next / pause / resume / stop
     */
    @PostMapping("/video-ctrl")
    public ResEntity<String> videoCtrl(@RequestParam String action) {
        val act = action == null ? "" : action.trim().toLowerCase();
        if (!act.matches("prev|next|pause|resume|stop")) {
            return RGenerator.resCustom(-1, "不支持的控制动作：" + act);
        }
        val payload = JsonUtils.newObject();
        payload.put("action", act);
        val delivered = broadcast("视频控制", JsonUtils.toJson(payload), DefinedCode.VIDEO_CTRL);
        if (screenService != null) screenService.onVideoCtrl(act);
        pushConsoleStatus();
        val label = java.util.Map.of("prev", "上一片", "next", "下一片",
                "pause", "暂停", "resume", "继续", "stop", "停止");
        val hint = "已发令：" + label.get(act) + offlineHint(delivered);
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 照片墙自动轮播暂停 / 继续（docs/08 §2.1 #5，data = {@code {action}}）。
     *
     * <p>节拍由「大屏服务」的 {@code tick()} 推进（{@link ScreenService#onPhotoCtrl}）——
     * 这正是「现场大屏与控制台预览窗当前张永远一致」的来源。改造前由各屏本地计时，
     * 两个实例的计时器起点不同、暂停历史不同，当前张会永久错开；<b>不要</b>再往大屏端加计时器。
     *
     * @param action pause / resume / hide / show（hide = 停止并隐藏照片层，show = 重新显示）
     */
    @PostMapping("/photo-ctrl")
    public ResEntity<String> photoCtrl(@RequestParam String action) {
        val act = action == null ? "" : action.trim().toLowerCase();
        if (!act.matches("pause|resume|hide|show")) {
            return RGenerator.resCustom(-1, "不支持的控制动作：" + act);
        }
        val payload = JsonUtils.newObject();
        payload.put("action", act);
        val delivered = broadcast("照片墙控制", JsonUtils.toJson(payload), DefinedCode.PHOTO_CTRL);
        if (screenService != null) screenService.onPhotoCtrl(act);
        pushConsoleStatus();
        val hint = switch (act) {
            case "pause" -> "已暂停自动轮播（手动翻页仍可用）";
            case "hide" -> "已隐藏大屏照片";
            case "show" -> "已恢复显示大屏照片";
            default -> "已恢复自动轮播";
        } + offlineHint(delivered);
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 照片墙手动跳转：让现场大屏立刻翻到第 {@code index} 张（docs/08 §2.1 #6）。
     *
     * <p>与自动翻页走同一条广播通道（{@link DefinedCode#PHOTO_CTRL}，action=jump），
     * 手动跳张不受暂停限制。
     *
     * @param index 目标照片在列表中的位置（0 起，列表按 id 倒序，与 /image/list 一致）
     */
    @PostMapping("/photo-jump")
    public ResEntity<String> photoJump(@RequestParam Integer index) {
        if (index == null || index < 0) return RGenerator.resCustom(-1, "跳转位置不合法");
        val payload = JsonUtils.newObject();
        payload.put("action", "jump");
        payload.put("index", index);
        val delivered = broadcast("照片墙跳转", JsonUtils.toJson(payload), DefinedCode.PHOTO_CTRL);
        if (screenService != null) screenService.onPhotoJump(index);
        pushConsoleStatus();
        val hint = "已跳转到第 " + (index + 1) + " 张" + offlineHint(delivered);
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 恢复观众弹幕开关到配置文件里的初始值（docs/08 §2.1 #7）。
     *
     * <p>「恢复默认」的默认值来源是 {@code site.features.send-bullet}
     * （= {@link ScreenStatusDto#isBulletEnabledDefault()}），状态带与按钮禁用态据此判断。
     * 返回恢复后的开关值。
     */
    @PostMapping("/bullet-reset")
    public ResEntity<Boolean> bulletReset() {
        boolean now = siteRuntimeState.resetBullet(siteConfigProp);
        val delivered = broadcast("弹幕开关", String.valueOf(now), DefinedCode.BULLET_SWITCH);
        pushConsoleStatus();
        return RGenerator.resSuccess(
                (now ? "已恢复为允许弹幕" : "已恢复为静默弹幕") + offlineHint(delivered), now);
    }

    /**
     * 切换观众弹幕开关。同时做两件事：改服务端运行时状态（小程序端经
     * {@code /manage/setting} 立刻读到新值并停止发弹幕），以及广播给大屏
     * （大屏据此暂停/恢复弹幕层，data = "true"/"false"）。
     */
    @PostMapping("/bullet-switch")
    public ResEntity<Boolean> bulletSwitch(@RequestParam Boolean enabled) {
        boolean now = siteRuntimeState.setBulletEnabled(enabled);
        val delivered = broadcast("弹幕开关", String.valueOf(now), DefinedCode.BULLET_SWITCH);
        val res = RGenerator.resSuccess(
                (now ? "已开放观众弹幕" : "已静默观众弹幕") + offlineHint(delivered), now);
        pushConsoleStatus();
        return res;
    }

    /**
     * 向大屏推送一条主持人公告；text 传空表示关闭公告。
     *
     * <p>公告会记进运行态：操作者推完公告之后大屏再刷新/重连，公告依旧在
     * （大屏重连后经 {@code /config/screen-state} 对齐）。
     *
     * @param body docs/06 契约：JSON {"text": "..."}（空串 = 关闭）
     * @param text 兼容主仓库的查询参数形态（body 缺失时使用）
     */
    @PostMapping("/announce")
    public ResEntity<String> announce(@RequestBody(required = false) JsonNode body,
                                      @RequestParam(required = false) String text) {
        String message;
        if (body != null && body.has("text") && !body.get("text").isNull()) {
            message = body.get("text").asText("");
        } else {
            message = text == null ? "" : text;
        }
        message = message.trim();
        siteRuntimeState.setAnnounce(message);
        val delivered = broadcast("主持人公告", message, DefinedCode.ANNOUNCE);
        pushConsoleStatus();
        if (message.isEmpty()) {
            return RGenerator.resSuccess("已关闭公告" + offlineHint(delivered), null);
        }
        return RGenerator.resSuccess("公告已推送" + (delivered > 0
                ? "（" + delivered + " 台大屏）"
                : "：当前没有大屏在线，打开大屏后会自动展示"), null);
    }

    /**
     * 清空大屏上正在飘的弹幕。
     *
     * <p>清屏信号也进权威状态（{@link ScreenService#onClearBullets} 递增 {@code clearSeq}）：
     * 否则刷新 / 重连后大屏会按「还在飘」的旧画面重新滚起来，现场看起来就是「清了又回来了」。
     */
    @PostMapping("/clear-bullet")
    public ResEntity<String> clearBullet() {
        val pair = sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(),
                "清空弹幕", null, DefinedCode.CLEAR_BULLET);
        // 清屏也是「状态」：清屏信号进快照，刷新/重连后不会把已清掉的弹幕又飘回来
        if (screenService != null) screenService.onClearBullets();
        pushConsoleStatus();
        if (pair.getLeft() != 0) return RGenerator.resSuccess("当前没有大屏在线，无需清屏", null);
        return RGenerator.resSuccess("已通知大屏清屏", null);
    }

    /** 让大屏重新拉取图片墙与配置（瞬时命令，不记状态） */
    @PostMapping("/refresh-image")
    public ResEntity<String> refreshImage() {
        val pair = sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(),
                "更新图片", null, DefinedCode.UPDATE_IMG);
        pushConsoleStatus();
        if (pair.getLeft() != 0) {
            return RGenerator.resSuccess("当前没有大屏在线：大屏每次打开都会自动拉取最新照片，无需手动刷新", null);
        }
        return RGenerator.resSuccess("已通知大屏刷新图片墙", null);
    }

    /**
     * 把中奖名单推到大屏展示。
     *
     * <p>docs/06 §4.5 #43 契约：body 为 {@code [{userName,prizeName}]}（可带 avatarUrl），
     * 空数组 = 关闭展示。名单同时记进运行态：开奖往往要重开一次大屏，展示内容不能因此丢。
     *
     * @param winners 大屏展示用的轻量名单（绝不含 openid 之类敏感字段）
     */
    @PostMapping("/show-winners")
    public ResEntity<String> showWinners(@RequestBody(required = false) List<WinnerShowDto> winners) {
        if (winners == null || winners.isEmpty()) {
            siteRuntimeState.setWinners("");
            val delivered = broadcast("关闭中奖名单", "", DefinedCode.SHOW_WINNERS);
            pushConsoleStatus();
            return RGenerator.resSuccess("已关闭大屏中奖名单" + offlineHint(delivered), null);
        }
        val showList = new ArrayList<WinnerShowDto>(winners.size());
        for (val winner : winners) {
            if (winner == null) continue;
            showList.add(new WinnerShowDto()
                    .setUserName(StringUtils.defaultIfBlank(winner.getUserName(), "神秘嘉宾"))
                    .setPrizeName(winner.getPrizeName())
                    .setAvatarUrl(StringUtils.defaultIfBlank(winner.getAvatarUrl(), null)));
        }
        if (showList.isEmpty()) return RGenerator.resCustom(-1, "没有中奖记录可展示");
        val json = JsonUtils.toJson(showList);
        siteRuntimeState.setWinners(json);
        val delivered = broadcast("展示中奖名单", json, DefinedCode.SHOW_WINNERS);
        pushConsoleStatus();
        return RGenerator.resSuccess("已推送 " + showList.size() + " 条中奖记录"
                + (delivered > 0 ? "（" + delivered + " 台大屏）"
                : "：当前没有大屏在线，打开大屏后会自动展示"), null);
    }

    /**
     * 通知所有在线大屏把「现在要用到的资源」缓存进浏览器（docs/08 §8.3 SC3-BE-3）。
     *
     * <p>大屏收到 code 15 后按「大屏专用库 + 当前歌单 + 环节绑定资源」取清单逐条预取 ——
     * <b>幂等</b>：浏览器里已有的自动跳过，只补差额，重复点不会重复下载。大屏一边预取
     * 一边经上行回报进度（{@code code 17} 的 {@code cache} 段），管理台据此显示进度。
     *
     * <p>worktree 无「大屏时钟 / 屏幕侧 UI」在服务端，故这里先把运行态 {@code cacheState}
     * 置为「同步中」占位（{@code caching:true}），让管理台点一下就能立刻看到「同步中」；
     * 随后大屏的真实进度会覆盖它。逻辑参见参考实现 {@code ScreenController#cacheSync}。
     */
    @PostMapping("/cache-sync")
    public ResEntity<String> cacheSync() {
        val delivered = broadcast("缓存大屏资源", null, DefinedCode.CACHE_SYNC);
        // 「同步中」占位：大屏的上行进度会随后覆盖（cached / total / caching）
        val initial = JsonUtils.newObject();
        initial.put("cached", 0);
        initial.put("total", 0);
        initial.put("caching", true);
        initial.put("preview", false);
        initial.put("ts", System.currentTimeMillis());
        siteRuntimeState.setCacheState(JsonUtils.toJson(initial));
        pushConsoleStatus();
        val hint = "已通知大屏开始缓存资源" + offlineHint(delivered) + "；已缓存的会自动跳过，只补差额";
        return RGenerator.resSuccess(hint, hint);
    }

    /**
     * 清理所有大屏的本地资源缓存（docs/08 §8.3 SC3-BE-3，婚礼结束 / 换场地时用）。
     *
     * <p>广播 code 16 给现场大屏，并把运行态里的 {@code cacheState} 清空（状态带回落到
     * 「无缓存进度」）。本机（管理台浏览器）那份缓存是否一起清由管理台前端决定，
     * 这里只负责广播给现场大屏。
     */
    @PostMapping("/cache-clear")
    public ResEntity<String> cacheClear() {
        val delivered = broadcast("清理资源缓存", null, DefinedCode.CACHE_CLEAR);
        siteRuntimeState.setCacheState("");
        pushConsoleStatus();
        val hint = "已通知大屏清理本地缓存" + offlineHint(delivered);
        return RGenerator.resSuccess(hint, hint);
    }

    // ------------------------------------------------------------------
    //  内部工具
    // ------------------------------------------------------------------

    /**
     * 组装大屏状态快照。HTTP {@link #status()} 与 code 20 推送共用
     * {@link ScreenStatusAssembler#assemble}——「推送形状 = HTTP 形状」是结构性保证，
     * 与 {@code CueController} 共用同一出口，杜绝两处字段漂移。
     */
    private ScreenStatusDto buildStatus() {
        return ScreenStatusAssembler.assemble(siteConfigProp, siteRuntimeState,
                sessionManagerUtils, sitePublicConfigService, screenClock,
                screenService == null ? null : screenService.snapshot());
    }

    /**
     * 把最新状态推给管理台观察会话（code 20）。
     *
     * <p>只发 {@link SessionKeys#ADMIN_WATCH}，绝不打扰现场大屏（它们只认 code 1~14/17）；
     * 管理台不在线时 {@code sendMessageToAll} 静默返回失败，无副作用。
     */
    private void pushConsoleStatus() {
        if (screenService != null) {
            // 大屏服务在场：由它「广播权威快照 + 推控制台状态」一并完成，这里是唯一收口点。
            // 每一次控制动作后都播一份快照，各屏（含预览窗）据此渲染，不再依赖逐条指令。
            screenService.publishSnapshot();
            return;
        }
        sessionManagerUtils.sendMessageToAll(SessionKeys.ADMIN_WATCH.name(), "控制台状态",
                JsonUtils.toJson(buildStatus()), DefinedCode.CONSOLE_STATUS);
    }

    /**
     * 广播统一入口。
     *
     * <p>主仓库在这里还有一步「先 wake 再发」（唤醒大屏时钟服务）；
     * worktree 无时钟服务（docs/06 范围裁剪），wake 为空操作，广播语义
     * 以 worktree 的 {@link SessionManagerUtils} 为准。
     *
     * @return 成功投递的大屏台数（0 = 无大屏在线）
     */
    private int broadcast(String msg, String data, DefinedCode code) {
        val pair = sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), msg, data, code);
        return pair.getLeft() == 0 ? countOnlineOrOne() : 0;
    }

    /**
     * 投递成功时的台数说明：worktree 的 {@code sendMessageToAll} 只回成败不回台数，
     * 这里以在线连接数近似（0 台在线时它本就返回失败，不会走到这里）。
     */
    private int countOnlineOrOne() {
        int online = sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name());
        return Math.max(online, 1);
    }

    /** 没有大屏在线时补一句说明，避免操作者对着“成功”提示却看不到任何反应 */
    private String offlineHint(int delivered) {
        return delivered > 0 ? "" : "（当前没有大屏在线，大屏打开后会自动对齐）";
    }
}
