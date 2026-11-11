package vip.maosi.weddingServer.dto;

import lombok.Data;

/**
 * {@code POST /manage/login} 的请求体：管理密码走 body，不再走 URL query。
 *
 * <p><b>为什么改</b>：GET 查询串里的口令会原样落进 access log、浏览器历史、
 * 反向代理日志与任何中间设备 —— 同类产品的普遍做法就是 POST + 表单体。
 * 路径不变（{@code /manage/login}），4 份 yaml 的白名单登记无需跟着动。
 *
 * <p>空密码由控制器显式判据返回业务码（与「服务端未配置密码」同一套路），
 * 不走 Bean Validation —— 本项目的错误统一走 {@code {code,msg}} 信封。
 *
 * @author Alex（工程师）
 */
@Data
public class ManageLoginPayload {

    /** 管理密码。 */
    private String pwd;
}
