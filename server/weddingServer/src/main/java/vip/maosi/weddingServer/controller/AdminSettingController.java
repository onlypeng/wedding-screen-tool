package vip.maosi.weddingServer.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.AdminSiteSettingDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.Set;

/**
 * 管理台「站点设置」接口（docs/06 §4.2，3 端点）。
 *
 * <p>邀请函上的照片、音乐、地址、模板，以及大屏的布局模板与切换动画，都在这里改。
 * 保存的是「覆盖值」而不是 yaml —— 见 {@link SiteSettingService}，
 * 好处是恢复默认只需删一行数据。
 *
 * <p>前缀挂在 {@code /admin/api} 下，由 {@code JwtAuthFilter} 的 ADMIN 规则保护。
 *
 * @author Alex（工程师，移植）
 */
@RestController
@RequestMapping("/admin/api/setting")
public class AdminSettingController {

    /** screen 补丁里「不影响当前画面」的字段：只改它们时不必让大屏重拉配置与相册 */
    private static final Set<String> SILENT_SCREEN_FIELDS =
            Set.of("password", "videoLoop", "videoMuted", "videoPauseMusic");

    @Autowired
    SiteSettingService siteSettingService;
    @Autowired
    SitePublicConfigService sitePublicConfigService;
    @Autowired
    SessionManagerUtils sessionManagerUtils;
    /** 校验分享封面指向的图还在不在（见 {@link #saveSetting}） */
    @Autowired
    ImageService imageService;

    /**
     * 封面直链里的图片 id：兼容 {@code /image/raw/{id}} 与
     * {@code https://域名/image/raw/{id}} 两种填法（与 AdminController 同一形状）。
     */
    private static final java.util.regex.Pattern RAW_IMAGE_ID =
            java.util.regex.Pattern.compile("/image/raw/(\\d+)\\s*$");

    /** 当前设置：生效值 + 原始覆盖值（敏感项已抹除） */
    @GetMapping("/public")
    public ResEntity<AdminSiteSettingDto> getSetting() {
        return RGenerator.resSuccess(current());
    }

    /**
     * 保存设置。请求体是一段 JSON，<b>只需要带改动过的字段</b>：
     * {@code {"brand":{"title":"新标题"},"screen":{"template":"polaroid"}}}。
     * 值为 {@code null} 表示「这次没改这一项」，不会把已有值冲掉；
     * 想清空文本字段请传空串，想清空照片列表请传空数组。
     *
     * <p>副作用：patch 含 screen 的<b>非静默</b>展示字段（template/effect/fit/musicUrl 等）
     * 时广播 code 2，让在线大屏重拉配置与图片墙；仅改静默字段（密码类）不广播，
     * 避免正放视频时白闪一下。
     */
    @PostMapping("/public")
    public ResEntity<AdminSiteSettingDto> saveSetting(@RequestBody(required = false) JsonNode patch) {
        if (patch == null || !patch.isObject()) {
            return RGenerator.resCustom(-1, "请求体必须是一个 JSON 对象");
        }
        /*
          兜底：patch 里的 share.imageUrl 若指着 /image/raw/{id} 而那张图已经不在了，
          拒绝保存 —— 存进去就是一条 404 的 og:image（微信表现为「卡片没图」，
          与没配图一模一样，且界面上不报错）。

          这条不是理论风险：分享封面是「服务端突变 + 前端草稿」两套模型，
          多 tab 同时编辑时，另一个 tab 的旧草稿会把已删除（或已重新裁切）的
          封面 id 存回来。裁切链路自己那半已按「先改指再删」防住，
          这一道防的是从保存口子进来的漏网之鱼。
        */
        val dangling = danglingCoverId(patch);
        if (dangling != null) {
            return RGenerator.resCustom(-1,
                    "分享封面指向的图片不存在（可能已被删除或重新裁切）—— 请刷新页面后重新选择封面");
        }
        siteSettingService.savePatch(patch.toString());

        // worktree 无大屏时钟服务，广播「先 wake 再发」的 wake 一步为空操作（docs/06 §13.3）
        if (patch.has("screen") && patch.get("screen").isObject()
                && !isSilentScreenPatch(patch.get("screen"))) {
            sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "更新图片",
                    null, DefinedCode.UPDATE_IMG);
        }
        return RGenerator.resSuccess("设置已保存", current());
    }

    /** 恢复默认：删掉所有后台覆盖值，配置回到 yaml */
    @PostMapping("/reset")
    public ResEntity<AdminSiteSettingDto> resetSetting() {
        siteSettingService.reset();
        sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "更新图片",
                null, DefinedCode.UPDATE_IMG);
        return RGenerator.resSuccess("已恢复为配置文件中的默认值", current());
    }

    // ------------------------------------------------------------------
    //  内部工具
    // ------------------------------------------------------------------

    private AdminSiteSettingDto current() {
        val raw = siteSettingService.rawOverride();
        val node = raw == null ? null : JsonUtils.readTree(raw);
        maskSecrets(node);
        return new AdminSiteSettingDto()
                .setConfig(sitePublicConfigService.effective())
                .setOverride(node)
                .setCustomized(siteSettingService.hasOverride());
    }

    /** screen 补丁里是不是只动了「不影响展示」的字段（改了也无需让大屏重拉） */
    private boolean isSilentScreenPatch(JsonNode screen) {
        val names = screen.fieldNames();
        while (names.hasNext()) {
            if (!SILENT_SCREEN_FIELDS.contains(names.next())) return false;
        }
        return true;
    }

    /**
     * patch 想存进来的分享封面是否指着一张不存在的图；是则返回那个 id，否则 null。
     *
     * <p>只拦 {@code /image/raw/{id}} 这一种形状：外链（默认配置里的
     * {@code https://example.com/share.png} 之类）不归我们管，空串是「不配封面」。
     */
    private Integer danglingCoverId(JsonNode patch) {
        val share = patch.get("share");
        if (share == null || !share.isObject()) return null;
        val imageUrl = share.get("imageUrl");
        if (imageUrl == null || !imageUrl.isTextual()) return null;
        val m = RAW_IMAGE_ID.matcher(imageUrl.asText().trim());
        if (!m.find()) return null;
        val id = Integer.valueOf(m.group(1));
        return imageService.existsByIdLite(id) ? null : id;
    }

    /**
     * 覆盖值回读时抹掉敏感项（现在只有大屏密码一项）。密码明文在管理台的网络响应里
     * 来回滚没有半点好处：前端只需要「有没有设密码」，那看
     * {@code config.screen.passwordRequired}。
     */
    private void maskSecrets(JsonNode node) {
        if (node == null || !node.isObject()) return;
        val screen = node.get("screen");
        if (screen != null && screen.isObject() && screen.has("password")
                && screen instanceof ObjectNode) {
            ((ObjectNode) screen).put("password", "");
        }
    }
}
