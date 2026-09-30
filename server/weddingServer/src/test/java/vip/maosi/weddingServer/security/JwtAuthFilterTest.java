package vip.maosi.weddingServer.security;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import static org.hamcrest.Matchers.nullValue;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link JwtAuthFilter} 过滤链测试（MockMvc）。
 *
 * <p>使用 {@code standaloneSetup} 装配真实 {@link JwtAuthFilter} + 探针 Controller，
 * 从而在无需 Spring 容器 / MySQL 的情况下，确定性地验证过滤器的放行、401、403 行为。
 *
 * @author Alex（工程师）
 */
class JwtAuthFilterTest {

    private MockMvc mockMvc;

    /**
     * 探针 Controller：映射与生产一致的受保护 / 白名单路径。
     */
    @RestController
    static class ProbeController {

        @GetMapping("/activity/joinActivity")
        ResEntity<String> joinActivity() {
            return RGenerator.resSuccess("join-ok");
        }

        @GetMapping("/activity/getActivityPrizes")
        ResEntity<String> activityPrizes() {
            return RGenerator.resSuccess("prizes-ok");
        }

        @GetMapping("/manage/isget")
        ResEntity<String> isget() {
            return RGenerator.resSuccess("isget-ok");
        }

        @GetMapping("/image/{id}")
        ResEntity<String> image(@PathVariable Integer id) {
            return RGenerator.resSuccess("image-" + id);
        }

        @GetMapping("/image/list")
        ResEntity<String> imageList() {
            return RGenerator.resSuccess("list-ok");
        }

        @GetMapping("/image/upload")
        ResEntity<String> imageUpload() {
            return RGenerator.resSuccess("upload-ok");
        }

        @GetMapping("/bullet/banUserByBulletId")
        ResEntity<String> banUser() {
            return RGenerator.resSuccess("ban-ok");
        }
    }

    @BeforeEach
    void setUp() {
        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(new ProbeController())
                .addFilters(filter)
                .build();
    }

    @Test
    @DisplayName("受保护接口无 Token → HTTP 401 + body{code:401}")
    void noToken_protectedPath_shouldReturn401() throws Exception {
        mockMvc.perform(get("/activity/joinActivity").param("code", "timePrize"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401))
                .andExpect(jsonPath("$.msg").value("未登录或登录已过期，请重新登录"))
                .andExpect(jsonPath("$.data").value(nullValue()));
    }

    @Test
    @DisplayName("受保护接口伪造 Token → HTTP 401")
    void forgedToken_protectedPath_shouldReturn401() throws Exception {
        mockMvc.perform(get("/activity/joinActivity")
                        .param("code", "timePrize")
                        .header(JwtAuthFilter.HEADER, "Bearer not-a-real-jwt"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));
    }

    @Test
    @DisplayName("受保护接口带合法 USER Token → HTTP 200")
    void validUserToken_protectedPath_shouldReturn200() throws Exception {
        String token = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(get("/activity/joinActivity")
                        .param("code", "timePrize")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value("join-ok"));
    }

    @Test
    @DisplayName("白名单路径无 Token → HTTP 200")
    void whitelistPath_noToken_shouldReturn200() throws Exception {
        mockMvc.perform(get("/activity/getActivityPrizes").param("code", "timePrize"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    @DisplayName("/image/{id} 数字 id 命中正则白名单，无 Token → HTTP 200")
    void imageByIdRegex_noToken_shouldReturn200() throws Exception {
        mockMvc.perform(get("/image/123"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("image-123"));
    }

    @Test
    @DisplayName("/image/upload 不在白名单，无 Token → HTTP 401")
    void imageUpload_noToken_notWhitelisted_shouldReturn401() throws Exception {
        mockMvc.perform(get("/image/upload"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));
    }

    @Test
    @DisplayName("ADMIN 路径带 USER Token → HTTP 403 + body{code:403}")
    void adminPath_withUserToken_shouldReturn403() throws Exception {
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(get("/manage/isget")
                        .param("openid", "openid-x")
                        .param("state", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(403))
                .andExpect(jsonPath("$.msg").value("无权访问"))
                .andExpect(jsonPath("$.data").value(nullValue()));
    }

    @Test
    @DisplayName("ADMIN 路径带 ADMIN Token → HTTP 200")
    void adminPath_withAdminToken_shouldReturn200() throws Exception {
        String adminToken = TestSecurityHelper.adminToken();
        mockMvc.perform(get("/manage/isget")
                        .param("openid", "openid-x")
                        .param("state", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    @DisplayName("ADMIN 路径 banUserByBulletId 带 USER Token → HTTP 403")
    void banUser_withUserToken_shouldReturn403() throws Exception {
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(get("/bullet/banUserByBulletId")
                        .param("bulletId", "1")
                        .param("isBan", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(403));
    }

    @Test
    @DisplayName("CORS 预检 OPTIONS 请求无 Token 也放行（非 401）")
    void optionsPreflight_shouldPass() throws Exception {
        MvcResult result = mockMvc.perform(options("/activity/joinActivity")).andReturn();
        assertNotEquals(401, result.getResponse().getStatus());
    }
}
