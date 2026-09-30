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
