// 公共能力：页面抓取、聊天输入框填充、剪贴板、AI 调用封装
(function () {
  if (window.__BZ_COMMON__) return;

  function textOf(el) {
    if (!el) return "";
    return (el.innerText || el.textContent || "").replace(/\u00a0/g, " ").trim();
  }

  function pickText(selectors, minLen) {
    minLen = minLen || 1;
    for (const sel of selectors) {
      let nodes = [];
      try {
        nodes = document.querySelectorAll(sel);
      } catch (_) {
        continue;
      }
      for (const el of nodes) {
        const t = textOf(el);
        if (t && t.length >= minLen) return t;
      }
    }
    return "";
  }

  function titleFromDocumentTitle() {
    const full = document.title || "";
    const parts = full.split(/[-–—|｜]/).map((s) => s.trim()).filter(Boolean);
    const first = parts[0] || "";
    if (!first || /BOSS直聘|直聘|招聘/.test(first)) return "";
    return first;
  }

  // JD 兜底：按"职位描述/岗位职责"等关键词找最小的文本容器
  function findJdByKeyword() {
    const KEY = /职位描述|岗位职责|工作职责|工作内容|职位详情|任职要求|岗位要求/;
    let best = null;
    let bestLen = Infinity;
    const nodes = document.querySelectorAll("div, section, article, main");
    for (const el of nodes) {
      if (el.children.length > 40) continue;
      const t = el.textContent || "";
      if (t.length < 80 || t.length > 5000) continue;
      if (!KEY.test(t)) continue;
      if (t.length < bestLen) {
        bestLen = t.length;
        best = el;
      }
    }
    return best ? (best.innerText || "").trim() : "";
  }

  // 抓当前页面的岗位信息
  function extractJob() {
    const title =
      pickText([
        ".job-banner .name h1",
        ".job-banner .name",
        ".job-banner .info-primary .name",
        ".job-detail-header .name",
        ".job-name h1",
        ".job-name",
        ".position-head .name",
        ".job-title",
        "h1"
      ]) || titleFromDocumentTitle();

    const salary = pickText([
        ".job-banner .salary",
        ".job-banner .info-primary .salary",
        ".salary",
        ".job-salary",
        ".salary-text"
    ]);

    const company = pickText([
      ".job-banner .company-info .company-name",
      ".job-banner .company-name",
      ".job-banner .company-info a",
      ".company-info .company-name",
      ".company-info .name",
      ".company-name"
    ]);

    // 标签：城市/经验/学历 + 关键词标签，去重
    const tagParts = [];
    const infoLine = pickText([".job-banner .info", ".job-info", ".job-require"]);
    if (infoLine) {
      infoLine.split(/[|｜·\s]{1,}/).forEach((s) => s.trim() && tagParts.push(s.trim()));
    }
    const tagNodes = document.querySelectorAll(
      ".job-banner .tags span, .job-tags span, .tag-list span, .job-keywords li, .job-keyword-list li"
    );
    tagNodes.forEach((el) => {
      const t = textOf(el);
      if (t && t.length <= 20) tagParts.push(t);
    });

    const uniq = [];
    tagParts.forEach((t) => {
      if (t && !uniq.includes(t)) uniq.push(t);
    });

    let jd = pickText(
      [
        ".job-detail-section .job-sec-text",
        ".job-sec-text",
        ".job-detail-box .job-sec-text",
        ".job-detail-content",
        ".job-detail-body",
        ".job-detail-section",
        ".job-detail-box",
        ".job-desc",
        ".job-detail"
      ],
      30
    );

    if (!jd) jd = findJdByKeyword();

    return {
      title: title || "",
      salary: salary || "",
      company: company || "",
      tags: uniq.slice(0, 12).join("、"),
      jd: jd || ""
    };
  }

  // 抓聊天记录（尽量区分"我"和"对方"）
  function extractChat(limit) {
    limit = limit || 20;
    let items = [];
    const container = document.querySelector(
      ".chat-message-list, .message-list, .chat-record, .chat-conversation, .chat-content-inner"
    );
    if (container) {
      items = Array.from(
        container.querySelectorAll(".message-item, .chat-message-item, .item-friend, .item-myself")
      );
    }
    if (!items.length) {
      items = Array.from(document.querySelectorAll(".item-friend, .item-myself"));
    }

    const msgs = items
      .map((el) => {
        const cls = String(el.className || "");
        const mine =
          /item-myself|from-me|message-mine|msg-self/.test(cls) ||
          !!el.querySelector(".item-myself, .myself, .msg-myself, .from-me");
        const target =
          el.querySelector(".text, .message-text, .bubble, .content, .chat-text") || el;
        let t = textOf(target);
        if (!t) return null;
        // 过滤系统提示类文本
        if (/^[\[［](系统|提醒|提示)[\]］]/.test(t)) return null;
        if (/对方正在输入|已读|未读/.test(t) && t.length < 8) return null;
        t = t.replace(/\s+/g, " ").trim();
        return { role: mine ? "我" : "对方", text: t };
      })
      .filter(Boolean);

    if (!msgs.length) {
      // 结构识别失败时降级：从输入框往上找内容容器，整段交给模型
      const input = document.querySelector('[contenteditable="true"], textarea');
      let node = input;
      for (let i = 0; i < 10 && node; i++) {
        node = node.parentElement;
        if (!node) break;
        const t = (node.innerText || "").trim();
        if (t.length > 120) {
          return [{ role: "记录", text: t.slice(-3000) }];
        }
      }
    }

    return msgs.slice(-limit);
  }

  function formatHistory(msgs) {
    if (!msgs || !msgs.length) return "（暂无聊天记录）";
    return msgs.map((m) => `${m.role}：${m.text}`).join("\n");
  }

  // 把消息填入聊天输入框（兼容 textarea 和 contenteditable）
  function fillChatInput(text) {
    const candidates = [];
    document.querySelectorAll("textarea").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) candidates.push({ el, area: r.width * r.height });
    });
    document.querySelectorAll('[contenteditable="true"]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) candidates.push({ el, area: r.width * r.height });
    });

    if (!candidates.length) return false;
    candidates.sort((a, b) => b.area - a.area);
    const el = candidates[0].el;
    el.focus();

    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
      setter.call(el, text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      let ok = false;
      try {
        ok = document.execCommand("insertText", false, text);
      } catch (_) {}
      if (!ok) el.textContent = text;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    }

    try {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } catch (_) {}
    return true;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (_) {}
      ta.remove();
      return ok;
    }
  }

  // 调用后台代理的 OpenAI 兼容接口
  function callLLM(messages, opts) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          Object.assign({ type: "LLM_CHAT", messages: messages }, opts || {}),
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
            } else {
              resolve(resp || { ok: false, error: "没有收到响应" });
            }
          }
        );
      } catch (err) {
        resolve({ ok: false, error: String(err && err.message ? err.message : err) });
      }
    });
  }

  function cleanItem(s) {
    return s
      .replace(/^[123][.、)）:：\s]+/, "")
      .replace(/\*\*/g, "")
      .replace(/^["“”'‘’]+/, "")
      .replace(/["“”'‘’]+$/, "")
      .replace(/\s+/g, (m) => (m.includes("\n") ? "\n" : " "))
      .trim();
  }

  // 解析模型返回的多条方案
  function parseSuggestions(raw) {
    let text = String(raw || "")
      .replace(/```[a-zA-Z]*\n?/g, "")
      .replace(/```/g, "")
      .replace(/\*\*/g, "")
      .replace(/^#{1,4}\s*/gm, "")
      .trim();
    let parts = text.split(/【[123]】/).map(cleanItem).filter(Boolean);

    if (parts.length < 2) {
      const alt = text.split(/\n(?=[123][.、)）]\s*)/).map(cleanItem).filter(Boolean);
      if (alt.length >= 2) parts = alt;
    }
    if (!parts.length) parts = [cleanItem(text)];
    return parts.slice(0, 3);
  }

  window.__BZ_COMMON__ = {
    textOf,
    extractJob,
    extractChat,
    formatHistory,
    fillChatInput,
    copyText,
    callLLM,
    parseSuggestions
  };
})();
