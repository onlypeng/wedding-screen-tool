package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import vip.maosi.weddingServer.domain.SiteSetting;
import vip.maosi.weddingServer.util.AccessCodeCrypto;

import static org.mockito.ArgumentMatchers.any;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@link SiteSettingService#savePatch} 里访问口令的明文→哈希转换：
 * 落库的 JSON 只有哈希、没有明文；空串 = 解除口令（连旧哈希一起摘）；
 * 没带 accessCode 的补丁一个字节不动这个字段。
 *
 * <p><b>为什么值得单测</b>：明文漏进库的表现不是报错，而是「备份文件里躺着
 * 邀请函的门钥匙」—— 而备份恰恰是要带出去的东西。这个转换必须在入库前一刻
 * 完成，且「清除」语义不能退化成「存一个空哈希」。
 */
class SiteSettingServiceAccessCodeTest {

    /**
     * 跑一次 savePatch，把落库的 JSON 捕获回来。
     *
     * <p>spy + 只桩 {@code rawOverride/saveOrUpdate}：这两个是 MP 的
     * TableInfo 依赖户（standalone 下跑不了真身），而「明文→哈希」的转换与
     * 深合并逻辑走真身 —— 那正是要测的东西。
     */
    private static String saveCapturing(String existingOverride, String patch) {
        final SiteSetting[] captured = new SiteSetting[1];
        SiteSettingService service = Mockito.spy(new SiteSettingService());
        Mockito.doReturn(existingOverride).when(service).rawOverride();
        Mockito.doAnswer(inv -> {
            captured[0] = inv.getArgument(0);
            return true;
        }).when(service).saveOrUpdate(any());

        service.savePatch(patch);
        assertNotNull(captured[0], "补丁应被写库");
        return captured[0].getSettingValue();
    }

    @Test
    @DisplayName("设置口令：落库 JSON 只有哈希，明文一个字节都不在")
    void savePatch_shouldStoreHashNotPlaintext() {
        String stored = saveCapturing(null, "{\"invite\":{\"accessCode\":\"5201314\"}}");

        assertTrue(stored.contains(AccessCodeCrypto.hash("5201314")), "应存哈希");
        assertFalse(stored.contains("accessCode\""), "明文键不应残留：" + stored);
        assertFalse(stored.contains("5201314"), "明文值绝不能进库：" + stored);
    }

    @Test
    @DisplayName("清除口令：旧哈希被摘掉，不是存个空值了事")
    void savePatch_blankCode_shouldRemoveHash() {
        String existing = "{\"invite\":{\"accessCodeHash\":\"" + AccessCodeCrypto.hash("5201314") + "\"}}";
        String stored = saveCapturing(existing, "{\"invite\":{\"accessCode\":\"\"}}");

        assertFalse(stored.contains("accessCodeHash"), "旧哈希应被摘掉：" + stored);
        assertFalse(stored.contains("5201314"), "明文不该出现：" + stored);
    }

    @Test
    @DisplayName("补丁不带 accessCode：已存的哈希原样保留")
    void savePatch_withoutAccessCode_shouldKeepHash() {
        String hash = AccessCodeCrypto.hash("5201314");
        String existing = "{\"invite\":{\"accessCodeHash\":\"" + hash + "\"}}";
        String stored = saveCapturing(existing, "{\"invite\":{\"layout\":\"film\"}}");

        assertTrue(stored.contains(hash), "换布局不该把口令治没了：" + stored);
        assertTrue(stored.contains("film"));
    }

    @Test
    @DisplayName("与其它字段同批保存：口令照样转换，别的字段不受伤")
    void savePatch_mixedPatch_shouldTransformOnlyCode() {
        String stored = saveCapturing(null,
                "{\"invite\":{\"layout\":\"night\",\"accessCode\":\"iloveyou\"},\"brand\":{\"groom\":\"张伟\"}}");

        assertTrue(stored.contains(AccessCodeCrypto.hash("iloveyou")));
        assertFalse(stored.contains("iloveyou"));
        assertTrue(stored.contains("night"), "别的字段照常合并");
        assertTrue(stored.contains("张伟"));
    }
}
