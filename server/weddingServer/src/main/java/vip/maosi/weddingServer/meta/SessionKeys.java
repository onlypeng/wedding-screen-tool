package vip.maosi.weddingServer.meta;

public enum SessionKeys {
    /**
     * 现场大屏连接集合（默认）：计入「在线大屏台数」。
     */
    WEDDING_SHOW,
    /**
     * 管理台观察会话集合（{@code /ws/weddingShow?role=admin}）。
     *
     * <p>管理台连的是同一条 WS 通道，但挂到独立会话键上：它<b>不计入</b>大屏在线台数
     * （否则一开管理台就凭空多出一台「在线大屏」），只用于接收服务端的状态推送
     * （{@code CONSOLE_STATUS}）与大屏上行转发（{@code MEDIA_STATE}）。
     */
    ADMIN_WATCH,
    /**
     * 预览窗会话集合（{@code /ws/weddingShow?role=preview}，管理台「大屏实时预览」iframe）。
     *
     * <p>预览窗与大屏跑同一份页面代码，只是以独立身份接入：它<b>计入</b>
     * {@code status.previews}、但<b>不计入</b> {@code status.online}（预览窗是本机镜像，
     * 不是现场大屏），也<b>不作为控制器消费者</b>（不续期 ACTIVE/IDLE/FROZEN 生命周期）。
     *
     * <p>与 {@link #ADMIN_WATCH} 不同：预览窗要「所见即所得」地镜像现场，因此服务端向
     * {@link #WEDDING_SHOW} 广播指令时会一并投递给预览窗（见
     * {@code SessionManagerUtils#sendMessageToAll}）；但它自身<b>不产生</b>运行态——
     * 上行一律被忽略（真实大屏才是唯一真相源）。
     */
    SCREEN_PREVIEW
}
