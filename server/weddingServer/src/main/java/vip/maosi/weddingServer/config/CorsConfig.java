package vip.maosi.weddingServer.config;

import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;


/**
 * CORS 配置。
 *
 * <p>显式放行 {@code Authorization} 请求头（鉴权）与 Origin/方法，保持
 * {@code allowCredentials(true)}，并将 CORS 过滤器顺序设为最高，确保 401/403
 * 等由 {@code JwtAuthFilter} 提前写回的响应也带上 CORS 头。
 *
 * @author MaoSi-Amor
 */
@Configuration
public class CorsConfig {

    private CorsConfiguration buildConfig() {
        CorsConfiguration corsConfiguration = new CorsConfiguration();
        corsConfiguration.addAllowedOriginPattern("*");
        corsConfiguration.addAllowedHeader("*");
        // 显式放行鉴权头（* 已覆盖，但显式声明以表达意图）
        corsConfiguration.addAllowedHeader("Authorization");
        corsConfiguration.addAllowedMethod("*");
        corsConfiguration.setAllowCredentials(true);
        return corsConfiguration;
    }

    @Bean
    public CorsFilter corsFilter() {
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", buildConfig());
        return new CorsFilter(source);
    }

    /**
     * 以最高优先级注册 CORS 过滤器，保证其先于 {@code JwtAuthFilter} 执行。
     *
     * @param corsFilter CORS 过滤器
     * @return 过滤器注册信息
     */
    @Bean
    public FilterRegistrationBean<CorsFilter> corsFilterRegistration(CorsFilter corsFilter) {
        FilterRegistrationBean<CorsFilter> registration = new FilterRegistrationBean<>(corsFilter);
        registration.addUrlPatterns("/*");
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE);
        registration.setName("corsFilter");
        return registration;
    }

}
