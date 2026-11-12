package vip.maosi.weddingServer.service;

import lombok.val;
import vip.maosi.weddingServer.dto.ScreenLiveStateDto;
import vip.maosi.weddingServer.dto.ScreenSnapshotDto;
import vip.maosi.weddingServer.dto.ScreenStatusDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

/**
 * 大屏状态快照组装器（docs/08 §8.2 SC2-BE-3；三期扩展生命周期与实时快照 SC3-BE-1/2）。
 *
 * <p><b>为什么要有这个类</b>：管理台的状态有<b>两个出口</b>——HTTP {@code GET /screen/status}
 * 与 WS {@code code 20}（CONSOLE_STATUS）推送。二期新增的指令（video / video-ctrl / cue.*）
 * 执行后也要触发 code 20，而它们的控制器（{@link vip.maosi.weddingServer.controller.ScreenController}、
 * {@link vip.maosi.weddingServer.controller.CueController}）各自持有 collabrator。
 * 若两个出口各写一遍组装逻辑，字段迟早漂移（历史上踩过「HTTP 有、推送没有」）。
 *
 * <p>因此把组装收敛到本类的<b>一个静态方法</b>：谁都能调，不需要注入新 Bean，
 * 也就不会破坏既有单测的反射注入缝（standalone MockMvc 直接 new 控制器 + setField）。
 * 这样「推送形状 = HTTP 形状」是<b>结构性保证</b>，不是靠两处人工比对。
 *
 * <p><b>三期扩展</b>：状态带要显示真实 {@code lifecycle}
 * （{@link ScreenClockService}），{@code photoIndex} 由大屏上行 code 9 驱动；
 * 另新增 {@link #liveState} 组装供 1 秒轻量轮询用（与 {@code status} 的瞬态字段同源）。
 *
 * @author Alex（工程师，SC2-BE-3 / SC3-BE-1/2）
 */
public final class ScreenStatusAssembler {

    private ScreenStatusAssembler() {
        // 工具类，禁止实例化
    }

    /**
     * 组装大屏状态快照。返回值同时用于 HTTP {@code GET /screen/status} 与 code 20 推送的 data。
     *
     * @param siteConfigProp           站点配置（弹幕默认值）
     * @param siteRuntimeState         运行态（弹幕开关 / 公告 / 中奖 / 照片进度 / 缓存进度）
     * @param sessionManagerUtils      会话管理（在线台数）
     * @param sitePublicConfigService  生效公开配置（活动 code、大屏密码是否已设）
     * @param screenClock              控制器生命周期（三期）；可为 {@code null}
     *                                 （单测 / 未装配场景 → 回落静态 {@code ACTIVE}，与一期一致）
     * @return 与两处出口完全同形状的状态快照
     */
    public static ScreenStatusDto assemble(SiteConfigProp siteConfigProp,
                                           SiteRuntimeState siteRuntimeState,
                                           SessionManagerUtils sessionManagerUtils,
                                           SitePublicConfigService sitePublicConfigService,
                                           ScreenClockService screenClock) {
        return assemble(siteConfigProp, siteRuntimeState, sessionManagerUtils,
                sitePublicConfigService, screenClock, null);
    }

    /**
     * 组装大屏状态快照（<b>权威版本</b>）：{@code photoIndex} / {@code cacheState} 一律以
     * {@link ScreenSnapshotDto} 为准——那是「大屏服务」持有的唯一权威状态，
     * 而不再取自「最后一个上报的大屏」（多屏时会代表错的那块屏，且现场没开大屏就没有值）。
     *
     * @param snapshot 权威快照；传 {@code null} 时回落到旧的「取运行态」行为
     *                 （供既有单测与未接入大屏服务的场景使用）
     */
    public static ScreenStatusDto assemble(SiteConfigProp siteConfigProp,
                                           SiteRuntimeState siteRuntimeState,
                                           SessionManagerUtils sessionManagerUtils,
                                           SitePublicConfigService sitePublicConfigService,
                                           ScreenClockService screenClock,
                                           ScreenSnapshotDto snapshot) {
        val config = sitePublicConfigService.effective();
        return new ScreenStatusDto()
                .setOnline(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name()))
                // 预览窗连接数（管理台「大屏实时预览」iframe，role=preview）：单独会话键，
                // 只计入 previews、不计入 online（预览窗是本机镜像，不是现场大屏）。
                .setPreviews(sessionManagerUtils.onlineCount(SessionKeys.SCREEN_PREVIEW.name()))
                .setBulletEnabled(siteRuntimeState.isBulletEnabled())
                .setBulletEnabledDefault(siteConfigProp.getFeatures().isSendBullet())
                // 摇一摇给的是「站点开关 ∧ 现场开关」的合取值（见 ScreenStatusDto 注释）；
                // 默认值取生效配置而不是 yaml：features.shakeGame 在管理台能改，
                // 用 yaml 原值会让「恢复默认」把管理者关掉的玩法又打开。
                .setShakeEnabled(config.getFeatures().isShakeGame() && siteRuntimeState.isShakeEnabled())
                .setShakeEnabledDefault(config.getFeatures().isShakeGame())
                // 开轮模式（自动循环 / 司仪手动）是运行态的事，与「能不能摇」无关，单独下发
                .setShakeManual(siteRuntimeState.isShakeManual())
                // 三款小游戏同样给合取值（站点 ∧ 现场），控制台据此显示开关态与按钮可用性
                .setQuizEnabled(config.getFeatures().isQuizGame() && siteRuntimeState.isQuizEnabled())
                .setCatchEnabled(config.getFeatures().isCatchGame() && siteRuntimeState.isCatchEnabled())
                .setVoteEnabled(config.getFeatures().isVoteGame() && siteRuntimeState.isVoteEnabled())
                .setActivityCode(config.getActivityCode())
                .setAnnounce(siteRuntimeState.getAnnounce())
                .setWinnersShowing(siteRuntimeState.isWinnersShowing())
                .setScreenPasswordSet(config.getScreen().isPasswordRequired())
                .setWsPath("/ws/weddingShow")
                // 三期：真实生命周期（ACTIVE/IDLE/FROZEN）。未装配时钟时回落 ACTIVE，
                // 保证一期 standalone 单测（未注时钟）仍看到「恒 ACTIVE」的旧契约。
                .setLifecycle(screenClock == null ? ScreenClockService.ACTIVE : screenClock.currentLifecycle())
                .setPhotoIndex(snapshot == null
                        ? photoIndexOf(siteRuntimeState)
                        : snapshot.getPhoto().getIndex())
                .setCacheState(cacheStateOf(siteRuntimeState, snapshot));
    }

    /** 缓存进度：优先取权威快照（大屏服务持有），无进度时回落运行态里可能存在的「同步中」占位。 */
    private static String cacheStateOf(SiteRuntimeState siteRuntimeState, ScreenSnapshotDto snapshot) {
        if (snapshot == null) return siteRuntimeState.getCacheState();
        val cache = snapshot.getCache();
        if (cache == null || cache.isEmpty()) return siteRuntimeState.getCacheState();
        return JsonUtils.toJson(cache);
    }

    /**
     * 组装「大屏正在播放」实时快照（docs/08 §8.3 SC3-BE-2），供
     * {@code GET /admin/api/screen/live-state} 的 1 秒轻量轮询。
     *
     * <p>与 {@link #assemble} 共用同一份运行态，因此 {@code screenProgress} / {@code photoIndex} /
     * {@code lifecycle} 与 {@code status} 严格同源同值，不会出现「两处各一个真相」。
     *
     * @param siteRuntimeState 运行态（三个瞬态 JSON + 缓存进度）
     * @param screenClock      生命周期（可空 → ACTIVE）
     */
    public static ScreenLiveStateDto liveState(SiteRuntimeState siteRuntimeState,
                                               ScreenClockService screenClock) {
        return liveState(siteRuntimeState, screenClock, null);
    }

    /**
     * 组装「大屏正在播放」实时快照（<b>权威版本</b>）。
     *
     * <p>改造要点：音乐 / 视频 / 照片进度一律由 {@link ScreenSnapshotDto} <b>现算</b>，
     * 而不是回放「最后一个上报的大屏」那份原样 JSON。区别在于：
     * <ul>
     *   <li>多块屏时不会「谁最后说话就代表谁」；</li>
     *   <li>现场一块屏都没开时，进度依然存在（服务端自己有时间轴）；</li>
     *   <li>除了算好的 {@code current}，还额外给出 {@code position/positionedAt}，
     *       控制台可据此本地插值，进度条每帧都顺滑，不必等下一次推送。</li>
     * </ul>
     *
     * @param snapshot 权威快照；传 {@code null} 时回落到旧的「读运行态上报」行为
     */
    public static ScreenLiveStateDto liveState(SiteRuntimeState siteRuntimeState,
                                               ScreenClockService screenClock,
                                               ScreenSnapshotDto snapshot) {
        val lifecycle = screenClock == null ? ScreenClockService.ACTIVE : screenClock.currentLifecycle();
        if (snapshot == null) {
            return new ScreenLiveStateDto()
                    .setScreenMusicState(siteRuntimeState.getScreenMusicState())
                    .setScreenVideoState(siteRuntimeState.getScreenVideoState())
                    .setScreenProgress(siteRuntimeState.getScreenProgress())
                    .setPhotoIndex(photoIndexOf(siteRuntimeState))
                    .setLifecycle(lifecycle);
        }
        return new ScreenLiveStateDto()
                .setScreenMusicState(mediaStateJson(
                        snapshot.getMusic().getUrl(), snapshot.getMusic().getName(),
                        snapshot.getMusic().isPlaying(), snapshot.getMusic().isStopped(),
                        snapshot.getMusic().getPosition(), snapshot.getMusic().getPositionedAt(),
                        snapshot.getMusic().getDuration()))
                .setScreenVideoState(mediaStateJson(
                        snapshot.getVideo().isVisible() ? snapshot.getVideo().getUrl() : "",
                        snapshot.getVideo().getName(),
                        snapshot.getVideo().isPlaying(), false,
                        snapshot.getVideo().getPosition(), snapshot.getVideo().getPositionedAt(),
                        snapshot.getVideo().getDuration()))
                .setScreenProgress(snapshot.getPhoto() == null ? "" : JsonUtils.toJson(snapshot.getPhoto()))
                .setPhotoIndex(snapshot.getPhoto().getIndex())
                .setLifecycle(lifecycle);
    }

    /**
     * 把权威媒体状态编成控制台认识的那条 JSON。
     *
     * <p>形如 {@code {url,name,playing,stopped,current,duration,position,positionedAt,ts}}——
     * 既保留了旧字段（{@code current/duration/playing}，旧解析照常可用），
     * 又多了 {@code position/positionedAt} 供控制台本地推算。
     */
    private static String mediaStateJson(String url, String name, boolean playing, boolean stopped,
                                         double position, long positionedAt, double duration) {
        val now = System.currentTimeMillis();
        val raw = playing && positionedAt > 0
                ? position + (now - positionedAt) / 1000.0
                : position;
        /*
         * 播放头不得超过总时长。
         *
         * <p>播完之后到「切歌广播」之间，服务端的时间轴还在按秒往前走（它不知道客户端已经停了），
         * 于是控制台上会出现「04:12 / 03:45」这种当前值比总时长还大的读数——
         * 滑块被 `<input type=range>` 自己钳在右端，但旁边的文字照实显示，看着像坏了。
         * 这里在源头钳住：时长已知就取 min，未知（0）时保持原值，不瞎猜。
         */
        val current = duration > 0 ? Math.min(raw, duration) : raw;
        val node = JsonUtils.newObject();
        node.put("url", url == null ? "" : url);
        node.put("name", name == null ? "" : name);
        node.put("playing", playing);
        node.put("stopped", stopped);
        node.put("current", Math.round(Math.max(0, current) * 10) / 10.0);
        node.put("duration", duration);
        node.put("position", position);
        node.put("positionedAt", positionedAt);
        node.put("ts", now);
        return JsonUtils.toJson(node);
    }

    /**
     * 照片墙当前停在第几张（0 起）。进度由大屏上行 code 9 写入运行态
     * （{@code SiteRuntimeState.Live.screenProgress}）；没有上报时返回 {@code -1}。
     */
    static int photoIndexOf(SiteRuntimeState siteRuntimeState) {
        val raw = siteRuntimeState.getScreenProgress();
        if (raw == null || raw.isBlank()) return -1;
        val node = JsonUtils.readTree(raw);
        return node == null ? -1 : node.path("index").asInt(-1);
    }
}
