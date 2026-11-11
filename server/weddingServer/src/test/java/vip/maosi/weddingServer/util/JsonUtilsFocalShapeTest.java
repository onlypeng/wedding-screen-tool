package vip.maosi.weddingServer.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import vip.maosi.weddingServer.dto.PublicConfigDto;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link JsonUtils#normalizePhotoFocal} 形状归一化测试。
 *
 * <p>{@code invite.photoFocal} 由扁平的 {@code {槽位号:{x,y,s}}} 改成按模板分桶的
 * {@code {模板:{槽位号:{x,y,s}}}}（同一个槽位号在不同模板里相框形状不同，共用会歪）。
 * 这条改造有个必须钉住的副作用：
 *
 * <p><b>库里留着旧形状时，不归一化会让整份 {@code PublicConfigDto} 反序列化失败</b>，
 * 而 {@code SiteSettingService.mergeInto} 的兜底是「失败就返回 yaml 默认」——
 * 结果是连同地图 Key、品牌文案在内一整份后台保存值全部失效。下面的 [0] 项就是这条
 * 反向验证：证明「没有归一化」确实会炸，这条检查器才不是摆设。
 *
 * @author Alex（工程师，相册焦点按模板分桶）
 */
class JsonUtilsFocalShapeTest {

    /*
      样例一律用 text block 写：这部分 JSON 嵌套三层，拼字符串时被括号咬过一次
      （photoFocal 提前闭合，旧键挂到 invite 上去了，测出来是「没折叠」而不是结构错）。
     */
    /** 旧扁平形 */
    private static final String LEGACY = """
            {"invite":{"layout":"modern","photoFocal":{
              "3":{"x":37.5,"y":60,"s":1.2}
            }}}""";

    /** 新分桶形 */
    private static final String BUCKETED = """
            {"invite":{"layout":"modern","photoFocal":{
              "modern":{"3":{"x":10,"y":20,"s":1}}
            }}}""";

    @Test
    @DisplayName("[0] 反向验证：不做归一化，旧形状确实让整份 DTO 反序列化失败")
    void legacyShapeBreaksDeserialization() {
        // 这正是「不修就会炸」的证据 —— 若哪天这条绿了，说明归一化可以删了
        assertThat(JsonUtils.nodeTo(JsonUtils.readTree(LEGACY), PublicConfigDto.class)).isNull();
    }

    @Test
    @DisplayName("[1] 旧扁平形折叠到当前模板名下，其余字段不受影响")
    void legacyFoldedIntoCurrentLayout() {
        var node = JsonUtils.normalizePhotoFocal(JsonUtils.readTree(LEGACY));
        var dto = JsonUtils.nodeTo(node, PublicConfigDto.class);

        assertThat(dto).isNotNull();
        assertThat(dto.getInvite().getLayout()).isEqualTo("modern");
        // 落在 modern 桶下，值原样保留（不能把人家调好的焦点丢了）
        var bucket = dto.getInvite().getPhotoFocal().get("modern");
        assertThat(bucket).isNotNull();
        assertThat(bucket.get("3")).isNotNull();
        assertThat(bucket.get("3").getX()).isEqualTo(37.5);
        assertThat(bucket.get("3").getY()).isEqualTo(60.0);
        assertThat(bucket.get("3").getS()).isEqualTo(1.2);
        // 顶层不该残留扁平的槽位键
        assertThat(dto.getInvite().getPhotoFocal()).doesNotContainKey("3");
    }

    @Test
    @DisplayName("[2] 已经是分桶形时原样返回（不动数据，也不会被重复套一层）")
    void bucketedLeftAsIs() {
        var node = JsonUtils.normalizePhotoFocal(JsonUtils.readTree(BUCKETED));
        var dto = JsonUtils.nodeTo(node, PublicConfigDto.class);

        assertThat(dto).isNotNull();
        assertThat(dto.getInvite().getPhotoFocal()).containsOnlyKeys("modern");
        assertThat(dto.getInvite().getPhotoFocal().get("modern").get("3").getX()).isEqualTo(10.0);
    }

    @Test
    @DisplayName("[3] 新旧并存：新值优先，旧值补缺（不用旧存档覆盖正在用的那一版）")
    void mixedKeepsNewValue() {
        // garden 桶里已有新形槽 1，同时外层还留着旧形槽 1 / 槽 5
        String mixed = """
                {"invite":{"layout":"garden","photoFocal":{
                  "garden":{"1":{"x":11,"y":12,"s":1}},
                  "1":{"x":99,"y":99,"s":3},
                  "5":{"x":50,"y":40,"s":1}
                }}}""";
        var dto = JsonUtils.nodeTo(JsonUtils.normalizePhotoFocal(JsonUtils.readTree(mixed)), PublicConfigDto.class);

        assertThat(dto).isNotNull();
        var garden = dto.getInvite().getPhotoFocal().get("garden");
        assertThat(garden.get("1").getX()).isEqualTo(11.0);   // 新形不被旧形覆盖
        assertThat(garden.get("5").getX()).isEqualTo(50.0);   // 旧形补齐没有的槽位
        assertThat(dto.getInvite().getPhotoFocal()).doesNotContainKey("1");
    }

    @Test
    @DisplayName("[4] 没有 invite / photoFocal 时不炸，原样返回")
    void missingPartsAreNoop() {
        assertThat(JsonUtils.normalizePhotoFocal(null)).isNull();
        assertThat(JsonUtils.normalizePhotoFocal(JsonUtils.readTree("{}"))).isNotNull();
        var noInvite = JsonUtils.readTree("""
                {"brand":{"groom":"a"}}""");
        assertThat(JsonUtils.normalizePhotoFocal(noInvite)).isEqualTo(noInvite);
    }

    @Test
    @DisplayName("[5] layout 缺失时旧值折叠到 classic（不能丢）")
    void missingLayoutFallsBackToClassic() {
        String noLayout = """
                {"invite":{"photoFocal":{"2":{"x":30,"y":30,"s":1}}}}""";
        var dto = JsonUtils.nodeTo(JsonUtils.normalizePhotoFocal(JsonUtils.readTree(noLayout)), PublicConfigDto.class);

        assertThat(dto).isNotNull();
        assertThat(dto.getInvite().getPhotoFocal()).containsOnlyKeys("classic");
        assertThat(dto.getInvite().getPhotoFocal().get("classic").get("2").getX()).isEqualTo(30.0);
    }
}
