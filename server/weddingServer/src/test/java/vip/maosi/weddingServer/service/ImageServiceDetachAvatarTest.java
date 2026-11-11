package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.mapper.UserMapper;

import java.util.Locale;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * {@link ImageService#detachAvatarReferences(int)} 的行为契约。
 *
 * <p>钉住的是这条线上最容易被忽略的一半：<b>删图之后那些指着它的头像怎么办</b>。
 * 悬空引用不会报错，只会让界面留下透明方块 —— 而看的人会说「头像不显示」。
 *
 * <p>standalone：{@code userMapper} 用 Mockito 替掉，不碰数据库。
 *
 * @author Alex（工程师）
 */
class ImageServiceDetachAvatarTest {

    private ImageService serviceWith(UserMapper mapper) {
        ImageService service = new ImageService();
        ReflectionTestUtils.setField(service, "userMapper", mapper);
        return service;
    }

    @SuppressWarnings("unchecked")
    private static ArgumentCaptor<UpdateWrapper<User>> wrapperCaptor() {
        return ArgumentCaptor.forClass(UpdateWrapper.class);
    }

    @Test
    @DisplayName("删图时把精确指向这张图的历史头像引用置空")
    void detach_shouldClearExactImageLink() {
        UserMapper mapper = Mockito.mock(UserMapper.class);
        when(mapper.update(any(), any())).thenReturn(2);

        assertEquals(2, serviceWith(mapper).detachAvatarReferences(55));

        ArgumentCaptor<UpdateWrapper<User>> cap = wrapperCaptor();
        verify(mapper).update(eq(null), cap.capture());
        UpdateWrapper<User> w = cap.getValue();
        // 生成的 SET 片段必须是「置空」，不能是「改成某个默认值」——
        // 「没有头像」要是一个明确的、各处一致的状态
        assertTrue(w.getSqlSet().contains("NULL"), w.getSqlSet());
        assertTrue(w.getTargetSql().contains("avatar_url"), w.getTargetSql());
    }

    @Test
    @DisplayName("按精确直链匹配，不是按数字撞号（/avatar/raw/31 不能被 /image/raw/31 误伤）")
    void detach_shouldMatchExactLinkOnly() {
        UserMapper mapper = Mockito.mock(UserMapper.class);
        when(mapper.update(any(), any())).thenReturn(0);
        ImageService service = serviceWith(mapper);

        // uid 与 imageId 撞号是常事（两边都是自增），所以必须按「链接形态」区分，不能按数字
        service.detachAvatarReferences(31);

        ArgumentCaptor<UpdateWrapper<User>> cap = wrapperCaptor();
        verify(mapper).update(eq(null), cap.capture());

        // 语义层断言，不碰 paramNameValuePairs 那类 MP 内部容器（随版本漂移，一改就假红）：
        // ① 条件打在 avatar_url 上；② 绝不能用 like ——
        //    「删一张图顺带清掉一批 id 撞号的用户头像」是那种看日志发现不了的事故。
        String sql = cap.getValue().getTargetSql();
        assertTrue(sql.contains("avatar_url"), sql);
        assertFalse(sql.toUpperCase(Locale.ROOT).contains("LIKE"), "必须按精确直链匹配： " + sql);
    }

    @Test
    @DisplayName("没人引用时返回 0（条件更新仍会发出，关键是返回值如实）")
    void detach_noReference_shouldReturnZero() {
        UserMapper mapper = Mockito.mock(UserMapper.class);
        when(mapper.update(any(), any())).thenReturn(0);
        assertEquals(0, serviceWith(mapper).detachAvatarReferences(1234));
        verify(mapper, Mockito.times(1)).update(any(), any());
    }

    @Test
    @DisplayName("清理失败不挡住删除：异常被吞掉并返回 0")
    void detach_whenUpdateThrows_shouldReturnZero() {
        UserMapper mapper = Mockito.mock(UserMapper.class);
        when(mapper.update(any(), any())).thenThrow(new RuntimeException("sqlite busy"));

        // 图片此刻已经删了；把异常抛出去只会让人以为没删掉，重复点击也救不回这条路
        assertEquals(0, serviceWith(mapper).detachAvatarReferences(7));
    }
}
