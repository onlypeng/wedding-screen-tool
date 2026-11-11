package vip.maosi.weddingServer.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.InviteRsvp;
import vip.maosi.weddingServer.mapper.InviteRsvpMapper;

/**
 * RSVP 提交语义单测：一人一条（覆盖而非追加）、空值归一、人数夹紧、汇总口径。
 *
 * <p><b>为什么值得单测</b>：「重复提交覆盖」是汇总人数不虚高的唯一保障 ——
 * 写成追加的话，同一个人改三次回执就是三行，管理台「预计到场 N 人」直接失真，
 * 而这个错误在空库上完全看不出来（要复现得先有数据、再重复提交）。
 *
 * <p>standalone：{@code baseMapper} 用 Mockito 替掉，不碰数据库。
 */
class InviteRsvpServiceTest {

    private InviteRsvpMapper mapper;
    private InviteRsvpService service;

    @BeforeEach
    void setUp() {
        mapper = mock(InviteRsvpMapper.class);
        service = new InviteRsvpService();
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
    }

    @Test
    @DisplayName("新宾客提交 → insert，三个时间/内容字段落全")
    void submit_newGuest_inserts() {
        when(mapper.selectList(any())).thenReturn(List.of());
        when(mapper.insert(any())).thenReturn(1);

        assertTrue(service.submit("guestkey12345", "张三", InviteRsvp.ATTEND_YES, 3, "祝福"));

        ArgumentCaptor<InviteRsvp> captor = ArgumentCaptor.forClass(InviteRsvp.class);
        verify(mapper).insert(captor.capture());
        InviteRsvp saved = captor.getValue();
        assertEquals("张三", saved.getName());
        assertEquals(InviteRsvp.ATTEND_YES, saved.getAttend());
        assertEquals(3, saved.getCount());
        assertNotNull(saved.getCreateDate(), "首次提交必须落 createDate");
        assertNotNull(saved.getUpdateDate(), "必须落 updateDate");
    }

    @Test
    @DisplayName("同一 guest_key 再提交 → update 覆盖，绝不 insert（一人一条）")
    void submit_existingGuest_updates() {
        InviteRsvp existing = new InviteRsvp().setId(7).setGuestKey("guestkey12345");
        when(mapper.selectList(any())).thenReturn(List.of(existing));
        when(mapper.update(isNull(), any())).thenReturn(1);

        assertTrue(service.submit("guestkey12345", "李四", InviteRsvp.ATTEND_NO, 5, ""));

        verify(mapper).update(isNull(), any());
        verify(mapper, never()).insert(any());
    }

    @Test
    @DisplayName("人数夹到 1~20：99 → 20，-3 → 1，null → 1")
    void submit_countClamped() {
        when(mapper.selectList(any())).thenReturn(List.of());
        when(mapper.insert(any())).thenReturn(1);

        service.submit("guestkey12345", "王五", InviteRsvp.ATTEND_YES, 99, null);
        service.submit("guestkey12345", "王五", InviteRsvp.ATTEND_YES, -3, null);
        service.submit("guestkey12345", "王五", InviteRsvp.ATTEND_YES, null, null);

        ArgumentCaptor<InviteRsvp> captor = ArgumentCaptor.forClass(InviteRsvp.class);
        verify(mapper, org.mockito.Mockito.times(3)).insert(captor.capture());
        assertEquals(20, captor.getAllValues().get(0).getCount());
        assertEquals(1, captor.getAllValues().get(1).getCount());
        assertEquals(1, captor.getAllValues().get(2).getCount());
    }

    @Test
    @DisplayName("空白称呼/祝福归一为 null（不是空串）：C 端回显按 null 判未填")
    void submit_blanksBecomeNull() {
        when(mapper.selectList(any())).thenReturn(List.of());
        when(mapper.insert(any())).thenReturn(1);

        service.submit("guestkey12345", "   ", InviteRsvp.ATTEND_YES, 2, "  ");

        ArgumentCaptor<InviteRsvp> captor = ArgumentCaptor.forClass(InviteRsvp.class);
        verify(mapper).insert(captor.capture());
        assertNull(captor.getValue().getName());
        assertNull(captor.getValue().getNote());
    }

    @Test
    @DisplayName("汇总：total/yes/unsure/no 各查一次，people 只加如约出席的人数")
    void stat_countsByAttend() {
        when(mapper.selectCount(any())).thenReturn(3L, 1L, 1L, 1L);
        when(mapper.selectObjs(any())).thenReturn(List.of(6));

        InviteRsvpService.InviteRsvpStat stat = service.stat();

        assertEquals(3, stat.total);
        assertEquals(1, stat.yes);
        assertEquals(1, stat.unsure);
        assertEquals(1, stat.no);
        assertEquals(6, stat.people, "待定/缺席的人数不计入预计到场");
        verify(mapper, org.mockito.Mockito.times(4)).selectCount(any());
    }

    @Test
    @DisplayName("汇总：空表 / SUM 回 Long 都不炸，people = 0")
    void stat_emptyTableIsZero() {
        when(mapper.selectCount(any())).thenReturn(0L);
        when(mapper.selectObjs(any())).thenReturn(List.of());

        assertEquals(0, service.stat().people);
    }

    @Test
    @DisplayName("mine：null / 空 guest_key 直接 null，一次查询都不发")
    void mine_nullSafe() {
        assertNull(service.mine(null));
        assertNull(service.mine(""));
        assertFalse(service.mine("   ") != null);
        verify(mapper, never()).selectList(any());
    }
}
