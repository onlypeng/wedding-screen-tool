package vip.maosi.weddingServer.response;

public enum DefinedCode {
    SUCCESS(200, "成功"),
    ERROR(400, "失败"),
    NOUSER(401, "登录授权失败"),
    AUTHERROR(403, "拒绝访问"),
    TIMEOUT(404, "没有找到资源"),
    SERVERERROR(500, "服务器内部错误"),
    /**
     * 未授权（Token 缺失 / 非法 / 过期）。语义与 NOUSER 一致，命名更明确。
     */
    UNAUTHORIZED(401, "未登录或登录已过期，请重新登录"),
    /**
     * 无权访问（角色不匹配，如 USER Token 访问 ADMIN 接口）。
     */
    FORBIDDEN(403, "无权访问"),
    BULLET(1, "发送弹幕"),
    UPDATE_IMG(2, "展示图片"),
    /** 清空大屏上正在飘的弹幕（瞬时命令，不记状态） */
    CLEAR_BULLET(3, "清空弹幕"),
    /** 大屏展示 / 关闭主持人公告（同时写运行态） */
    ANNOUNCE(4, "主持人公告"),
    /** 大屏展示 / 关闭中奖名单（同时写运行态） */
    SHOW_WINNERS(5, "展示中奖名单"),
    /** 切换观众弹幕开关（同时写运行态，data = "true"/"false"） */
    BULLET_SWITCH(6, "弹幕开关"),
    /**
     * 播放 / 停止推送视频（瞬时指令，二期），data 为 JSON：
     * {@code {url, mode, name, loop, muted, pauseMusic}}。url 为空表示停止播放；
     * mode 取 {@code full}（整屏铺满，z30）/ {@code window}（居中窗口，z20）。
     */
    VIDEO(7, "播放/停止视频"),
    /**
     * 环节切换（二期），data 为 JSON：{cueId, action, restore?}。action 取 start / stop；
     * stop 时可选带 restore（切入前空闲态快照），各屏据此幂等回落。
     * 大屏收到后按 {@code /config/public} 的 cue 段展开该环节的绑定（音乐 / 媒体 / 公告 / 弹幕）。
     */
    CUE(8, "环节切换"),
    /**
     * 照片墙进度上报（三期，<b>上行</b>）：大屏 → 服务端 → 管理台，data 为 JSON：
     * {@code {hash, index, fx, ts}}（至少含 {@code index}，0 起）。服务端收到后存运行态
     * （{@code SiteRuntimeState.Live.screenProgress}，供 {@code status.photoIndex} 与
     * {@code live-state} 对齐），并原样转发给管理台会话（ADMIN_WATCH）。
     * <b>只转发给管理台，绝不回显给大屏自身</b>。
     */
    PROGRESS(9, "照片墙进度上报"),
    /**
     * 媒体播放跳转（瞬时指令，一期），data 为 JSON：{type, current}。
     * type 取 {@code music}（背景音乐歌单）/ {@code video}（正在推送的视频）；
     * current 为目标秒数。管理台进度条拖动后发这里，大屏把播放头拨过去。
     */
    MEDIA_SEEK(10, "媒体跳转"),
    /**
     * 推送指定音乐（瞬时指令，一期），data 为 JSON：{url, name}。
     * 管理台点一下，所有在线大屏立刻切到这首歌（歌单让位）；url 为空表示停止推送。
     */
    MUSIC_PUSH(11, "推送音乐"),
    /**
     * 背景音乐远程控制（瞬时指令，一期），data 为 JSON：{action}。
     * action 取 prev / next / pause / resume / stop。管理台走带按钮发这里。
     */
    MUSIC_CTRL(12, "音乐控制"),
    /**
     * 推送视频的远程控制（瞬时指令，二期），data 为 JSON：{action}。
     * action 取 prev / next / pause / resume / stop；管理台视频控制台走带按钮发这里。
     */
    VIDEO_CTRL(13, "视频控制"),
    /**
     * 照片墙自动轮播暂停 / 继续 / 跳转（瞬时指令，一期），data 为 JSON：{action, index?}。
     * action 取 pause / resume / jump；jump 时立即跳第 index 张。
     */
    PHOTO_CTRL(14, "照片墙控制"),
    /**
     * 缓存大屏资源（三期，管理台→大屏，无 data）：通知所有在线大屏把「现在要用到的资源」
     * （照片墙照片 / 背景音乐 / 推送视频）预取进浏览器缓存。<b>幂等</b>：已缓存的自动跳过，
     * 只补差额；大屏一边预取一边经上行回报进度（{@link #MEDIA_STATE} 的 {@code cache} 段）。
     */
    CACHE_SYNC(15, "缓存大屏资源"),
    /**
     * 清理大屏资源缓存（三期，管理台→大屏，无 data）：婚礼结束 / 换场地时清空大屏本地缓存。
     * 服务端同时清空运行态里的 {@code cacheState}（状态带回落到「无缓存进度」）。
     */
    CACHE_CLEAR(16, "清理资源缓存"),
    /**
     * 媒体状态上报（一期，上行）：大屏 → 服务端 → 管理台，data 为 JSON：{music:{...}, video:{...}}。
     * 服务端收到后存运行态（进度条用）并转发给管理台会话（ADMIN_WATCH）。
     */
    MEDIA_STATE(17, "媒体状态上报"),
    /**
     * 心跳（客户端 → 后端，上行；任何角色都发，后端<b>不回</b>）。
     *
     * <p>服务端不处理它的内容，只在收到**任何一帧**时续期「这块连接还活着」
     * （见 {@code SessionManagerUtils} 的活跃窗口）。掉线的屏不会发 WebSocket 关闭帧，
     * 只能靠「多久没听到它说话」把它从在线台数里剔掉；而判断必须只看上行——
     * 服务端自己的广播不算数，否则「一直在给它发消息」就等于「它一直活着」，
     * 掉线的屏永远出不了在线列表（实测踩过）。
     */
    PING(18, "心跳"),
    /**
     * 管理台状态推送（后端 → 管理台，data 为 ScreenStatusDto 的 JSON）。
     * 管理台在 WS 通道（role=admin）上订阅本 code，刷新状态带 / 按钮文案 / 开关态。
     */
    CONSOLE_STATUS(20, "控制台状态"),
    /**
     * <b>大屏状态快照</b>（后端 → 所有大屏与预览窗，data 为 {@code ScreenSnapshotDto} 的 JSON）。
     *
     * <p>这是「大屏服务持有唯一权威状态」的落地通道：广播的对象是<b>状态本身</b>而不是「动作」。
     * 现场大屏与控制台预览窗收到的是<b>同一份</b>快照（{@code SessionManagerUtils} 在大屏广播时
     * 会镜像一份给 {@code SCREEN_PREVIEW}），因此两者逐帧一致；任何一块屏刷新 / 重连后，
     * 只要拿到最新快照就能对齐，不再出现「瞬时指令丢失、画面回到默认态」。
     *
     * <p>与既有 code 的关系：1~17 的语义<b>一个未改</b>（旧大屏照常工作），本 code 是新增通道；
     * 旧大屏对未知 code 静默忽略，不会被打挂。
     */
    SCREEN_SNAPSHOT(21, "大屏状态快照"),
    /**
     * 摇一摇实时状态（服务端 → 大屏 / 管理台），data 为 {@code ShakeStateDto} 的 JSON。
     *
     * <p>由 {@code ShakeService} 按节流窗口（500ms）广播：摇一摇是高频上报的集体游戏，
     * 若每来一次上报就递增快照 rev 并全量广播，会把大屏的渲染节奏彻底压垮。
     * 因此走独立通道、不进快照；断线重连由大屏/小程序拉 {@code GET /shake/state} 对齐。
     */
    SHAKE(23, "摇一摇状态"),
    /**
     * 默契问答实时状态（服务端 → 大屏 / 管理台），data 为 {@code QuizStateDto} 的 JSON。
     *
     * <p>与 {@link #SHAKE} 同一套路：司仪开题后宾客抢答，服务端按节流窗口广播题目与答对榜；
     * 不进快照，断线重连拉 {@code GET /quiz/state} 对齐。
     */
    QUIZ(24, "默契问答"),
    /**
     * 接福气实时状态（服务端 → 大屏 / 管理台），data 为 {@code CatchStateDto} 的 JSON。
     *
     * <p>司仪开一轮，手机上飘落福袋，点击得分；服务端按节流窗口广播福气榜。
     */
    CATCH(25, "接福气"),
    /**
     * 心动投票实时状态（服务端 → 大屏 / 管理台），data 为 {@code VoteStateDto} 的 JSON。
     *
     * <p>司仪发起二选一，宾客投票；大屏实时出比例柱状图。
     */
    VOTE(26, "心动投票");

    private int code;
    private String msg;

    DefinedCode(int code, String msg) {
        this.code = code;
        this.msg = msg;
    }

    public int getCode() {
        return code;
    }

    public void setCode(int code) {
        this.code = code;
    }

    public String getMsg() {
        return msg;
    }

    public void setMsg(String msg) {
        this.msg = msg;
    }
}
