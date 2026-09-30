package vip.maosi.weddingServer.response;

public class RGenerator {
    public static <T> ResEntity<T> resSuccess() {
        return new ResEntity<T>().setCode(DefinedCode.SUCCESS.getCode())
                .setMsg(DefinedCode.SUCCESS.getMsg());
    }

    public static <T> ResEntity<T> resSuccess(T data) {
        return new ResEntity<T>().setCode(DefinedCode.SUCCESS.getCode())
                .setMsg(DefinedCode.SUCCESS.getMsg())
                .setData(data);
    }

    public static <T> ResEntity<T> resSuccess(String message, T data) {
        return new ResEntity<T>().setCode(DefinedCode.SUCCESS.getCode())
                .setMsg(message)
                .setData(data);
    }

    public static <T> ResEntity<T> resFail() {
        return new ResEntity<T>().setCode(DefinedCode.ERROR.getCode())
                .setMsg(DefinedCode.ERROR.getMsg());
    }

    public static <T> ResEntity<T> resFail(String msg) {
        return new ResEntity<T>().setCode(DefinedCode.ERROR.getCode())
                .setMsg(msg);
    }

    public static <T> ResEntity<T> resCustom(int code, String msg) {
        return new ResEntity<T>().setCode(code).setMsg(msg);
    }

    public static <T> ResEntity<T> resCustom(int code, String msg, T data) {
        return new ResEntity<T>().setCode(code).setMsg(msg).setData(data);
    }

    /**
     * 未授权统一响应体（配合 HTTP 401）。
     *
     * @return {@code {code:401, msg:"未登录或登录已过期，请重新登录", data:null}}
     */
    public static <T> ResEntity<T> resUnauthorized() {
        return new ResEntity<T>().setCode(DefinedCode.UNAUTHORIZED.getCode())
                .setMsg(DefinedCode.UNAUTHORIZED.getMsg());
    }

    /**
     * 越权统一响应体（配合 HTTP 403）。
     *
     * @return {@code {code:403, msg:"无权访问", data:null}}
     */
    public static <T> ResEntity<T> resForbidden() {
        return new ResEntity<T>().setCode(DefinedCode.FORBIDDEN.getCode())
                .setMsg(DefinedCode.FORBIDDEN.getMsg());
    }
}
