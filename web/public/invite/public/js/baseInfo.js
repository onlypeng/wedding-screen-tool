/**
 * 接口根地址。
 *
 * 邀请函与后端已拆分部署（邀请函属于前端，后端只提供 API），两种接法都支持：
 *   1. nginx 同域反代（推荐，见 deploy/nginx.conf）—— 默认走相对路径，无需配置
 *   2. 前后端不同域 —— 在 index.html 里于本模块之前注入后端地址：
 *        <script>window.__WEDDING_API_BASE__ = 'https://api.example.com'</script>
 *
 * 空串表示与当前页面同源。该地址同时用于微信分享卡片，
 * 因此跨域部署时它必须与公众号后台配置的 JS 安全域名一致。
 */
const injected = window.__WEDDING_API_BASE__

const apiBase =
    typeof injected === 'string' && injected ? injected.replace(/\/+$/, '') : ''

export default {
    baseUrl: apiBase
}