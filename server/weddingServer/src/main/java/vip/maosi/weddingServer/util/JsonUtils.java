package vip.maosi.weddingServer.util;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import vip.maosi.weddingServer.config.CustomSerializerProvider;

import java.text.SimpleDateFormat;
import java.util.Iterator;
import java.util.Map;
import java.util.TimeZone;

/**
 * Jackson 工具集：序列化 / 反序列化 / 树模型 / 深合并。
 *
 * <p>{@link #deepMerge(JsonNode, JsonNode)} 的语义（主仓库定案，docs/06 §14-4）：
 * <ul>
 *   <li>两边都是对象 → 递归合并，同名字段以 patch 为准；</li>
 *   <li>数组 → <b>整体替换</b>（不做逐项合并，管理台「清空照片列表传 []」依赖此语义）；</li>
 *   <li>patch 值为 null → 保留 base 原值（「这次没改这一项」）。</li>
 * </ul>
 *
 * @author Alex（工程师）
 */
public class JsonUtils {
    private static final ObjectMapper objectMapper;

    static {
        objectMapper = new ObjectMapper();
        objectMapper.setTimeZone(TimeZone.getTimeZone("GMT+8"));
        objectMapper.setDateFormat(new SimpleDateFormat("yyyy-MM-dd HH:mm:ss"));
        objectMapper.setSerializerProvider(new CustomSerializerProvider());
        objectMapper.configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);
    }

    public static String toJson(Object any) {
        try {
            return objectMapper.writeValueAsString(any);
        } catch (Throwable ignored) {
        }
        return "";
    }

    public static <T> T fromJson(String json, Class<T> type) {
        try {
            return objectMapper.readValue(json, type);
        } catch (Throwable ignored) {
        }
        return null;
    }

    /**
     * 把 JSON 字符串解析成树；解析失败返回 null（调用方按「没有这份配置」处理）。
     */
    public static JsonNode readTree(String json) {
        if (json == null || json.isBlank()) return null;
        try {
            return objectMapper.readTree(json);
        } catch (Throwable ignored) {
        }
        return null;
    }

    /** 新建一个可写的空对象节点。 */
    public static ObjectNode newObject() {
        return objectMapper.createObjectNode();
    }

    /**
     * 把旧形状的 {@code invite.photoFocal} 折叠成「按模板分桶」的新形状。
     *
     * <p><b>为什么要这一层</b>：{@code invite.photoFocal} 原本是扁平的
     * {@code {槽位号: {x,y,s}}}，改成 {@code {模板: {槽位号: {x,y,s}}}} 之后，库里若还留着
     * 旧数据，整份 {@code PublicConfigDto} 会反序列化失败 ——
     * 而 {@code SiteSettingService.mergeInto} 的兜底是「失败就返回 yaml 默认」，
     * 结果是<b>连同地图 Key、品牌文案在内一整份后台保存值全部消失</b>。
     * 所以在下发前先把形状掰正，旧的 measured 值也不会丢：折叠到当前选用的模板名下
     * （那本来就是在那个模板里调出来的）。
     *
     * <p>形状判据：value 是带 {@code x/y/s} 字段的对象 ⇒ 它本身是个焦点（旧形）；
     * 否则当作某个模板的桶（新形）原样保留。两种并存时以新形为准 ——
     * 同槽位已有新值时不再被旧值覆盖。
     *
     * @param root 合并后的整棵配置树（不会被改动）
     * @return 归一化后的树；无需改动时原样返回
     */
    public static JsonNode normalizePhotoFocal(JsonNode root) {
        if (root == null || !root.isObject()) return root;
        JsonNode invite = root.get("invite");
        if (invite == null || !invite.isObject()) return root;
        JsonNode focal = invite.get("photoFocal");
        if (focal == null || !focal.isObject()) return root;

        boolean hasLegacy = false;
        Iterator<Map.Entry<String, JsonNode>> probe = focal.fields();
        while (probe.hasNext()) {
            if (isFocalNode(probe.next().getValue())) {
                hasLegacy = true;
                break;
            }
        }
        if (!hasLegacy) return root;

        JsonNode layoutNode = invite.get("layout");
        String layout =
                (layoutNode != null && layoutNode.isTextual() && !layoutNode.asText().isBlank())
                        ? layoutNode.asText()
                        : "classic";

        ObjectNode next = newObject();
        ObjectNode bucket = newObject();
        JsonNode exist = focal.get(layout);
        if (exist != null && exist.isObject()) bucket.setAll((ObjectNode) exist);

        Iterator<Map.Entry<String, JsonNode>> it = focal.fields();
        while (it.hasNext()) {
            Map.Entry<String, JsonNode> entry = it.next();
            String key = entry.getKey();
            JsonNode value = entry.getValue();
            if (isFocalNode(value)) {
                if (!bucket.has(key)) bucket.set(key, value.deepCopy());
            } else if (!key.equals(layout)) {
                next.set(key, value.deepCopy());
            }
        }
        next.set(layout, bucket);

        ObjectNode inviteNext = newObject();
        inviteNext.setAll((ObjectNode) invite);
        inviteNext.set("photoFocal", next);
        ObjectNode rootNext = newObject();
        rootNext.setAll((ObjectNode) root);
        rootNext.set("invite", inviteNext);
        return rootNext;
    }

    /** 是否形如一个焦点 {@code {x,y,s}}（用它区分「焦点」与「某模板的桶」） */
    private static boolean isFocalNode(JsonNode node) {
        return node != null && node.isObject() && (node.has("x") || node.has("y") || node.has("s"));
    }

    /** 任意对象转树模型（序列化失败返回 null）。 */
    public static JsonNode toNode(Object any) {
        try {
            return objectMapper.valueToTree(any);
        } catch (Throwable ignored) {
        }
        return null;
    }

    /** 树模型转回指定类型（失败返回 null）。 */
    public static <T> T nodeTo(JsonNode node, Class<T> type) {
        if (node == null) return null;
        try {
            return objectMapper.treeToValue(node, type);
        } catch (Throwable ignored) {
        }
        return null;
    }

    /**
     * 深合并：把 {@code patch} 合并到 {@code base} 之上，返回合并结果（不改动入参）。
     *
     * <p>语义见类注释。patch 中显式 {@code null} 表示「这次没改」，保留 base 原值；
     * 若真想清空字段，请传空串 / 空数组。
     *
     * @param base  基线（可为 null，视为空对象）
     * @param patch 覆盖值（可为 null，返回 base 的深拷贝或空对象）
     * @return 合并后的树
     */
    public static JsonNode deepMerge(JsonNode base, JsonNode patch) {
        ObjectNode result;
        if (base == null || !base.isObject()) {
            result = newObject();
        } else {
            result = newObject();
            result.setAll((ObjectNode) base);
        }
        if (patch == null || !patch.isObject()) {
            return result;
        }
        Iterator<Map.Entry<String, JsonNode>> fields = patch.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> entry = fields.next();
            String key = entry.getKey();
            JsonNode patchValue = entry.getValue();
            if (patchValue == null || patchValue.isNull()) {
                // 「这次没改这一项」：保留 base 原值
                continue;
            }
            JsonNode baseValue = result.get(key);
            if (patchValue.isObject() && baseValue != null && baseValue.isObject()) {
                // 对象递归合并
                result.set(key, deepMerge(baseValue, patchValue));
            } else {
                // 标量与数组一律整体替换
                result.set(key, patchValue.deepCopy());
            }
        }
        return result;
    }
}
