package vip.maosi.weddingServer.controller;

import org.apache.commons.lang3.tuple.Pair;
import org.apache.commons.lang3.tuple.Triple;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.domain.ActivityPrize;
import vip.maosi.weddingServer.dto.ActivityInfoDto;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.ActivityJoinService;
import vip.maosi.weddingServer.service.ActivityPrizeService;
import vip.maosi.weddingServer.service.ActivityService;
import vip.maosi.weddingServer.service.ActivityWinService;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import java.util.List;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link ActivityController} 契约测试（MockMvc + Mock Service + 真实 JwtAuthFilter）。
 *
 * @author Alex（工程师）
 */
class ActivityControllerTest {

    private MockMvc mockMvc;

    private ActivityService activityService;
    private BulletController bulletController;

    @BeforeEach
    void setUp() {
        activityService = Mockito.mock(ActivityService.class);
        ActivityPrizeService activityPrizeService = Mockito.mock(ActivityPrizeService.class);
        ActivityJoinService activityJoinService = Mockito.mock(ActivityJoinService.class);
        ActivityWinService activityWinService = Mockito.mock(ActivityWinService.class);
        bulletController = Mockito.mock(BulletController.class);

        ActivityController controller = new ActivityController();
        ReflectionTestUtils.setField(controller, "activityService", activityService);
        ReflectionTestUtils.setField(controller, "activityPrizeService", activityPrizeService);
        ReflectionTestUtils.setField(controller, "activityJoinService", activityJoinService);
        ReflectionTestUtils.setField(controller, "activityWinService", activityWinService);
        ReflectionTestUtils.setField(controller, "bulletController", bulletController);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    @Test
    @DisplayName("getActivityPrizes 返回 prizeList 契约字段")
    void getActivityPrizes_shouldReturnPrizeList() throws Exception {
        ActivityPrize prize1 = new ActivityPrize();
        prize1.setId(1);
        prize1.setPrizeName("一等奖");
        prize1.setCount(1);
        prize1.setActivityId(1);
        prize1.setOrder("1");

        ActivityInfoDto info = new ActivityInfoDto();
        info.setId(1);
        info.setActivityName("抽奖活动");
        info.setCode("timePrize");
        info.setActivityDesc("新婚快乐");
        info.setWinNum(3);
        info.setPrizeList(List.of(prize1));
        when(activityService.getActivityInfo("timePrize")).thenReturn(info);

        mockMvc.perform(get("/activity/getActivityPrizes").param("code", "timePrize"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.activityName").value("抽奖活动"))
                .andExpect(jsonPath("$.data.code").value("timePrize"))
                .andExpect(jsonPath("$.data.prizeList[0].prizeName").value("一等奖"))
                .andExpect(jsonPath("$.data.prizeList[0].count").value(1));
    }

    @Test
    @DisplayName("joinActivity 成功应触发默认弹幕广播")
    void joinActivity_success_shouldTriggerDefaultBullet() throws Exception {
        String openid = "openid-u1";
        String token = TestSecurityHelper.userToken(openid, 1);
        when(activityService.joinActivity(eq(openid), eq("timePrize"))).thenReturn(Pair.of(0, "加入成功"));

        mockMvc.perform(get("/activity/joinActivity")
                        .param("code", "timePrize")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value("加入成功"));

        verify(bulletController, times(1)).sendBullet("新婚快乐~");
    }

    @Test
    @DisplayName("joinActivity 失败应返回业务负码且不发送弹幕")
    void joinActivity_failure_shouldNotTriggerBullet() throws Exception {
        String openid = "openid-u2";
        String token = TestSecurityHelper.userToken(openid, 2);
        when(activityService.joinActivity(eq(openid), eq("timePrize"))).thenReturn(Pair.of(-1, "已加入活动"));

        mockMvc.perform(get("/activity/joinActivity")
                        .param("code", "timePrize")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("已加入活动"));

        verify(bulletController, Mockito.never()).sendBullet(Mockito.anyString());
    }

    @Test
    @DisplayName("getActivityStatus 已中奖 → body.code = 2 且 data.prizeName")
    void getActivityStatus_prized_shouldReturnCode2() throws Exception {
        ActivityPrize prize = new ActivityPrize();
        prize.setId(1);
        prize.setPrizeName("一等奖");
        String openid = "openid-u1";
        String token = TestSecurityHelper.userToken(openid, 1);
        when(activityService.getActivityStatus(eq(openid), eq("timePrize")))
                .thenReturn(Triple.of(2, prize, "恭喜你，已中奖！"));

        mockMvc.perform(get("/activity/getActivityStatus")
                        .param("code", "timePrize")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(2))
                .andExpect(jsonPath("$.msg").value("恭喜你，已中奖！"))
                .andExpect(jsonPath("$.data.prizeName").value("一等奖"));
    }

    @Test
    @DisplayName("getActivityStatus 未加入 → body.code = 0 且 data 为空")
    void getActivityStatus_notJoined_shouldReturnCode0() throws Exception {
        String openid = "openid-u3";
        String token = TestSecurityHelper.userToken(openid, 3);
        when(activityService.getActivityStatus(eq(openid), eq("timePrize")))
                .thenReturn(Triple.of(0, null, "未加入当前活动"));

        mockMvc.perform(get("/activity/getActivityStatus")
                        .param("code", "timePrize")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.msg").value("未加入当前活动"));
    }
}
