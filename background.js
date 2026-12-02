// BOSS直聘 AI 助手 — 后台服务
// 负责：保存默认配置、代理调用用户自填的 OpenAI 兼容接口、打开设置页

const DEFAULT_CONFIG = {
  baseUrl: "https://api.deepseek.com",
  apiKey: "",
  model: "deepseek-chat",
  temperature: 0.7,
  maxTokens: 1200,
  resume: "",
  resumeFileName: "",
  prefs: {
    intention: "",
    salary: "",
    available: ""
  }
};

chrome.runtime.onInstalled.addListener(async () => {
  const { config } = await chrome.storage.local.get("config");
  if (!config) {
    await chrome.storage.local.set({ config: DEFAULT_CONFIG });
    return;
  }
  // 补齐新增字段，避免老版本配置缺项
  await chrome.storage.local.set({
    config: {
      ...DEFAULT_CONFIG,
      ...config,
      prefs: { ...DEFAULT_CONFIG.prefs, ...(config.prefs || {}) }
    }
  });
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "LLM_CHAT") {
        sendResponse(await handleChat(msg));
      } else if (msg.type === "TEST_CONNECTION") {
        sendResponse(await handleChat({ messages: [{ role: "user", content: "只回复两个字：可用" }], maxTokens: 20 }));
      } else if (msg.type === "OPEN_OPTIONS") {
        chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: "未知消息类型" });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();
  return true; // 保持消息通道，等待异步结果
});

// 把用户填的 Base URL 归一化成 /chat/completions 端点
function buildEndpoint(baseUrl) {
  let base = String(baseUrl || "").trim().replace(/\s+/g, "");
  if (!base) throw new Error("未填写 API Base URL，请到设置页填写");
  if (!/^https?:\/\//i.test(base)) base = "https://" + base;
  base = base.replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(base)) return base;
  if (/\/v\d+$/i.test(base)) return base + "/chat/completions";
  return base + "/v1/chat/completions";
}

async function handleChat({ messages, temperature, maxTokens }) {
  const { config = {} } = await chrome.storage.local.get("config");
  const apiKey = String(config.apiKey || "").trim();
  if (!apiKey) return { ok: false, error: "未配置 API Key，请点击扩展图标进入设置页填写" };

  const endpoint = buildEndpoint(config.baseUrl);
  const model = String(config.model || "").trim();
  if (!model) return { ok: false, error: "未配置模型名，请到设置页填写" };

  const body = {
    model,
    messages,
    temperature: typeof temperature === "number" ? temperature : Number(config.temperature ?? 0.7),
    max_tokens: typeof maxTokens === "number" ? maxTokens : Number(config.maxTokens ?? 1200),
    stream: false
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + apiKey
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const raw = await resp.text();
    if (!resp.ok) {
      let detail = raw.slice(0, 400);
      try {
        const j = JSON.parse(raw);
        detail = (j.error && (j.error.message || j.error.code)) || j.message || detail;
      } catch (_) {}
      return { ok: false, error: `接口返回 ${resp.status}：${detail}` };
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch (_) {
      return { ok: false, error: "接口返回的不是 JSON，请检查 Base URL 是否正确" };
    }

    const content =
      data?.choices?.[0]?.message?.content ??
      data?.choices?.[0]?.text ??
      "";
    if (!content.trim()) return { ok: false, error: "接口返回内容为空" };
    return { ok: true, content: content.trim() };
  } catch (err) {
    if (err.name === "AbortError") return { ok: false, error: "请求超时（90 秒），请检查网络或换一个模型" };
    return { ok: false, error: "请求失败：" + (err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}
