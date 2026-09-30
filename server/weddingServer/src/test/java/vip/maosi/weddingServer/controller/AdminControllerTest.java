package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.mock.web.MockHttpSession;
import vip.maosi.weddingServer.domain.Activity;
import vip.maosi.weddingServer.domain.ActivityPrize;
import vip.maosi.weddingServer.domain.ActivityWin;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.AdminOverviewDto;
import vip.maosi.weddingServer.dto.WinnerAdminDto;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.ActivityPrizeService;
import vip.maosi.weddingServer.service.ActivityService;
import vip.maosi.weddingServer.service.ActivityWinService;
import vip.maosi.weddingServer.service.AdminQueryService;
import vip.maosi.weddingServer.service.BulletService;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.support.TestSecurityHelper;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link AdminController} 契约测试（docs/06 §4.1，standaloneSetup + 真实 JwtAuthFilter
 * + Mockito）。覆盖：ADMIN 401/403、概览形状、CSV 导出头与 BOM、开奖/核销语义、
 * 弹幕清理、封禁定位、图片墙端点。
 *
 * @author Alex（工程师，移植）
 */
class AdminControllerTest {

    private MockMvc mockMvc;

    private AdminQueryService adminQueryService;
    private ActivityService activityService;
    private ActivityPrizeService activityPrizeService;
    private ActivityWinService activityWinService;
    private BulletService bulletService;
    private ImageService imageService;
    private UserService userService;
    private SessionManagerUtils sessionManagerUtils;

    @BeforeEach
    void setUp() {
        adminQueryService = Mockito.mock(AdminQueryService.class);
        activityService = Mockito.mock(ActivityService.class);
        activityPrizeService = Mockito.mock(ActivityPrizeService.class);
        activityWinService = Mockito.mock(ActivityWinService.class);
        bulletService = Mockito.mock(BulletService.class);
        imageService = Mockito.mock(ImageService.class);
        userService = Mockito.mock(UserService.class);
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);

        AdminController controller = new AdminController();
        ReflectionTestUtils.setField(controller, "adminQueryService", adminQueryService);
        ReflectionTestUtils.setField(controller, "activityService", activityService);
        ReflectionTestUtils.setField(controller, "activityPrizeService", activityPrizeService);
        ReflectionTestUtils.setField(controller, "activityWinService", activityWinService);
        ReflectionTestUtils.setField(controller, "bulletService", bulletService);
        ReflectionTestUtils.setField(controller, "imageService", imageService);
        ReflectionTestUtils.setField(controller, "userService", userService);
        ReflectionTestUtils.setField(controller, "sessionManagerUtils", sessionManagerUtils);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    // ------------------------------------------------------------------
    //  鉴权边界
    // ------------------------------------------------------------------

    @Test
    @DisplayName("admin/api/overview 无 Token → HTTP 401")
    void overview_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(get("/admin/api/overview"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));
    }

    @Test
    @DisplayName("admin/api/overview 带 USER Token → HTTP 403")
    void overview_withUserToken_shouldReturn403() throws Exception {
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(get("/admin/api/overview")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(403));
    }

    @Test
    @DisplayName("admin/api/overview 带 ADMIN Token → 200 + 8 计数字段")
    void overview_withAdminToken_shouldReturnShape() throws Exception {
        when(adminQueryService.overview()).thenReturn(new AdminOverviewDto()
                .setActivityCount(1).setJoinCount(3).setWinCount(2).setGotCount(1)
                .setBulletCount(4).setImageCount(5).setUserCount(6).setBannedUserCount(1));

        mockMvc.perform(get("/admin/api/overview")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.activityCount").value(1))
                .andExpect(jsonPath("$.data.joinCount").value(3))
                .andExpect(jsonPath("$.data.winCount").value(2))
                .andExpect(jsonPath("$.data.gotCount").value(1))
                .andExpect(jsonPath("$.data.bulletCount").value(4))
                .andExpect(jsonPath("$.data.imageCount").value(5))
                .andExpect(jsonPath("$.data.userCount").value(6))
                .andExpect(jsonPath("$.data.bannedUserCount").value(1));
    }

    // ------------------------------------------------------------------
    //  活动 / 开奖
    // ------------------------------------------------------------------

    @Test
    @DisplayName("activity/save 缺活动名 → code = -1；code 重复 → code = -1")
    void activitySave_validation() throws Exception {
        mockMvc.perform(post("/admin/api/activity/save")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"a1\",\"activityEndDate\":\"2026-09-28\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));

        Activity duplicated = new Activity();
        duplicated.setId(9);
        duplicated.setCode("a1");
        when(activityService.getOne(any())).thenReturn(duplicated);
        mockMvc.perform(post("/admin/api/activity/save")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"activityName\":\"婚宴抽奖\",\"code\":\"a1\",\"activityEndDate\":\"2026-09-28\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("activity/save 合法 JSON body（yyyy-MM-dd 兼容）→ 新建成功")
    void activitySave_success() throws Exception {
        when(activityService.getOne(any())).thenReturn(null);
        mockMvc.perform(post("/admin/api/activity/save")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"activityName\":\"婚宴抽奖\",\"code\":\"a2\",\"activityEndDate\":\"2026-09-28 18:00:00\",\"winNum\":3}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.code").value("a2"));
        verify(activityService).save(any(Activity.class));
    }

    @Test
    @DisplayName("activity/draw 未开奖 → 200 + 本轮名单；已开奖且未 force → 业务拒绝")
    void activityDraw_semantics() throws Exception {
        when(activityService.drawActivity(eq(1), eq(false))).thenReturn(
                org.apache.commons.lang3.tuple.Pair.of(0, "开奖成功"));
        WinnerAdminDto winner = new WinnerAdminDto().setId(1).setUserName("张三").setPrizeName("一等奖");
        when(adminQueryService.winnerList(1)).thenReturn(List.of(winner));

        mockMvc.perform(post("/admin/api/activity/draw")
                        .param("activityId", "1")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data[0].userName").value("张三"))
                .andExpect(jsonPath("$.data[0].prizeName").value("一等奖"));

        when(activityService.drawActivity(eq(1), eq(false))).thenReturn(
                org.apache.commons.lang3.tuple.Pair.of(-1, "该活动已开奖，如需重新开奖请先重置或选择强制重开"));
        mockMvc.perform(post("/admin/api/activity/draw")
                        .param("activityId", "1")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("activity/reset clearJoin=true → 透传清参与标记")
    void activityReset() throws Exception {
        when(activityService.resetActivity(eq(1), eq(true)))
                .thenReturn(org.apache.commons.lang3.tuple.Pair.of(0, "重置成功"));
        mockMvc.perform(post("/admin/api/activity/reset")
                        .param("activityId", "1").param("clearJoin", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("重置成功"));
        verify(activityService).resetActivity(1, true);
    }

    // ------------------------------------------------------------------
    //  奖品
    // ------------------------------------------------------------------

    @Test
    @DisplayName("prize/delete 已被中奖记录占用 → 拒绝删除（文案照主仓库）")
    void prizeDelete_inUse_shouldReject() throws Exception {
        when(activityPrizeService.getById(5)).thenReturn(new ActivityPrize());
        when(activityWinService.count(any())).thenReturn(2L);
        mockMvc.perform(post("/admin/api/prize/delete").param("id", "5")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("该奖品已被 2 位中奖者占用，请先重置开奖结果"));
    }

    // ------------------------------------------------------------------
    //  中奖名单 / 核销 / 撤销
    // ------------------------------------------------------------------

    @Test
    @DisplayName("win/list 分页返回 PageResultDto 形状")
    void winList_pageShape() throws Exception {
        when(adminQueryService.winPage(eq(null), eq(1), eq(10)))
                .thenReturn(vip.maosi.weddingServer.dto.PageResultDto.of(
                        List.of(new WinnerAdminDto().setId(1).setUserName("张三").setIsGet(false)), 1, 1, 10));
        mockMvc.perform(get("/admin/api/win/list")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.records[0].userName").value("张三"))
                .andExpect(jsonPath("$.data.total").value(1))
                .andExpect(jsonPath("$.data.pageNum").value(1))
                .andExpect(jsonPath("$.data.pages").value(1));
    }

    @Test
    @DisplayName("win/got 标记领取 / 记录不存在语义")
    void winGot_semantics() throws Exception {
        ActivityWin win = new ActivityWin().setId(7).setIsGet(false);
        when(activityWinService.getById(7)).thenReturn(win);
        when(activityWinService.updateById(win)).thenReturn(true);

        mockMvc.perform(post("/admin/api/win/got").param("id", "7").param("got", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("已标记为已领取"));

        when(activityWinService.getById(8)).thenReturn(null);
        mockMvc.perform(post("/admin/api/win/got").param("id", "8").param("got", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("win/revoke 撤销中奖记录")
    void winRevoke() throws Exception {
        when(activityWinService.getById(7)).thenReturn(new ActivityWin());
        when(activityWinService.removeById(7)).thenReturn(true);
        mockMvc.perform(post("/admin/api/win/revoke").param("id", "7")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("已撤销"));
    }

    // ------------------------------------------------------------------
    //  CSV 导出（响应头 + BOM）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("win/export 返回 text/csv 附件下载，UTF-8 BOM 开头，列序正确")
    void winExport_headersAndBom() throws Exception {
        when(adminQueryService.csvExport(eq(null), eq("全部活动"))).thenReturn(
                "\uFEFF序号,活动,中奖人,奖品,中奖时间,领取状态\n1,全部活动,张三,一等奖,2026-09-28 12:00:00,待领取\n"
                        .getBytes(StandardCharsets.UTF_8));

        byte[] body = mockMvc.perform(get("/admin/api/win/export")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(result -> assertThat(
                        result.getResponse().getContentType()).contains("text/csv"))
                .andExpect(result -> assertThat(
                        result.getResponse().getHeader("Content-Disposition"))
                        .contains("attachment").contains("filename*=UTF-8''"))
                .andReturn().getResponse().getContentAsByteArray();

        // BOM 必须是文件第一个字节序列（Excel 中文兼容）
        assertThat(body[0]).isEqualTo((byte) 0xEF);
        assertThat(body[1]).isEqualTo((byte) 0xBB);
        assertThat(body[2]).isEqualTo((byte) 0xBF);
        String text = new String(body, StandardCharsets.UTF_8);
        assertThat(text).startsWith("\uFEFF序号,活动,中奖人,奖品,中奖时间,领取状态");
    }

    // ------------------------------------------------------------------
    //  弹幕
    // ------------------------------------------------------------------

    @Test
    @DisplayName("bullet/list keyword 搜索 + flag=1 只看未封禁（透传 AdminQueryService）")
    void bulletList_passThrough() throws Exception {
        when(adminQueryService.bulletPage(eq(1), eq(10), eq("祝福"), eq(true)))
                .thenReturn(vip.maosi.weddingServer.dto.PageResultDto.of(List.of(), 0, 1, 10));
        mockMvc.perform(get("/admin/api/bullet/list")
                        .param("page", "1").param("size", "10")
                        .param("keyword", "祝福").param("flag", "1")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        verify(adminQueryService).bulletPage(1, 10, "祝福", true);
    }

    @Test
    @DisplayName("bullet/clear scope 非法 → code = -1")
    void bulletClear_invalidScope() throws Exception {
        mockMvc.perform(post("/admin/api/bullet/clear").param("scope", "none")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("bullet/clear scope=keyword 缺 keyword → code = -1")
    void bulletClear_keywordMissing() throws Exception {
        mockMvc.perform(post("/admin/api/bullet/clear").param("scope", "keyword")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    // ------------------------------------------------------------------
    //  用户封禁
    // ------------------------------------------------------------------

    @Test
    @DisplayName("user/ban 通过 bulletId 反查发布者并封禁")
    void userBan_byBulletId() throws Exception {
        vip.maosi.weddingServer.domain.Bullet bullet =
                new vip.maosi.weddingServer.domain.Bullet().setId(3).setUid(9);
        when(bulletService.getById(3)).thenReturn(bullet);
        when(userService.getById(9)).thenReturn(new User().setId(9));
        when(userService.update(any())).thenReturn(true);

        mockMvc.perform(post("/admin/api/user/ban")
                        .param("bulletId", "3").param("banned", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("已封禁"));
    }

    @Test
    @DisplayName("user/ban 兼容主仓库参数名 isBan")
    void userBan_isBanCompat() throws Exception {
        when(userService.getById(9)).thenReturn(new User().setId(9));
        when(userService.update(any())).thenReturn(true);
        mockMvc.perform(post("/admin/api/user/ban")
                        .param("uid", "9").param("isBan", "false")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("已解禁"));
    }

    @Test
    @DisplayName("user/ban 缺 uid/bulletId → code = -1")
    void userBan_missingTarget() throws Exception {
        mockMvc.perform(post("/admin/api/user/ban").param("banned", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    // ------------------------------------------------------------------
    //  图片墙
    // ------------------------------------------------------------------

    @Test
    @DisplayName("image/upload 复用 ImageService 链路，空文件拒绝")
    void imageUpload_emptyFile() throws Exception {
        MockMultipartFile empty = new MockMultipartFile("file", new byte[0]);
        mockMvc.perform(multipart("/admin/api/image/upload").file(empty)
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("image/display 无大屏在线时如实提示（不笼统报成功）")
    void imageDisplay_offlineHint() throws Exception {
        when(sessionManagerUtils.sendMessageToAll(any(), any(), any(), any()))
                .thenReturn(org.apache.commons.lang3.tuple.Pair.of(-1, "sessions为空,发送失败"));
        mockMvc.perform(post("/admin/api/image/display").param("id", "1")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("当前没有大屏在线，大屏打开时会自动拉取最新照片"));
    }
}
