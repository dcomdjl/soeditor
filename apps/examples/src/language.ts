const english = new URLSearchParams(location.search).get("lang") === "en";
document.documentElement.lang = english ? "en" : "zh-CN";

export function text(zh: string, en: string) {
  return document.documentElement.lang === "en" ? en : zh;
}

export function toggleLanguage() {
  document.documentElement.lang = text("en", "zh-CN");
  const url = new URL(location.href);
  url.searchParams.set("lang", text("zh", "en"));
  history.replaceState(history.state, "", url);
}

export function sample() {
  return document.documentElement.lang === "en"
    ? [
        "Hello, Soeditor!",
        "The first ferry of the morning leaves a thin white line across the river. The cafe on the corner has just opened. Someone by the window unfolds an old map.",
        "Where would you go next?",
      ]
    : [
        "你好，Soeditor！",
        "清晨的第一班渡船离开码头，江面上留下一道细长的白线。岸边的咖啡店刚开门，有人坐在窗前，摊开一张旧地图。",
        "下一站，你想去哪里？",
      ];
}
