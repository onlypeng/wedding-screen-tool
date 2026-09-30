package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 登录响应载荷（放在统一响应体的 {@code data} 字段中）。
 *
 * <p>前端读取 {@code res.data.token}。结构对应架构文档 §3.2 / §5.6。
 * 对应 TypeScript 类型 {@code LoginResult { token, openid?, role, expiresIn }}。
 *
 * <ul>
 *   <li>silentLogin / login（USER）：{@code {token, openid, role:"USER", expiresIn:604800}}</li>
 *   <li>manage login（ADMIN）：{@code {token, role:"ADMIN", expiresIn:7200}}（openid 为空）</li>
 * </ul>
 *
 * @author Alex（工程师）
 */
@Data
@Accessors(chain = true)
public class LoginVo {

    /** JWT Token。 */
    private String token;

    /** 用户 openid（仅 USER 角色有值）。 */
    private String openid;

    /** 角色：USER / ADMIN。 */
    private String role;

    /** 有效期（秒）。 */
    private Long expiresIn;
}
