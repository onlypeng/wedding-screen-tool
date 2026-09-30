package vip.maosi.weddingServer.meta;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import vip.maosi.weddingServer.domain.SiteSetting;
import vip.maosi.weddingServer.service.SiteSettingService;

import java.util.Date;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatNoException;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * {@link SiteRuntimeState} 环节激活态持久化测试（docs/08 §4.4 + §8.2 SC2-BE-2 硬验收）。
 * 覆盖：cueActive/cueRestore 的读写、null 防御、persist v2 落库（含 cue 字段），
 * 以及「重启后从库恢复」——用 mock 的 SiteSettingService 模拟落库→重载闭环。
 *
 * @author Alex（工程师，SC2-BE-2）
 */
class SiteRuntimeStateCueTest {

    @Test
    @DisplayName("cueActive / cueRestore 默认空串；写入后立即可读；null 防御为空串")
    void cueFields_readWriteNullSafe() {
        SiteRuntimeState state = new SiteRuntimeState();
        assertThat(state.getCueActive()).isEmpty();
        assertThat(state.getCueRestore()).isEmpty();

        state.setCueActive("ring");
        state.setCueRestore("{\"announce\":\"x\"}");
        assertThat(state.getCueActive()).isEqualTo("ring");
        assertThat(state.getCueRestore()).contains("announce");

        state.setCueActive(null);
        state.setCueRestore(null);
        assertThat(state.getCueActive()).isEmpty();
        assertThat(state.getCueRestore()).isEmpty();
    }

    @Test
    @DisplayName("persist v2：cueActive/cueRestore 一并落库（重启不丢）")
    void persist_writesCueFields() {
        SiteSettingService svc = mock(SiteSettingService.class);
        SiteRuntimeState state = new SiteRuntimeState();
        state.setSiteSettingService(svc);

        state.setCueActive("bride");
        state.setCueRestore("{\"bulletEnabled\":true}");

        ArgumentCaptor<SiteSetting> captor = ArgumentCaptor.forClass(SiteSetting.class);
        Mockito.verify(svc, Mockito.atLeastOnce()).saveOrUpdate(captor.capture());
        String json = captor.getValue().getSettingValue();
        assertThat(json).contains("\"version\":2").contains("\"cueActive\":\"bride\"")
                .contains("\"cueRestore\":\"{\\\"bulletEnabled\\\":true}\"");
    }

    @Test
    @DisplayName("重启恢复：从库读回的 cueActive/cueRestore 复原（loadFromDb）")
    void loadFromDb_restoresCueFields() {
        // 第一次运行：写入并捕获落库 JSON
        SiteSettingService svc = mock(SiteSettingService.class);
        SiteRuntimeState first = new SiteRuntimeState();
        first.setSiteSettingService(svc);
        first.setCueActive("ceremony");
        first.setCueRestore("{\"announce\":\"X\"}");
        ArgumentCaptor<SiteSetting> captor = ArgumentCaptor.forClass(SiteSetting.class);
        Mockito.verify(svc, Mockito.atLeastOnce()).saveOrUpdate(captor.capture());
        String persisted = captor.getValue().getSettingValue();

        // 模拟重启：新实例 + 从库读到持久化 JSON
        when(svc.getById(SiteRuntimeState.RUNTIME_KEY))
                .thenReturn(new SiteSetting(SiteRuntimeState.RUNTIME_KEY, persisted, new Date()));
        SiteRuntimeState restarted = new SiteRuntimeState();
        restarted.setSiteSettingService(svc);
        restarted.loadFromDb();

        assertThat(restarted.getCueActive()).isEqualTo("ceremony");
        assertThat(restarted.getCueRestore()).contains("announce");
    }

    @Test
    @DisplayName("无持久层时 persist 静默跳过，不抛异常")
    void persist_withoutPersistenceLayer_shouldNotThrow() {
        SiteRuntimeState state = new SiteRuntimeState();
        assertThatNoException().isThrownBy(() -> {
            state.setCueActive("ring");
            state.setCueRestore("{}");
        });
    }
}
