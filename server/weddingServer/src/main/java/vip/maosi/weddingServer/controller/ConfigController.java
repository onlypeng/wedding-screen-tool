package vip.maosi.weddingServer.controller;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.dto.ScreenStateDto;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.ScreenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.util.JsonUtils;

/**
 * 前端运行时配置下发（docs/06 §4.3，4 端点，全部公开）。
 *
 * <p>邀请函与大屏原本把坐标、百度 AK、地点文案、照片、活动 code 写死在页面里，
 * 换一场婚礼要改多处源码并重新构建。现在统一由后端下发：页面启动时调一次
 * {@code GET /config/public}，配置改动无需重新打包前端；管理台保存的覆盖值会在
 * 下发前深合并到 yaml 默认值之上（拼装见 {@link SitePublicConfigService}）。
 *
 * <p>大屏另外调 {@code GET /config/screen-state} 拿「正在展示什么」——公告、
 * 弹幕开关、中奖名单都是现场随时改的运行态，大屏每次连上通道都对齐一次。
 *
 * <p>这里只返回可公开字段，管理密码与大屏密码等敏感项一律不下发。
 *
 * @author Alex（工程师，移植）
 */
@RestController
@RequestMapping("/config")
public class ConfigController {

    @Autowired
    SiteRuntimeState siteRuntimeState;
    @Autowired
    SitePublicConfigService sitePublicConfigService;
    /**
     * 大屏服务：{@code /config/screen-state} 要把它的权威快照一并下发，
     * 大屏据此在进页 / 重连后一次性对齐全部动态状态。
     * {@code required=false}：standalone 单测不装配 Spring，为空时该字段留空（不影响既有断言）。
     */
    @Autowired(required = false)
    ScreenService screenService;

    /** 站点公开配置：文案、地图、分享、功能开关、邀请函与模板设置 */
    @GetMapping("/public")
    public ResEntity<PublicConfigDto> publicConfig() {
        return RGenerator.resSuccess(sitePublicConfigService.effective());
    }

    /**
     * 同一份配置，但以「可直接被 script 标签加载」的 JS 形式返回
     * {@code window.__SITE__={...};}。
     *
     * <p>存在的唯一理由，是百度地图 JS API 的加载方式：它的主脚本内部用
     * {@code document.write} 去加载真正的实现脚本，而浏览器会拦截页面解析完成后
     * 由异步脚本触发的跨域 document.write。要让它工作，必须在 HTML 解析阶段就把
     * 主脚本写进文档，而这要求 AK 在那个时刻已经拿到——所以邀请函用
     * {@code <script src="/config/public.js">}（同步、阻塞解析）拿配置。
     *
     * <p>不缓存：配置随时可能在管理台改掉，抢一个过期副本会让「改了不生效」重现。
     */
    @GetMapping(value = "/public.js", produces = "application/javascript;charset=UTF-8")
    public ResponseEntity<String> publicConfigJs() {
        val json = JsonUtils.toJson(sitePublicConfigService.effective());
        // 配置里带着管理台填的文案，万一出现 </script> 会把页面从这里截断
        val safe = json == null || json.isBlank() ? "{}" : json.replace("</", "<\\/");
        return ResponseEntity.ok()
                .contentType(MediaType.valueOf("application/javascript;charset=UTF-8"))
                .cacheControl(CacheControl.noCache())
                .body("window.__SITE__=" + safe + ";");
    }

    /**
     * 大屏密码验证（公开接口）。
     *
     * <p>配置了 {@code site.screen.password}（SITE_SCREEN_PASSWORD）时，大屏页面
     * 启动会先拿这一关。几个刻意的取舍：
     * <ul>
     *     <li>挂在本控制器下（/config 前缀）—— /config 已在代理清单里，无需四处加路径；</li>
     *     <li>比对失败不区分「没配密码」与「密码错误」，避免探测；</li>
     *     <li>密码本身绝不下发；公开配置里只有派生的 passwordRequired 布尔值。</li>
     * </ul>
     *
     * @param body JSON：{"password": "..."}
     */
    @PostMapping("/screen-verify")
    public ResEntity<Boolean> screenVerify(@RequestBody(required = false) JsonNode body) {
        // 取值走「yaml → 管理台覆盖」，密码在后台就能改，不必改配置文件重启
        val expected = sitePublicConfigService.screenPassword();
        // 没配密码 = 门是开的
        if (expected == null || expected.isBlank()) {
            return RGenerator.resSuccess(true);
        }
        val given = body == null || body.get("password") == null
                ? "" : body.get("password").asText("");
        // 两侧 trim：环境变量常见 Windows CRLF / 首尾空格，别让它变成「密码永远不对」
        return RGenerator.resSuccess(expected.trim().equals(given.trim()));
    }

    /**
     * 大屏要同步的展示状态。大屏每次与后端建立通道（首次打开、断线重连、页面刷新）
     * 后都会调一次，用服务端状态覆盖本地状态。
     */
    @GetMapping("/screen-state")
    public ResEntity<ScreenStateDto> screenState() {
        val config = sitePublicConfigService.effective();
        val dto = new ScreenStateDto()
                .setBulletEnabled(siteRuntimeState.isBulletEnabled())
                .setAnnounce(siteRuntimeState.getAnnounce())
                .setWinners(siteRuntimeState.getWinners())
                .setWinnersShowing(siteRuntimeState.isWinnersShowing())
                .setActivityCode(config.getActivityCode())
                .setScreenPasswordSet(config.getScreen().isPasswordRequired())
                .setTemplate(config.getScreen().getTemplate())
                .setEffect(config.getScreen().getEffect())
                .setFit(config.getScreen().getFit())
                .setMusicUrl(config.getScreen().getMusicUrl())
                .setMusicVolume(config.getScreen().getMusicVolume())
                .setAnnouncePosition(config.getScreen().getAnnouncePosition())
                // docs/08 §2.5：大屏重连拉齐所需的一期新字段（与 /config/public 同源，均取生效配置）
                .setBackground(config.getScreen().getBackground())
                .setBackgroundColor(config.getScreen().getBackgroundColor())
                .setMusicMode(config.getScreen().getMusicMode())
                .setMasterMute(config.getScreen().isMasterMute())
                .setMusicPlaylist(config.getScreen().getMusicPlaylist())
                .setTransitionMs(config.getScreen().getTransitionMs())
                // 权威动态状态（照片第几张 / 音乐播到哪 / 视频在不在播 / 环节与覆盖层）。
                // 散字段（template/background/…）是配置，快照是「现在应有的画面」，
                // 两者分开正是为了让配置链一行都不用改。
                .setSnapshot(screenService == null ? null : screenService.snapshotJson());
        return RGenerator.resSuccess(dto);
    }
}
