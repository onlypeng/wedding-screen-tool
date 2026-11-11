package vip.maosi.weddingServer.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@link AccessCodeCrypto} 契约：哈希确定且稳定（同一口令每次一样，否则宾客
 * 每次开门都要重新输）、trim 后参与计算（前后空格不算错）、错口令不匹配、
 * 没存哈希时一律不匹配（空哈希 = 没锁，不能变成「空口令也能进」）。
 */
class AccessCodeCryptoTest {

    @Test
    @DisplayName("哈希：64 位十六进制，确定且稳定")
    void hash_shouldBeStableSha256Hex() {
        String h = AccessCodeCrypto.hash("5201314");
        assertEquals(64, h.length(), "SHA-256 十六进制串");
        assertTrue(h.matches("[0-9a-f]{64}"), "小写十六进制");
        assertEquals(h, AccessCodeCrypto.hash("5201314"), "同一口令必须得到同一哈希");
    }

    @Test
    @DisplayName("trim：前后空格不算错，中间空格算数")
    void hash_shouldTrimButKeepInnerSpaces() {
        assertEquals(AccessCodeCrypto.hash("abc"), AccessCodeCrypto.hash("  abc  "));
        assertNotEquals(AccessCodeCrypto.hash("a b"), AccessCodeCrypto.hash("ab"));
    }

    @Test
    @DisplayName("pepper：同一口令的裸 SHA-256 与加 pepper 的不同（防彩虹表）")
    void hash_shouldBePeppered() {
        // 裸 SHA-256("1234") 是公开可查的；加了 pepper 必须对不上
        String bare = sha256("1234");
        assertNotEquals(bare, AccessCodeCrypto.hash("1234"));
    }

    @Test
    @DisplayName("空串：hash(\"\")=\"\"（没有口令 = 空哈希，不是空口令的哈希）")
    void hash_empty_shouldBeEmpty() {
        assertEquals("", AccessCodeCrypto.hash(""));
        assertEquals("", AccessCodeCrypto.hash("   "));
        assertEquals("", AccessCodeCrypto.hash(null));
    }

    @Test
    @DisplayName("matches：对的对、错的错、空哈希一律 false")
    void matches_shouldCompareCorrectly() {
        String hash = AccessCodeCrypto.hash("iloveyou");
        assertTrue(AccessCodeCrypto.matches("iloveyou", hash));
        assertTrue(AccessCodeCrypto.matches("  iloveyou  ", hash), "trim 后算对");
        assertFalse(AccessCodeCrypto.matches("iloveu", hash));
        assertFalse(AccessCodeCrypto.matches("", hash));
        assertFalse(AccessCodeCrypto.matches("whatever", ""), "空哈希 = 没锁，不能放行任何口令");
        assertFalse(AccessCodeCrypto.matches("whatever", null));
    }

    private static String sha256(String text) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            StringBuilder sb = new StringBuilder();
            for (byte b : md.digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
