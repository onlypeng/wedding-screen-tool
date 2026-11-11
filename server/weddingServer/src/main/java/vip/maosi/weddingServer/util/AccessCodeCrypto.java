package vip.maosi.weddingServer.util;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
/**
 * 邀请函访问口令的哈希工具（私密锁）。
 *
 * <p><b>为什么口令绝不存明文</b>：站点设置表会被备份文件带出去（备份就是明文 JSON），
 * 明文口令等于把「邀请函的门钥匙」复印了一份放在备份里。落库的只有
 * {@code SHA-256(pepper + trim(code))} 的十六进制串。
 *
 * <p><b>pepper 是干什么的</b>：对抗彩虹表 —— 没有它，{@code 1234}、{@code 5201314}
 * 这类弱口令的哈希在公开的哈希反查表里一行就能查到。pepper 是应用级常量
 * （不在数据库里、不随站点变），反查表对它无效。
 *
 * <p><b>诚实边界</b>：邀请函的内容（照片/文案）本来就在公开配置里，这个门防的是
 * 「顺手转发」——宾客把链接转给同事，对方看到的是口令屏而不是请柬内容。
 * 它不防拿着 devtools 的人：那种人直接 fetch 配置就能看到全部内容。
 * 文档与产品语义都按这个边界写，不夸大。
 */
public final class AccessCodeCrypto {

    /** 应用级 pepper（对抗彩虹表；不是每站点秘密）。 */
    private static final String PEPPER = "wedding-show-invite-access-v1";

    private AccessCodeCrypto() {
    }

    /**
     * 口令 → 存储/比较用的哈希（trim 后参与计算，前后空格不算错）。
     *
     * <p><b>空串返回空串</b>（不是「空串的哈希」）：「没有口令」在这个模型里
     * 就是空哈希，调用方（设置转换、解锁比较）都按这个口径走 —— 否则
     * 「清除口令」会变成「存了一个空口令的哈希」，锁没解掉。
     */
    public static String hash(String code) {
        String normalized = code == null ? "" : code.trim();
        if (normalized.isEmpty()) return "";
        String digest = sha256(PEPPER + ":" + normalized);
        return digest == null ? "" : digest;
    }

    /**
     * 常量时间比较（防时序侧信道）。
     *
     * <p>哈希值是公开的，比较本身不泄露口令；用 {@link MessageDigest#isEqual}
     * 只是顺手做对，不为此引入额外复杂度。
     */
    public static boolean matches(String code, String storedHash) {
        if (storedHash == null || storedHash.isBlank()) return false;
        byte[] input = hash(code).getBytes(StandardCharsets.UTF_8);
        byte[] stored = storedHash.trim().getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(input, stored);
    }

    private static String sha256(String text) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            // SHA-256 是 JDK 强制实现，走到这里说明 JDK 坏了 —— 返回空让调用方按「无口令」处理
            return null;
        }
    }
}
