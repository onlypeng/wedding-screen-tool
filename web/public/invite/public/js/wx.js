/**
 * 微信 JS-SDK 分享卡片配置。
 *
 * 只用到一个接口，所以不引 jQuery（原来靠 $.get，导致 modern/chinese/ins
 * 三个布局页都得加载 90KB 的 jquery.js，而页面自身逻辑全是原生 API）。
 *
 * 不在微信内置浏览器时直接跳过；请求失败也只退化成微信默认分享样式，
 * 不影响邀请函本身的展示与播放。
 */
import baseInfo from "./baseInfo.js"

const api = baseInfo.baseUrl + "/wxconfig/getH5Config"

async function setup() {
    // 非微信环境里 wx.config 没有意义，省掉一次请求
    if (!/MicroMessenger/i.test(navigator.userAgent)) return

    let res
    try {
        const resp = await fetch(api + "?url=" + encodeURIComponent(window.location.href), {
            credentials: "same-origin"
        })
        if (!resp.ok) return
        const body = await resp.json()
        res = body && body.data
    } catch (e) {
        // 后端还没起 / 网络不通：分享卡片退化微信默认样式，不影响邀请函
        return
    }
    if (!res || typeof wx === "undefined") return

    wx.config({
        debug: false,
        appId: res.appid,
        timestamp: res.timestamp,
        nonceStr: res.nonceStr,
        signature: res.signature,
        jsApiList: ["updateAppMessageShareData", "updateTimelineShareData"]
    })

    // 两个分享接口共用同一份文案，合并成一个 wx.ready（原来注册了两遍）
    wx.ready(function () {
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
