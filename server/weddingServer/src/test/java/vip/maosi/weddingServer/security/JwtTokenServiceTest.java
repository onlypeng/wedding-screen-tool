package vip.maosi.weddingServer.security;

import io.jsonwebtoken.JwtException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * {@link JwtTokenService} 单元测试：签发→解析往返、过期、错误密钥。
 *
 * @author Alex（工程师）
 */
class JwtTokenServiceTest {

    private JwtTokenService jwtTokenService;

    @BeforeEach
    void setUp() {
        jwtTokenService = new JwtTokenService(TestSecurityHelper.jwtProp());
    }

    @Test
    @DisplayName("签发 USER Token 后解析，sub/role/uid 应一致")
    void signUser_thenParse_shouldRoundTrip() {
        String token = jwtTokenService.signUser("openid-abc", 42);

        AuthContext.AuthInfo info = jwtTokenService.parseAuth(token);

        assertEquals("openid-abc", info.getSubject());
        assertEquals(JwtTokenService.ROLE_USER, info.getRole());
        assertEquals(42, info.getUid());
    }

    @Test
    @DisplayName("签发 ADMIN Token 后解析，sub=admin、role=ADMIN、uid 为空")
    void signAdmin_thenParse_shouldRoundTrip() {
        String token = jwtTokenService.signAdmin();

        AuthContext.AuthInfo info = jwtTokenService.parseAuth(token);

        assertEquals(JwtTokenService.ADMIN_SUBJECT, info.getSubject());
        assertEquals(JwtTokenService.ROLE_ADMIN, info.getRole());
        assertNull(info.getUid());
    }

    @Test
    @DisplayName("过期 Token 解析应抛 JwtException")
    void expiredToken_shouldThrow() {
        JwtProp expiredProp = TestSecurityHelper.jwtProp();
        expiredProp.setUserExpire(-60L);
        JwtTokenService expiredService = new JwtTokenService(expiredProp);
        String token = expiredService.signUser("openid-expired", 1);

        assertThrows(JwtException.class, () -> jwtTokenService.parse(token));
    }

    @Test
    @DisplayName("使用其他密钥签发的 Token 校验应失败")
    void wrongSecret_shouldFailVerification() {
        JwtTokenService otherService = new JwtTokenService(
                TestSecurityHelper.jwtPropWithSecret("a-completely-different-secret-key-1234567890"));
        String token = otherService.signUser("openid-x", 1);

        assertThrows(JwtException.class, () -> jwtTokenService.parse(token));
    }

    @Test
    @DisplayName("伪造 Token 解析应抛 JwtException")
    void forgedToken_shouldThrow() {
        assertThrows(JwtException.class, () -> jwtTokenService.parse("not-a-real-jwt-token"));
    }
}
