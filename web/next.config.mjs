/** @type {import('next').NextConfig} */

// 开发期把「后端路径」代理到 Boot 端口（docs/06 §13.1 第 1 处）。
// 邀请函静态模板以同源相对路径请求 /config/public.js、/wxconfig/… ，
// 由这里转发到后端，避免跨域与 Cookie/Token 问题；生产同域反代同理。
// 本地兜底 8899：本机 8888 被主仓库后端占用；实际值以 NEXT_PUBLIC_API_BASE_URL 为准。
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8899').replace(/\/+$/, '');

const nextConfig = {
  reactStrictMode: true,
  // 多实例友好：默认 `.next`，可用 NEXT_DIST_DIR 隔离到 `.next-3100` 等。
  // 项目曾两次因两个 dev 进程共用同一个 `.next` 目录互相踩踏（构建产物/类型缓存打架）。
  distDir: process.env.NEXT_DIST_DIR || '.next',
  async rewrites() {
    return [
      // 公开配置（含解析期同步加载的 /config/public.js）
      { source: '/config/:path*', destination: `${API_BASE}/config/:path*` },
      // 曲库音频（/media/list、/media/raw/{id}）
      { source: '/media/:path*', destination: `${API_BASE}/media/:path*` },
      // 图片直链
      { source: '/image/raw/:path*', destination: `${API_BASE}/image/raw/:path*` },
      // 管理台 API（同源部署模式下用；跨域直连走 NEXT_PUBLIC_API_BASE_URL）
      { source: '/admin/api/:path*', destination: `${API_BASE}/admin/api/:path*` },
      // 微信 H5 分享签名（邀请函模板 wx.js / 经典页 WxShare 都可能走同源）
      { source: '/wxconfig/:path*', destination: `${API_BASE}/wxconfig/:path*` },
      // 大屏 WebSocket 的 HTTP 入口（真正升级需由部署层反代，见 deploy-checklist.md）
      { source: '/ws/:path*', destination: `${API_BASE}/ws/:path*` },
    ];
  },
};

export default nextConfig;
