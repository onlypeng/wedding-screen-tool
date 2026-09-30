package vip.maosi.weddingServer.service;

import lombok.val;
import vip.maosi.weddingServer.dto.ScreenLiveStateDto;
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
        val config = sitePublicConfigService.effective();
        return new ScreenStatusDto()
                .setOnline(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name()))
                // 预览窗连接数（管理台「大屏实时预览」iframe，role=preview）：单独会话键，
                // 只计入 previews、不计入 online（预览窗是本机镜像，不是现场大屏）。
                .setPreviews(sessionManagerUtils.onlineCount(SessionKeys.SCREEN_PREVIEW.name()))
                .setBulletEnabled(siteRuntimeState.isBulletEnabled())
                .setBulletEnabledDefault(siteConfigProp.getFeatures().isSendBullet())
                .setActivityCode(config.getActivityCode())
                .setAnnounce(siteRuntimeState.getAnnounce())
                .setWinnersShowing(siteRuntimeState.isWinnersShowing())
                .setScreenPasswordSet(config.getScreen().isPasswordRequired())
                .setWsPath("/ws/weddingShow")
                // 三期：真实生命周期（ACTIVE/IDLE/FROZEN）。未装配时钟时回落 ACTIVE，
                // 保证一期 standalone 单测（未注时钟）仍看到「恒 ACTIVE」的旧契约。
                .setLifecycle(screenClock == null ? ScreenClockService.ACTIVE : screenClock.currentLifecycle())
                .setPhotoIndex(photoIndexOf(siteRuntimeState))
                .setCacheState(siteRuntimeState.getCacheState());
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
        return new ScreenLiveStateDto()
                .setScreenMusicState(siteRuntimeState.getScreenMusicState())
                .setScreenVideoState(siteRuntimeState.getScreenVideoState())
                .setScreenProgress(siteRuntimeState.getScreenProgress())
                .setPhotoIndex(photoIndexOf(siteRuntimeState))
                .setLifecycle(screenClock == null ? ScreenClockService.ACTIVE : screenClock.currentLifecycle());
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
