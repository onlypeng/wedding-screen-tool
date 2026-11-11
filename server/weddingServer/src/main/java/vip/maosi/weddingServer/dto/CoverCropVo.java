package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 分享封面裁切结果（{@code POST /admin/api/image/crop} 的 {@code data}）。
 *
 * <p><b>为什么要把字节数回给前端</b>：微信缩略图超过 32KB 是「不显示」而不是「显示得慢」，
 * 而「不显示」在界面上看起来跟「没配图」一模一样 —— 把压缩后的真实体积摆到管理台上，
 * 配的人一眼就知道这张能不能用，不用等到转发进微信才发现。
 *
 * <p>对应 TypeScript 类型 {@code CoverCropResult}。
 *
 * @author Alex（工程师）
 */
@Data
@Accessors(chain = true)
public class CoverCropVo {

    /** 新生成的封面图 id */
    private Integer id;

    /** 封面直链（与媒体库一致的 {@code /image/raw/{id}}） */
    private String url;

    /** 压缩后的实际字节数 */
    private Integer bytes;

    /** 边长（正方形，微信建议 ≥300） */
    private Integer edge;

    /** 是否压进了字节上限（false = 已尽力压到最小但仍超限，卡片大概率不显示图） */
    private boolean withinLimit;

    /**
     * 后台是否已顺手把站点配置改指这张新图。
     *
     * <p><b>为什么必须照实回</b>：裁切是<b>服务端突变</b>（新图落库、旧图删掉、
     * 配置可能当场改指），而管理台的编辑模型是「草稿，保存才生效」——
     * 不区分这两种情况，提示文案就会替后端承诺它没做的事（「已设为封面」），
     * 用户据此不再去点保存，新封面就永远停在草稿里。
     *
     * <p>true = 配置原先指着被清掉的旧封面，后端已改指新图（不保存也生效）；
     * false = 配置原先指向别处（空 / 媒体库原图 / 外链），要等前端保存才生效。
     */
    private boolean configSynced;
}
