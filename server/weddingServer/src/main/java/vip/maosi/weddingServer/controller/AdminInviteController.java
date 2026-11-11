package vip.maosi.weddingServer.controller;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.InviteRsvpManageDto;
import vip.maosi.weddingServer.dto.InviteRsvpStatVo;
import vip.maosi.weddingServer.dto.PageResultDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.AdminQueryService;

/**
 * 管理台 · 出席回执（RSVP）查询与导出（docs/05 N6 本轮补全的读侧）。
 *
 * <p>与 {@link InviteGuestController}（宾客端写/读自己）的分界：这里要 ADMIN Token，
 * 由 {@code JwtAuthFilter} 的 {@code /admin/api/**} 规则统一保护，看的是全部宾客。
 *
 * <p>写侧（提交/修改）只有宾客端一个入口，管理台<b>不提供</b>代填/代改——
 * 回执是宾客的意愿，新人或司仪在后台改一个人的出席意向，数据就不再可信。
 */
@Slf4j
@RestController
@RequestMapping("/admin/api/invite")
public class AdminInviteController {

    @Autowired
    AdminQueryService adminQueryService;

    /**
     * 回执分页。
     *
     * @param attend 可选过滤：yes / unsure / no，留空 = 全部
     */
    @GetMapping("/rsvp/page")
    public ResEntity<PageResultDto<InviteRsvpManageDto>> rsvpPage(
            @RequestParam(defaultValue = "1") Integer page,
            @RequestParam(defaultValue = "20") Integer size,
            @RequestParam(required = false) String attend) {
        // size 夹到 1~200：分页上限是冻结契约（docs/06 §9.2），超限请求直接夹紧而非报错
        int safeSize = Math.min(Math.max(size == null ? 20 : size, 1), 200);
        int safePage = Math.max(page == null ? 1 : page, 1);
        return RGenerator.resSuccess(adminQueryService.rsvpPage(safePage, safeSize, attend));
    }

    /** 回执汇总（确认组数 / 总人数 / 待定 / 缺席 / 回执总数） */
    @GetMapping("/rsvp/summary")
    public ResEntity<InviteRsvpStatVo> rsvpSummary() {
        return RGenerator.resSuccess(adminQueryService.rsvpStat());
    }

    /**
     * 导出处出席回执为 CSV（附件下载）。UTF-8 带 BOM（Excel 中文兼容）；
     * 中文文件名用 RFC 5987 的 {@code filename*} 形式。
     */
    @GetMapping("/rsvp/export")
    public ResponseEntity<byte[]> rsvpExport() throws UnsupportedEncodingException {
        byte[] body = adminQueryService.rsvpCsv();
        String filename = "出席回执.csv";
        String encoded = URLEncoder.encode(filename, StandardCharsets.UTF_8).replace("+", "%20");
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"rsvp.csv\"; filename*=UTF-8''" + encoded)
                .body(body);
    }
}
