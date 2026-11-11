/**
 * 微信 JS-SDK 配置：分享卡片 + 一键导航（`openLocation`）。
 *
 * 只用两个接口，所以不引 jQuery（原来靠 $.get，导致 modern/chinese/ins
 * 三个布局页都得加载 90KB 的 jquery.js，而页面自身逻辑全是原生 API）。
 *
 * 不在微信内置浏览器时直接跳过；请求失败也只退化成微信默认分享样式，
 * 不影响邀请函本身的展示与播放。
 *
 * <h3>★ 为什么要把「就绪状态」暴露成全局（2026-11-05）</h3>
 * 微信内**唯一**能真正拉起地图 App 的官方路径是 `wx.openLocation`：
 * 它打开微信内置地图页，那里有「导航」入口，点了才会列出手机里装的地图并拉起。
 * 网页自己发的 `amapuri://` `baidumap://` 一律被微信拦掉（静默失败，没有任何提示）。
 *
 * 但 `invite-nav.js` 是普通 IIFE（不是 ES module），没法 `import` 到这里；
 * 于是把结果挂到 `window.__WX_SDK__`，导航模块点按钮时读它决定走哪条路：
 *   `ok: true`  → 直接 `wx.openLocation`
 *   `ok: false` → 退回「复制地址 / 在浏览器打开」面板
 */
import baseInfo from "./baseInfo.js"

const api = baseInfo.baseUrl + "/wxconfig/getH5Config"

/**
 * 状态桥。`ok=false` 时 `reason` 说明卡在哪一步，导航调试面板（`?__navdebug=1`）
 * 会把它打出来 —— 微信内调不起来时，这一行就能区分「没配公众号」「签名失败」「SDK 没加载」。
 */
function publish(ok, reason) {
    window.__WX_SDK__ = { ok: !!ok, reason: reason || "", at: Date.now() }
}
publish(false, "pending")

/**
 * 取签名配置。
 *
 * 两点必须注意：
 *   · `url` 要**去掉 hash**：微信签名的 url 是「当前网页 URL（不含 # 及其后面部分）」，
 *     带 hash 会算出不一致的签名，症状是 `wx.config` 报 invalid signature；
 *   · 必须加**超时**：后端这一步要回调微信换 jsapi_ticket，网络不通时会一直挂着，
 *     页面没报错也没结果，看着像「什么都没发生」。
 */
async function fetchConfig() {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 3500)
    try {
        const url = window.location.href.split("#")[0]
        const resp = await fetch(api + "?url=" + encodeURIComponent(url), {
            credentials: "same-origin",
            signal: ctrl.signal,
        })
        if (!resp.ok) return null
        const body = await resp.json()
        return body && body.data
    } catch (e) {
        return null
    } finally {
        clearTimeout(timer)
    }
}

async function setup() {
    // 非微信环境里 wx.config 没有意义，省掉一次请求
    if (!/MicroMessenger/i.test(navigator.userAgent)) {
        publish(false, "not-wechat")
        return
    }
    if (typeof wx === "undefined") {
        publish(false, "no-sdk")
        return
    }

    const res = await fetchConfig()
    if (!res || !res.appid || !res.signature) {
        publish(false, "no-signature")
        return
    }

    wx.config({
        debug: false,
        appId: res.appid,
        timestamp: res.timestamp,
        nonceStr: res.nonceStr,
        signature: res.signature,
        /*
          openLocation 必须在这里声明，否则调用时微信直接拒绝（且不给明显报错）。
          ⚠️ 公众号后台的「JS接口安全域名」必须包含当前域名，否则整份 config 都失败。
        */
        jsApiList: ["updateAppMessageShareData", "updateTimelineShareData", "openLocation"]
    })

    wx.error(function (e) {
        publish(false, "config-error:" + ((e && (e.errMsg || e.message)) || ""))
    })

    // 两个分享接口共用同一份文案，合并成一个 wx.ready（原来注册了两遍）
    wx.ready(function () {
        publish(true, "ready")
        wx.updateAppMessageShareData({
            title: res.title,
            desc: res.desc,
            link: res.link,
            imgUrl: res.imgUrl
        })
        wx.updateTimelineShareData({
            title: res.title,
            link: res.link,
            imgUrl: res.imgUrl
        })
    })
}

setup()
