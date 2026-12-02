// 主逻辑：路由识别、岗位抓取、打招呼生成、聊天回复建议
(function () {
  if (window.__BZ_APP__) return;
  window.__BZ_APP__ = true;

  const C = window.__BZ_COMMON__;
  const P = window.BZPrompts;
  const PANEL_CSS = chrome.runtime.getURL("content/panel.css");

  // ---------- 状态 ----------
  let panel = null; // { host, shadow, wrap, body, status, title }
  let mode = "";
  let routeKey = "";
  let busy = false;

  let job = null;
  let chatMsgs = [];
  let chatSig = "";
  let lastResultShown = false;
  let suggestions = [];
  let observer = null;
  let observeTimer = null;

  // ---------- 基础工具 ----------
  function getConfig() {
    return new Promise((resolve) => {
      chrome.storage.local.get("config", (data) => resolve((data && data.config) || {}));
    });
  }

  function setStatus(text, type) {
    if (!panel) return;
    panel.status.textContent = text || "";
    panel.status.className = "bzai-status" + (type ? " " + type : "");
  }

  function toast(text) {
    const t = document.createElement("div");
    t.className = "bzai-toast";
    t.textContent = text;
    panel.shadow.appendChild(t);
    setTimeout(() => t.remove(), 1800);
  }

  function openOptions() {
    chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" });
  }

  // ---------- 浮层面板 ----------
  function ensurePanel() {
    if (panel) return panel;

    const host = document.createElement("div");
    host.id = "bzai-root-host";
    host.style.cssText = "all:initial;position:static;";
    document.documentElement.appendChild(host);

    const shadow = host.attachShadow({ mode: "open" });
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = PANEL_CSS;
    shadow.appendChild(link);

    // 少数页面 CSP 会拦下扩展样式表，这里做一次兜底注入
    setTimeout(async () => {
      let loaded = false;
      try {
        loaded = !!link.sheet;
      } catch (_) {}
      if (loaded) return;
      try {
        const css = await (await fetch(PANEL_CSS)).text();
        const style = document.createElement("style");
        style.textContent = css;
        shadow.appendChild(style);
      } catch (_) {}
    }, 400);

    const wrap = document.createElement("div");
    wrap.className = "bzai-wrap";
    wrap.innerHTML = `
      <div class="bzai-fab" title="展开 BOSS AI 助手">AI</div>
      <section class="bzai-panel">
        <header class="bzai-head">
          <span class="bzai-dot"></span>
          <h1>BOSS AI 助手</h1>
          <button class="bzai-min" title="收起为悬浮球">—</button>
        </header>
        <div class="bzai-body"></div>
        <footer class="bzai-foot">
          <span class="bzai-status">就绪</span>
          <button class="bzai-set">设置</button>
        </footer>
      </section>`;
    shadow.appendChild(wrap);

    const fab = wrap.querySelector(".bzai-fab");
    const minBtn = wrap.querySelector(".bzai-min");
    fab.addEventListener("click", () => wrap.classList.remove("collapsed"));
    minBtn.addEventListener("click", () => wrap.classList.add("collapsed"));
    wrap.querySelector(".bzai-set").addEventListener("click", openOptions);

    const body = wrap.querySelector(".bzai-body");
    body.addEventListener("click", onBodyClick);

    panel = {
      host,
      shadow,
      wrap,
      body,
      status: wrap.querySelector(".bzai-status"),
      title: wrap.querySelector(".bzai-head h1")
    };
    return panel;
  }

  function onBodyClick(ev) {
    const btn = ev.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const idx = Number(btn.dataset.idx || -1);
    if (act === "gen-greeting" || act === "refresh-job") {
      runGreeting();
    } else if (act === "copy") {
      const text = suggestions[idx];
      if (text) C.copyText(text).then((ok) => toast(ok ? "已复制" : "复制失败，请手动选中"));
    } else if (act === "fill") {
      const text = suggestions[idx];
      if (text) {
        const ok = C.fillChatInput(text);
        toast(ok ? "已填入输入框，确认无误后按回车发送" : "没找到聊天输入框");
      }
    } else if (act === "gen-reply") {
      runReply();
    } else if (act === "refresh-chat") {
      refreshChat(true);
    }
  }

  // ---------- 路由 ----------
  function detectMode() {
    const p = location.pathname;
    if (/\/web\/(geek\/)?chat(\b|\/|$)/.test(p) || p.includes("/chat")) return "chat";
    if (p.includes("/job_detail/")) return "job";
    if (/\/web\/geek\/job(\b|\/|$)/.test(p)) return "job";
    return "";
  }

  function currentKey() {
    return location.pathname + location.search;
  }

  function refreshRoute() {
    if (!document.body) return;
    const m = detectMode();
    const key = currentKey();
    if (m === mode && key === routeKey) return;

    const modeChanged = m !== mode;
    mode = m;
    routeKey = key;
    lastResultShown = false;
    suggestions = [];

    if (!m) {
      if (panel) panel.wrap.classList.add("collapsed");
      stopObserve();
      return;
    }

    ensurePanel();
    panel.wrap.classList.remove("collapsed");

    if (m === "job") {
      panel.title.textContent = "岗位分析 · 打招呼";
      setupJob();
    } else {
      panel.title.textContent = "聊天助手 · 回复建议";
      setupChat(modeChanged);
    }
  }

  function startObserve(cb) {
    stopObserve();
    observer = new MutationObserver(() => {
      clearTimeout(observeTimer);
      observeTimer = setTimeout(cb, 1000);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function stopObserve() {
    if (observer) observer.disconnect();
    observer = null;
    clearTimeout(observeTimer);
  }

  // ---------- 岗位页 ----------
  function setupJob() {
    job = C.extractJob();
    renderJob();
    // 页面可能还在异步渲染，稍后再补抓一次
    setTimeout(() => {
      if (mode !== "job") return;
      const again = C.extractJob();
      if ((!job.jd && again.jd) || (!job.title && again.title)) {
        job = again;
        if (!lastResultShown) renderJob();
      }
    }, 1500);
  }

  function renderJob() {
    const p = ensurePanel();
    const jdPreview = job.jd ? job.jd.slice(0, 600) : "（未抓取到职位描述，可点「重新抓取」或稍后再试）";
    const tags = job.tags
      ? job.tags
          .split("、")
          .filter(Boolean)
          .map((t) => `<span>${escapeHtml(t)}</span>`)
          .join("")
      : "";

    p.body.innerHTML = `
      <div class="bzai-jobcard">
        <div class="t">${escapeHtml(job.title || "未识别到岗位名称")}</div>
        <div class="m">${escapeHtml([job.salary, job.company].filter(Boolean).join(" · ") || "—")}</div>
        ${tags ? `<div class="bzai-tags">${tags}</div>` : ""}
        <div class="bzai-jd">${escapeHtml(jdPreview)}</div>
      </div>
      <div class="bzai-row">
        <button class="bzai-btn" data-act="gen-greeting">生成打招呼语</button>
        <button class="bzai-btn ghost small" data-act="refresh-job" style="white-space:nowrap;">重抓</button>
      </div>
      <div class="bzai-result-slot"></div>
      <div class="bzai-hint">建议先确认岗位信息正确，再生成。生成的每一条都可以单独复制。</div>
    `;
    lastResultShown = false;
    setStatus("已读取岗位信息");
  }

  async function runGreeting() {
    if (busy) return;
    const p = ensurePanel();
    const btn = p.body.querySelector('[data-act="gen-greeting"]');

    const fresh = C.extractJob();
    if (fresh.title || fresh.jd) job = fresh;
    const cfg = await getConfig();
    if (!cfg.apiKey) {
      setStatus("请先填写 API Key", "err");
      openOptions();
      return;
    }
    if (!cfg.resume) {
      setStatus("请先填写简历", "err");
      openOptions();
      return;
    }
    if (!job.title && !job.jd) {
      setStatus("没抓到岗位信息，请刷新页面后重试", "err");
      return;
    }

    busy = true;
    const slot = p.body.querySelector(".bzai-result-slot");
    if (slot) slot.innerHTML = `<div class="bzai-loading"><span class="bzai-spin"></span>正在结合简历生成打招呼语…</div>`;
    if (btn) btn.disabled = true;
    setStatus("生成中…");

    const resp = await C.callLLM(P.greeting(job, cfg), { temperature: 0.8 });

    busy = false;
    if (btn) btn.disabled = false;
    if (!slot) return;

    if (!resp.ok) {
      slot.innerHTML = "";
      setStatus(resp.error || "生成失败", "err");
      return;
    }

    suggestions = C.parseSuggestions(resp.content);
    lastResultShown = true;
    slot.innerHTML = suggestions
      .map(
        (s, i) => `
      <div class="bzai-result">
        <div class="idx">方案 ${i + 1}${i === 0 ? " · 推荐" : ""}</div>
        <div class="txt">${escapeHtml(s)}</div>
        <div class="ops">
          <button class="primary" data-act="copy" data-idx="${i}">复制</button>
        </div>
      </div>`
      )
      .join("");
    setStatus("生成完成", "ok");
  }

  // ---------- 聊天页 ----------
  function setupChat(modeChanged) {
    chatMsgs = C.extractChat(20);
    chatSig = signature(chatMsgs);
    renderChat();
    startObserve(onChatMutation);
  }

  function signature(msgs) {
    return msgs.map((m) => m.role + ":" + m.text).join("|");
  }

  function onChatMutation() {
    if (mode !== "chat") return;
    const msgs = C.extractChat(20);
    if (!msgs.length) return;
    const sig = signature(msgs);
    if (sig === chatSig) return;

    const isNew = !!chatSig;
    chatSig = sig;
    chatMsgs = msgs;

    if (lastResultShown) {
      // 已有结果时不打断阅读，只提示
      if (isNew) setStatus("对话有更新，可重新生成回复", "ok");
      return;
    }
    renderChat();
    if (isNew) setStatus("检测到新消息，点下方按钮生成回复", "ok");
  }

  function renderChat() {
    const p = ensurePanel();
    if (!chatMsgs.length) {
      p.body.innerHTML = `
        <div class="bzai-hint">还没有读取到聊天记录。请在左侧打开一个职位会话，等消息加载后再点「刷新对话」。</div>
        <button class="bzai-btn ghost" data-act="refresh-chat">刷新对话</button>`;
      lastResultShown = false;
      return;
    }

    const history = C.formatHistory(chatMsgs.slice(-14));
    p.body.innerHTML = `
      <div class="bzai-hint">最近对话（${chatMsgs.length} 条，最新在最后）：</div>
      <div class="bzai-history">${escapeHtml(history)}</div>
      <div class="bzai-row">
        <button class="bzai-btn" data-act="gen-reply">生成回复建议</button>
        <button class="bzai-btn ghost small" data-act="refresh-chat" style="white-space:nowrap;">刷新</button>
      </div>
      <div class="bzai-result-slot"></div>
      <div class="bzai-hint">点「填入」只会写进输入框，不会自动发送。发送前请自己确认。</div>
    `;
    lastResultShown = false;
  }

  function refreshChat(manual) {
    chatMsgs = C.extractChat(20);
    chatSig = signature(chatMsgs);
    renderChat();
    setStatus(chatMsgs.length ? "对话已刷新" : "未读取到聊天记录", chatMsgs.length ? "ok" : "err");
  }

  async function runReply() {
    if (busy) return;
    const p = ensurePanel();
    const cfg = await getConfig();
    if (!cfg.apiKey) {
      setStatus("请先填写 API Key", "err");
      openOptions();
      return;
    }
    if (!cfg.resume) {
      setStatus("请先填写简历", "err");
      openOptions();
      return;
    }

    chatMsgs = C.extractChat(20);
    if (!chatMsgs.length) {
      setStatus("没读到聊天记录，请先打开一个会话", "err");
      return;
    }

    busy = true;
    const slot = p.body.querySelector(".bzai-result-slot");
    const btn = p.body.querySelector('[data-act="gen-reply"]');
    if (slot) slot.innerHTML = `<div class="bzai-loading"><span class="bzai-spin"></span>正在分析对话并生成回复…</div>`;
    if (btn) btn.disabled = true;
    setStatus("生成中…");

    const jobInfo = C.extractJob();
    const history = C.formatHistory(chatMsgs.slice(-14));
    const resp = await C.callLLM(P.reply(jobInfo, cfg, history), { temperature: 0.85 });

    busy = false;
    if (btn) btn.disabled = false;
    if (!slot) return;

    if (!resp.ok) {
      slot.innerHTML = "";
      setStatus(resp.error || "生成失败", "err");
      return;
    }

    suggestions = C.parseSuggestions(resp.content);
    lastResultShown = true;
    const labels = ["务实专业", "主动推进", "简短礼貌"];
    slot.innerHTML = suggestions
      .map(
        (s, i) => `
      <div class="bzai-result">
        <div class="idx">建议 ${i + 1}${labels[i] ? " · " + labels[i] : ""}</div>
        <div class="txt">${escapeHtml(s)}</div>
        <div class="ops">
          <button class="primary" data-act="fill" data-idx="${i}">填入输入框</button>
          <button data-act="copy" data-idx="${i}">复制</button>
        </div>
      </div>`
      )
      .join("");
    setStatus("生成完成，选一条填入", "ok");
  }

  // ---------- 工具 ----------
  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ---------- 启动 ----------
  function boot() {
    if (!location.hostname.endsWith("zhipin.com")) return;
    refreshRoute();
    // SPA 路由兜底轮询
    setInterval(refreshRoute, 1000);
    window.addEventListener("popstate", () => setTimeout(refreshRoute, 100));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
