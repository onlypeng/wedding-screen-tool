package vip.maosi.weddingServer.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;

/**
 * 过滤器注册配置。
 *
 * <p>负责：
 * <ul>
 *   <li>注册 {@link JwtProp} 配置属性；</li>
 *   <li>创建 {@link JwtAuthFilter} Bean；</li>
 *   <li>将 {@link JwtAuthFilter} 通过 {@link FilterRegistrationBean} 注册到 {@code /*}，
 *       顺序置于 CORS 之后。</li>
 * </ul>
 *
 * <p>明确不引入 {@code spring-boot-starter-security}。
 *
 * @author Alex（工程师）
 */
@Configuration
@EnableConfigurationProperties(JwtProp.class)
public class FilterConfig {

    /**
     * JWT 鉴权过滤器 Bean。
     *
     * @param jwtProp         JWT 配置
     * @param jwtTokenService JWT 服务
     * @return 过滤器实例
     */
    @Bean
    public JwtAuthFilter jwtAuthFilter(JwtProp jwtProp, JwtTokenService jwtTokenService) {
        return new JwtAuthFilter(jwtProp, jwtTokenService);
    }

    /**
     * 注册 JWT 过滤器到所有路径，顺序在 CORS 之后。
     *
     * @param jwtAuthFilter JWT 过滤器
     * @return 过滤器注册信息
     */
    @Bean
    public FilterRegistrationBean<JwtAuthFilter> jwtAuthFilterRegistration(JwtAuthFilter jwtAuthFilter) {
        final FilterRegistrationBean<JwtAuthFilter> registration = new FilterRegistrationBean<>(jwtAuthFilter);
        registration.addUrlPatterns("/*");
        // CORS 使用 HIGHEST_PRECEDENCE，这里取较低优先级，保证 CORS 先执行。
        registration.setOrder(Ordered.LOWEST_PRECEDENCE - 1000);
        registration.setName("jwtAuthFilter");
        return registration;
    }
}
