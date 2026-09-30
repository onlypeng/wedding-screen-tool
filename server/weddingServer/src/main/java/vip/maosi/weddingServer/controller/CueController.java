package vip.maosi.weddingServer.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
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
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.ScreenClockService;
import vip.maosi.weddingServer.service.ScreenStatusAssembler;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 环节台（docs/08 §2.2，SC2-BE-2）：婚庆现场流程（迎宾 / 新郎上台 / 新娘入场 / …）的一键控制。
 *
 * <p>每个环节绑定四件事：<b>环节音乐</b>（从曲库选）、<b>展示媒体</b>（图片组或视频）、
 * <b>环节公告</b>、<b>弹幕策略</b>。点击环节 = 一次广播完成全部切换 —— 广播包里只带
 * {@code {cueId, action}}，绑定内容从 {@code /config/public} 的 {@code cue} 段按 id 展开执行，
 * 天然原子、无乱序。
 *
 * <p><b>服务端强制</b>的部分：公告与弹幕开关是运行态（{@link SiteRuntimeState}），
 * 切环节时由这里直接改掉并各自广播 —— 弹幕开关如果只靠大屏本地切换，宾客端照样能发
 * （开关在服务端拒收才算数）。
 *
 * <p><b>快照回落</b>：切入第一个环节前把当时的公告 / 弹幕 / 背景 / 音乐意图记成快照
 * （{@link SiteRuntimeState#setCueRestore}，落库 v2 意图），「结束环节」时恢复 ——
 * 歌单的恢复由大屏本地完成（音乐播放器状态在浏览器里）。
 *
 * <p><b>持久化</b>：{@code cue/save} 写 {@code site_setting.public.cue} 覆盖值（数组整体替换）；
 * {@code cue/start|stop} 的激活态写运行态（{@link SiteRuntimeState#setCueActive}）——两者都落库，
 * <b>重启后端后环节编排与激活态仍在</b>（SC2-BE-2 硬验收）。
 *
 * <p><b>code 20</b>：每个写指令后经 {@link ScreenStatusAssembler} 向管理台（ADMIN_WATCH）
 * 推一份与 {@code GET /screen/status} 完全同形状的状态（SC2-BE-3）。
 *
 * <p>前缀挂在 {@code /admin/api} 下，自动被 {@code JwtAuthFilter} 的 ADMIN 规则保护。
 *
 * @author Alex（工程师，SC2-BE-2/3）
 */
@RestController
@RequestMapping("/admin/api/cue")
public class CueController {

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
    /**
     * 控制器生命周期（三期 SC3-BE-1）：环节台触发的 code 20 也要带真实 lifecycle，
     * 与 {@code ScreenController} 共用同一组装器出口。{@code required=false} 便于单测。
     */
    @Autowired(required = false)
    ScreenClockService screenClock;

    /** 环节项里由服务端派生、不允许落库的字段（否则换曲 / 删曲后留脏地址） */
    private static final List<String> DERIVED_CUE_FIELDS = List.of("musicUrl", "musicName");

    /** 环节配置（含已解析的音乐地址）与当前激活的环节 id */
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
     * （激活态记的是 id，绑定内容下次广播时才用到）。派生字段（musicUrl / musicName）
     * 保存前剔除，由服务端在拼装层按 musicId 现解析。
     */
    @PostMapping(value = "/save", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResEntity<Map<String, Object>> save(@RequestBody JsonNode body) {
        val cueNode = body.path("cue");
        if (!cueNode.isObject()) return RGenerator.resCustom(-1, "缺少 cue 数据");
        // 派生的音乐地址不入库：musicUrl / musicName 是服务端按 musicId 现解析的，
        // 存进库只会在换曲、删曲之后变成脏数据（播放地址已失效，库里还留着旧的）。
        // 注意 musicAction 属于用户数据，必须原样保留。
        for (val raw : cueNode.path("list")) {
            if (raw instanceof ObjectNode) {
                ((ObjectNode) raw).remove(DERIVED_CUE_FIELDS);
            }
        }
        val clean = JsonUtils.newObject();
        clean.set("list", cueNode.path("list"));
        siteSettingService.savePatch(JsonUtils.toJson(Map.of("cue", (Object) clean)));
        // 保存即广播「配置有变」（code 2，大屏通用信号）：大屏的环节配置只在打开/重连时
        // 拉一次，编辑环节后不刷新页面就点切入，用的还是旧绑定 —— 现场表现就是「改了不生效」。
        // 广播后各屏重拉 cue 段，下一次切入必然是新编排（进行中的环节不受影响，不会中途变脸）。
        int delivered = broadcast("环节编排更新", null, DefinedCode.UPDATE_IMG);
        pushConsoleStatus();
        return RGenerator.resSuccess("编排已保存" + (delivered > 0
                ? "，" + delivered + " 台大屏已同步"
                : "（当前没有大屏在线，打开后自动用最新编排）"), list().getData());
    }

    /**
     * 切入环节（docs/08 §2.2 #14）：记空闲快照 → 改公告 / 弹幕 → 广播 CUE start（code 8）。
     *
     * @param id 环节 id；{@code ceremony} 为虚似环节（仪式模式）
     */
    @PostMapping("/start")
    public ResEntity<String> start(@RequestParam String id) {
        // 仪式模式（虚拟环节）：按 cue.ceremony 的设置做「环境动作」——
        // 公告 / 弹幕静默 / 音乐暂停 / 背景切换，不动展示媒体、不广播 CUE。
        // 快照回落与普通环节完全一致，「结束环节」即恢复原状。
        if ("ceremony".equals(id)) {
            val prev = siteRuntimeState.getCueActive();
            if ("ceremony".equals(prev)) {
                val h = "仪式模式已在进行中";
                return RGenerator.resSuccess(h, h);
            }
            if (StringUtils.isNotBlank(prev)) {
                restoreSnapshot();
            } else {
                siteRuntimeState.setCueRestore(JsonUtils.toJson(idleSnapshot()));
            }
            val cfg = ceremonyCfg();
            val done = new ArrayList<String>();
            int delivered = 0;
            if (cfg.isSilenceBullet() && siteRuntimeState.isBulletEnabled()) {
                siteRuntimeState.setBulletEnabled(false);
                delivered += broadcast("弹幕开关", "false", DefinedCode.BULLET_SWITCH);
                done.add("弹幕已静默");
            }
            if (StringUtils.isNotBlank(cfg.getAnnounce())) {
                siteRuntimeState.setAnnounce(cfg.getAnnounce().trim());
                broadcast("主持人公告", cfg.getAnnounce().trim(), DefinedCode.ANNOUNCE);
                done.add("公告已推送");
            }
            if ("pause".equals(cfg.getMusicAction()) && isScreenMusicPlaying()) {
                broadcast("仪式模式", JsonUtils.toJson(Map.of("action", "pause")), DefinedCode.MUSIC_CTRL);
                done.add("音乐已暂停");
            }
            if (StringUtils.isNotBlank(cfg.getBackground())) {
                applyBackground(cfg.getBackground().trim());
                done.add("背景已切换");
            }
            siteRuntimeState.setCueActive(id);
            pushConsoleStatus();
            val ceremonyHint = "仪式模式已开启："
                    + (done.isEmpty() ? "按设置执行（当前各项均为不干预）" : String.join(" · ", done))
                    + offlineHint(delivered);
            return RGenerator.resSuccess(ceremonyHint, ceremonyHint);
        }

        val cue = sitePublicConfigService.effective().getCue();
        val item = cue == null || cue.getList() == null ? null
                : cue.getList().stream().filter(c -> id.equals(c.getId())).findFirst().orElse(null);
        if (item == null) return RGenerator.resCustom(-1, "环节不存在，请先在「环节编排」里配置");

        val previous = siteRuntimeState.getCueActive();
        if (id.equals(previous)) {
            val sameHint = "已在环节「" + safeName(item) + "」中";
            return RGenerator.resSuccess(sameHint, sameHint);
        }
        // 从一个环节直接切另一个环节：先恢复上一个的环境，再为这个环节记新快照
        if (StringUtils.isNotBlank(previous)) {
            restoreSnapshot();
        } else {
            // 快照只记「空闲态」：从 A 切到 B 再结束，应该回到空闲而不是 A 的环境
            siteRuntimeState.setCueRestore(JsonUtils.toJson(idleSnapshot()));
        }

        // 公告：绑定了就推（空绑定不动当前公告）
        if (StringUtils.isNotBlank(item.getAnnounce())) {
            siteRuntimeState.setAnnounce(item.getAnnounce().trim());
            broadcast("主持人公告", item.getAnnounce().trim(), DefinedCode.ANNOUNCE);
        }
        // 弹幕：服务端强制（宾客端拒收才算数）
        if (!item.isKeepBullet() && siteRuntimeState.isBulletEnabled()) {
            siteRuntimeState.setBulletEnabled(false);
            broadcast("弹幕开关", "false", DefinedCode.BULLET_SWITCH);
        }
        siteRuntimeState.setCueActive(id);
        val delivered = broadcast("切入环节",
                JsonUtils.toJson(Map.of("cueId", id, "action", "start")), DefinedCode.CUE);
        pushConsoleStatus();
        val startHint = "已切入「" + safeName(item) + "」"
                + (StringUtils.isBlank(item.getMusicUrl()) ? "" : " · 环节音乐已切换")
                + offlineHint(delivered);
        return RGenerator.resSuccess(startHint, startHint);
    }

    /**
     * 结束环节（docs/08 §2.2 #15）：先从快照拼「还原载荷」→ 恢复公告 / 弹幕 → 广播 CUE stop（code 8，带 restore）。
     *
     * <p>restore 里带背景样式与音乐意图：各大屏收到**同一个**包幂等应用，多屏终态一致。
     * 快照缺失（旧数据 / 服务重启）时退化为当前配置 + 实时上报，行为不劣于不带载荷的旧版。
     */
    @PostMapping("/stop")
    public ResEntity<String> stop() {
        val active = siteRuntimeState.getCueActive();
        if (StringUtils.isBlank(active)) {
            val noCue = "当前没有进行中的环节";
            return RGenerator.resSuccess(noCue, noCue);
        }
        // restoreSnapshot() 会清掉 cueRestore，载荷必须先拼
        val restore = JsonUtils.newObject();
        val raw = siteRuntimeState.getCueRestore();
        val snap = StringUtils.isBlank(raw) ? null : JsonUtils.readTree(raw);
        restore.put("backgroundStyle",
                snap != null && snap.has("backgroundStyle")
                        ? snap.path("backgroundStyle").asText(configuredBackground())
                        : configuredBackground());
        restore.put("musicIntent",
                snap != null && snap.has("musicIntent")
                        ? snap.path("musicIntent").asBoolean(false)
                        : isScreenMusicPlaying());
        if ("ceremony".equals(active)) {
            // 仪式回落：切入时若换过背景（快照样式 ≠ 当前生效样式），把快照样式写回配置；
            // 音乐若按设置暂停过、且快照记录了「切入时正在放」，自动续播。
            String prevBg = snap == null ? "" : snap.path("backgroundStyle").asText("");
            if (StringUtils.isNotBlank(prevBg) && !prevBg.equals(configuredBackground())) {
                applyBackground(prevBg);
            }
            if (snap != null && snap.path("musicIntent").asBoolean(false)
                    && "pause".equals(ceremonyCfg().getMusicAction())) {
                broadcast("仪式结束", JsonUtils.toJson(Map.of("action", "resume")), DefinedCode.MUSIC_CTRL);
            }
            restoreSnapshot();
            pushConsoleStatus();
            val ceremonyEnd = "仪式模式已结束，弹幕 / 公告 / 背景 / 音乐已按快照恢复原状";
            return RGenerator.resSuccess(ceremonyEnd, ceremonyEnd);
        }
        restoreSnapshot();
        val payload = JsonUtils.newObject();
        payload.put("cueId", active);
        payload.put("action", "stop");
        payload.set("restore", restore);
        val delivered = broadcast("结束环节", JsonUtils.toJson(payload), DefinedCode.CUE);
        pushConsoleStatus();
        val stopHint = "已结束环节，公告/弹幕/音乐/背景已回落" + offlineHint(delivered);
        return RGenerator.resSuccess(stopHint, stopHint);
    }

    // ------------------------------------------------------------------
    //  内部工具
    // ------------------------------------------------------------------

    /**
     * 空闲态快照：公告 / 弹幕（原有）+ 背景样式 + 音乐意图。
     *
     * <p>背景样式与音乐意图让「结束环节」的还原载荷完整 —— 各大屏收到同一个 restore 包
     * 幂等应用，多屏终态一致；否则音乐快照只存在于先切入那一刻就在线的大屏浏览器里，
     * 环节中途才打开的屏没有快照，收场后状态各不相同。
     */
    private ObjectNode idleSnapshot() {
        val snapshot = JsonUtils.newObject();
        snapshot.put("announce", siteRuntimeState.getAnnounce());
        snapshot.put("bulletEnabled", siteRuntimeState.isBulletEnabled());
        snapshot.put("backgroundStyle", configuredBackground());
        snapshot.put("musicIntent", isScreenMusicPlaying());
        return snapshot;
    }

    /** 后台配置的背景样式（空值兜底 stars，与大屏端兜底一致） */
    private String configuredBackground() {
        val screen = sitePublicConfigService.effective().getScreen();
        return screen == null || StringUtils.isBlank(screen.getBackground())
                ? "stars" : screen.getBackground();
    }

    /** 大屏音乐是否在放（各屏每 2 秒经 WS 上报，这里取最近一次报告的意图） */
    private boolean isScreenMusicPlaying() {
        val raw = siteRuntimeState.getScreenMusicState();
        if (StringUtils.isBlank(raw)) return false;
        val node = JsonUtils.readTree(raw);
        return node != null && node.path("playing").asBoolean(false);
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

    /** 恢复环节前的公告与弹幕快照（没有快照就不动），并清空激活态与快照 */
    private void restoreSnapshot() {
        val raw = siteRuntimeState.getCueRestore();
        if (StringUtils.isNotBlank(raw)) {
            val node = JsonUtils.readTree(raw);
            if (node != null) {
                val prevAnnounce = node.path("announce").asText("");
                if (!prevAnnounce.equals(siteRuntimeState.getAnnounce())) {
                    siteRuntimeState.setAnnounce(prevAnnounce);
                    broadcast("主持人公告", prevAnnounce, DefinedCode.ANNOUNCE);
                }
                val prevBullet = node.path("bulletEnabled").asBoolean(true);
                if (prevBullet != siteRuntimeState.isBulletEnabled()) {
                    siteRuntimeState.setBulletEnabled(prevBullet);
                    broadcast("弹幕开关", String.valueOf(prevBullet), DefinedCode.BULLET_SWITCH);
                }
            }
        }
        siteRuntimeState.setCueRestore("");
        siteRuntimeState.setCueActive("");
    }

    private static String safeName(PublicConfigDto.Cue.Item item) {
        return StringUtils.defaultIfBlank(item.getName(), item.getId());
    }

    /**
     * 广播统一入口（服务端 → 大屏）。worktree 无大屏时钟服务（docs/06 范围裁剪），
     * 唤醒为空操作；广播语义以 worktree 的 {@link SessionManagerUtils} 为准。
     *
     * @return 成功投递的大屏台数（0 = 无大屏在线）
     */
    private int broadcast(String msg, String data, DefinedCode code) {
        val pair = sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), msg, data, code);
        return pair.getLeft() == 0 ? Math.max(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name()), 1) : 0;
    }

    /**
     * 把最新状态推给管理台观察会话（code 20），data 与 {@code GET /screen/status} 同源同形状
     * （共用 {@link ScreenStatusAssembler}）。只发 ADMIN_WATCH，绝不打扰现场大屏。
     */
    private void pushConsoleStatus() {
        sessionManagerUtils.sendMessageToAll(SessionKeys.ADMIN_WATCH.name(), "控制台状态",
                JsonUtils.toJson(ScreenStatusAssembler.assemble(
                        siteConfigProp, siteRuntimeState, sessionManagerUtils, sitePublicConfigService, screenClock)),
                DefinedCode.CONSOLE_STATUS);
    }

    /** 没有大屏在线时补一句说明，避免操作者对着“成功”提示却看不到任何反应 */
    private String offlineHint(int delivered) {
        return delivered > 0 ? "" : "（当前没有大屏在线，打开后会自动对齐）";
    }
}
