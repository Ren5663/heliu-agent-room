package dev.heliu.room;

import java.util.Locale;

/** Native dialogs use the display language selected by the bundled UI. */
final class UiText {
    private static volatile boolean english = !"zh".equals(Locale.getDefault().getLanguage());
    static void select(String lang) {
        if ("zh".equals(lang) || "en".equals(lang)) english = "en".equals(lang);
    }
    static String choose(String zh, String en) { return english ? en : zh; }
    // The web bridge can only select a constant. Never forward arbitrary headers.
    static String header(String lang) {
        if ("en".equals(lang)) return "en-US";
        if ("zh".equals(lang)) return "zh-CN";
        return choose("zh-CN", "en-US");
    }
    private UiText() {}
}
