package vip.maosi.weddingServer.controller;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.Map;
import lombok.Data;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.domain.InviteRsvp;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.InviteRsvpService;
import vip.maosi.weddingServer.service.InviteRsvpService.InviteRsvpStat;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.util.AccessCodeCrypto;

/**
 * 邀请函宾客端：出席回执（RSVP）。docs/05 N6 曾定为「不移植」，本轮补全 ——
 * 前端 {@code invite-forms.js} 的表单 UI 一直存在（提交/回显/汇总三态齐全），
 * 但服务端路由从未实现，宾客点「提交回执」只会拿到 401，管理台更无从看名单。
 *
 * <p><b>身份模型</b>：免注册。浏览器 localStorage 自生成匿名标识，经
 * {@code X-Guest-Key} 头带入；服务端据此实现「一人一条、重复覆盖」。
 * 这与小程序侧的 JWT 是两套体系，别混。
 *
 * <p><b>开关必须在服务端强制</b>：管理台关掉 {@code rsvpEnabled} 时这里直接拒收，
 * 前端不渲染入口只是体验层——客户端不理会开关就能绕过，那不是开关。
 */
@Validated
@RestController
@RequestMapping("/invite")
public class InviteGuestController {

    /** 与前端 {@code guestKey()} 的生成/校验规则逐字一致（8~64 位 URL 安全字符） */
    private static final java.util.regex.Pattern GUEST_KEY =
            java.util.regex.Pattern.compile("[A-Za-z0-9_-]{8,64}");

    @Autowired
    InviteRsvpService inviteRsvpService;
    @Autowired
    SitePublicConfigService sitePublicConfigService;

    /** 提交 / 修改回执（重复提交按 guest_key 覆盖） */
    @PostMapping("/rsvp")
    public ResEntity<String> submit(
            @RequestHeader(value = "X-Guest-Key", required = false) String guestKey,
            @Valid @RequestBody(required = false) RsvpSubmitVo vo) {
        if (!rsvpEnabled()) return RGenerator.resCustom(-1, "回执功能已关闭");
        if (guestKey == null || !GUEST_KEY.matcher(guestKey).matches()) {
            return RGenerator.resCustom(-1, "身份标识缺失或格式不正确，请刷新页面重试");
        }
        if (vo == null) return RGenerator.resCustom(-1, "请求体不能为空");
        val ok = inviteRsvpService.submit(guestKey, vo.getName(), vo.getAttend(),
                vo.getCount(), vo.getNote());
        return ok ? RGenerator.resSuccess("提交成功") : RGenerator.resCustom(-2, "提交失败，请稍后再试");
    }

    /** 我的回执（未提交过 → data 为 null，前端按「未填写」渲染表单） */
    @GetMapping("/rsvp/mine")
    public ResEntity<InviteRsvp> mine(
            @RequestHeader(value = "X-Guest-Key", required = false) String guestKey) {
        if (guestKey == null || !GUEST_KEY.matcher(guestKey).matches()) {
            return RGenerator.resSuccess(null);
        }
        return RGenerator.resSuccess(inviteRsvpService.mine(guestKey));
    }

    /**
     * 回执汇总（页面头部「已有 N 组宾客确认出席 · 共 M 人」）。
     *
     * <p>关开关时返回全 0 而不是报错：页面要的是「不显示汇总行」，
     * 报错会让 {@code refreshSummary} 的 catch 静默隐藏——同样不显示，
     * 但控制台会留一条无意义的红。
     */
    @GetMapping("/rsvp/summary")
    public ResEntity<Map<String, Object>> summary() {
        if (!rsvpEnabled()) {
            return RGenerator.resSuccess(zeroSummary());
        }
        val stat = inviteRsvpService.stat();
        val out = new LinkedHashMap<String, Object>();
        out.put("confirmed", stat.yes);
        out.put("people", stat.people);
        out.put("unsure", stat.unsure);
        out.put("absent", stat.no);
        out.put("total", stat.total);
        return RGenerator.resSuccess(out);
    }

    /**
     * 访问口令校验（私密锁解锁）。
     *
     * <p><b>为什么校验在服务端</b>：管理台存的口令是哈希（{@code AccessCodeCrypto}），
     * 明文从不落库；页面门只是体验层，真正的「这对不对」必须在这里比 ——
     * 与项目里所有开关同一立场：前端不理会就能绕过的不是开关。
     *
     * <p><b>限流</b>：同一 IP 60 秒最多 6 次。4 位数字口令只有一万种组合，
     * 不限流等于没锁。内存计数（婚礼量级的 IP 数，不引 Redis）。
     *
     * <p>没配口令时直接放行（{@code true}）—— 页面据此不渲染门。
     */
    @PostMapping("/unlock")
    public ResEntity<Boolean> unlock(@Valid @RequestBody(required = false) UnlockVo vo,
                                     HttpServletRequest request) {
        val hash = accessCodeHash();
        if (hash == null || hash.isBlank()) return RGenerator.resSuccess(true);
        if (vo == null || vo.getCode() == null || vo.getCode().isBlank()) {
            return RGenerator.resCustom(-1, "请输入访问口令");
        }
        if (!tryAcquire(clientIp(request))) {
            return RGenerator.resCustom(-3, "尝试次数过多，请一分钟后再试");
        }
        return AccessCodeCrypto.matches(vo.getCode(), hash)
                ? RGenerator.resSuccess(true)
                : RGenerator.resCustom(-2, "口令不正确");
    }

    /** 60 秒窗口内同一 IP 的最大尝试次数（4 位口令暴力防护）。 */
    private static final long UNLOCK_WINDOW_MS = 60_000;
    private static final int UNLOCK_MAX_TRIES = 6;
    /** ip → [窗口起始毫秒, 已试次数]；ConcurrentHashMap 保证并发下不丢计数 */
    private static final Map<String, long[]> UNLOCK_TRIES = new java.util.concurrent.ConcurrentHashMap<>();

    /** 窗口滑动计数：超窗重置；超限拒绝。map 异常膨胀时整体清空（量级防护）。 */
    private static boolean tryAcquire(String ip) {
        if (UNLOCK_TRIES.size() > 5000) UNLOCK_TRIES.clear();
        val now = System.currentTimeMillis();
        val slot = UNLOCK_TRIES.computeIfAbsent(ip, k -> new long[]{now, 0});
        synchronized (slot) {
            if (now - slot[0] > UNLOCK_WINDOW_MS) {
                slot[0] = now;
                slot[1] = 0;
            }
            if (slot[1] >= UNLOCK_MAX_TRIES) return false;
            slot[1] += 1;
            return true;
        }
    }

    /** 客户端 IP：反代在后面，优先取 X-Forwarded-For 的第一跳。 */
    private static String clientIp(HttpServletRequest request) {
        val fwd = request.getHeader("X-Forwarded-For");
        if (fwd != null && !fwd.isBlank()) {
            val first = fwd.split(",")[0].trim();
            if (!first.isEmpty()) return first;
        }
        return String.valueOf(request.getRemoteAddr());
    }

    /** 生效的访问口令哈希（空串 = 没锁）。读不到按没锁处理：配置坏了不该把宾客关在门外。 */
    private String accessCodeHash() {
        try {
            val hash = sitePublicConfigService.effectiveInvite().getAccessCodeHash();
            return hash == null ? "" : hash;
        } catch (Exception e) {
            return "";
        }
    }

    private Map<String, Object> zeroSummary() {
        val out = new LinkedHashMap<String, Object>();
        out.put("confirmed", 0);
        out.put("people", 0);
        out.put("unsure", 0);
        out.put("absent", 0);
        out.put("total", 0);
        return out;
    }

    /**
     * rsvpEnabled 生效值。走 {@code effectiveInvite()} 而不是直接读 yaml：
     * 覆盖值只深合并进 DTO、从不回写，读原始配置会拿到「上一次保存前」的旧值。
     * 读不到一律按开处理——配置坏了不该让宾客的表单凭空消失。
     */
    private boolean rsvpEnabled() {
        try {
            return sitePublicConfigService.effectiveInvite().isRsvpEnabled();
        } catch (Exception e) {
            return true;
        }
    }

    /** 解锁体：宾客输入的口令（明文只在这一个请求里出现，服务端比完即弃） */
    @Data
    public static class UnlockVo {
        @Size(max = 64, message = "口令最长 64 字")
        private String code;
    }

    /** 提交体（字段上限与前端逐一对齐；超限明确拒绝，不静默截断） */
    @Data
    public static class RsvpSubmitVo {
        @Size(max = 50, message = "称呼最长 50 字")
        private String name;

        @Pattern(regexp = "yes|unsure|no", message = "出席意向取值不合法")
        private String attend;

        @Min(value = 1, message = "出席人数至少 1 人")
        @Max(value = 20, message = "出席人数最多 20 人")
        private Integer count;

        @Size(max = 200, message = "祝福最长 200 字")
        private String note;
    }
}
