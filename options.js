// 设置页逻辑：配置读写、连接测试、简历文件解析（txt/md/docx/pdf，零外部依赖）
(function () {
  const $ = (id) => document.getElementById(id);

  const els = {
    baseUrl: $("baseUrl"),
    apiKey: $("apiKey"),
    model: $("model"),
    temperature: $("temperature"),
    maxTokens: $("maxTokens"),
    resume: $("resume"),
    fileInfo: $("fileInfo"),
    fileInput: $("fileInput"),
    fileStatus: $("fileStatus"),
    intention: $("intention"),
    salary: $("salary"),
    available: $("available"),
    saveBtn: $("saveBtn"),
    saveStatus: $("saveStatus"),
    testBtn: $("testBtn"),
    testStatus: $("testStatus"),
    toggleKey: $("toggleKey"),
    uploadBtn: $("uploadBtn")
  };

  const DEFAULTS = {
    baseUrl: "https://api.deepseek.com",
    apiKey: "",
    model: "deepseek-chat",
    temperature: 0.7,
    maxTokens: 1200,
    resume: "",
    resumeFileName: "",
    prefs: { intention: "", salary: "", available: "" }
  };

  let savedFileName = "";

  // ---------- 读写配置 ----------
  function load() {
    chrome.storage.local.get("config", (data) => {
      const cfg = Object.assign({}, DEFAULTS, (data && data.config) || {});
      const prefs = Object.assign({}, DEFAULTS.prefs, cfg.prefs || {});
      els.baseUrl.value = cfg.baseUrl || "";
      els.apiKey.value = cfg.apiKey || "";
      els.model.value = cfg.model || "";
      els.temperature.value = cfg.temperature ?? 0.7;
      els.maxTokens.value = cfg.maxTokens ?? 1200;
      els.resume.value = cfg.resume || "";
      els.intention.value = prefs.intention || "";
      els.salary.value = prefs.salary || "";
      els.available.value = prefs.available || "";
      savedFileName = cfg.resumeFileName || "";
      updateFileInfo();
    });
  }

  function collect() {
    return {
      baseUrl: els.baseUrl.value.trim(),
      apiKey: els.apiKey.value.trim(),
      model: els.model.value.trim(),
      temperature: Number(els.temperature.value) || 0.7,
      maxTokens: Number(els.maxTokens.value) || 1200,
      resume: els.resume.value.trim(),
      resumeFileName: savedFileName,
      prefs: {
        intention: els.intention.value.trim(),
        salary: els.salary.value.trim(),
        available: els.available.value.trim()
      }
    };
  }

  function save() {
    const cfg = collect();
    if (!cfg.baseUrl) return setStatus(els.saveStatus, "请填写 API Base URL", "err");
    if (!cfg.apiKey) return setStatus(els.saveStatus, "请填写 API Key", "err");
    if (!cfg.model) return setStatus(els.saveStatus, "请填写模型名", "err");
    chrome.storage.local.set({ config: cfg }, () => {
      setStatus(els.saveStatus, "已保存 ✓", "ok");
      setTimeout(() => setStatus(els.saveStatus, "", ""), 2500);
    });
  }

  function setStatus(el, text, type) {
    el.textContent = text || "";
    el.className = "status" + (type ? " " + type : "");
  }

  // ---------- 测试连接 ----------
  async function testConnection() {
    const btn = els.testBtn;
    btn.disabled = true;
    setStatus(els.testStatus, "测试中…", "");
    // 先把当前表单临时写进配置，保证测试用的是新填的值
    const cfg = collect();
    if (!cfg.apiKey) {
      setStatus(els.testStatus, "请先填写 API Key", "err");
      btn.disabled = false;
      return;
    }
    await new Promise((r) => chrome.storage.local.set({ config: Object.assign({}, cfg) }, r));

    chrome.runtime.sendMessage(
      { type: "TEST_CONNECTION" },
      (resp) => {
        btn.disabled = false;
        if (resp && resp.ok) {
          setStatus(els.testStatus, "连接成功：" + resp.content.replace(/\s+/g, " ").slice(0, 30), "ok");
        } else {
          setStatus(els.testStatus, (resp && resp.error) || "连接失败", "err");
        }
      }
    );
  }

  // ---------- 文件解析 ----------
  async function onFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setStatus(els.fileStatus, "解析中…", "");
    try {
      const lower = file.name.toLowerCase();
      let text = "";
      if (lower.endsWith(".docx")) {
        text = await readDocx(file);
      } else if (lower.endsWith(".pdf")) {
        text = await readPdf(file);
      } else {
        text = await file.text();
      }
      text = (text || "").replace(/\r\n/g, "\n").replace(/\u0000/g, "").trim();

      if (!text || text.length < 10) {
        throw new Error("没有提取到文字，请改为直接粘贴简历内容");
      }
      els.resume.value = text;
      savedFileName = file.name;
      updateFileInfo();
      setStatus(els.fileStatus, `已提取 ${text.length} 字，请核对内容`, "ok");
    } catch (err) {
      setStatus(els.fileStatus, "解析失败：" + (err.message || err), "err");
    } finally {
      e.target.value = "";
    }
  }

  function updateFileInfo() {
    els.fileInfo.textContent = savedFileName
      ? `来源文件：${savedFileName}`
      : "未上传文件";
  }

  // docx = zip，取 word/document.xml 解压后去标签
  async function readDocx(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const entries = parseZip(buf);
    const target = entries["word/document.xml"];
    if (!target) throw new Error("不是有效的 docx 文件");
    const xmlBuf = await inflateEntry(target);
    const xml = new TextDecoder("utf-8").decode(xmlBuf);
    return xmlToText(xml);
  }

  function xmlToText(xml) {
    return xml
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<\/w:tr>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/[ \t\u00a0]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function parseZip(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    // 找 EOCD（0x06054b50）
    let eocd = -1;
    const lowerBound = Math.max(0, u8.length - 65558);
    for (let i = u8.length - 22; i >= lowerBound; i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("不是有效的 zip 文件");

    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const entries = {};

    for (let i = 0; i < count; i++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const compSize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      const localOff = dv.getUint32(off + 42, true);
      const name = new TextDecoder("utf-8").decode(u8.subarray(off + 46, off + 46 + nameLen));

      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;

      entries[name] = { method, data: u8.subarray(dataStart, dataStart + compSize) };
      off += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function inflateEntry(entry) {
    if (entry.method === 0) return entry.data;
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([entry.data]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // PDF：尽力提取 FlateDecode 流中的文本（对中文 PDF 可能不完整）
  async function readPdf(file) {
    const u8 = new Uint8Array(await file.arrayBuffer());
    const latin = new TextDecoder("latin1").decode(u8);
    const chunks = [];
    const re = /stream\r?\n/g;
    let m;
    while ((m = re.exec(latin))) {
      const start = m.index + m[0].length;
      const end = latin.indexOf("endstream", start);
      if (end < 0) continue;
      let raw = u8.subarray(start, end);
      // 去掉尾部换行
      let len = raw.length;
      while (len > 0 && (raw[len - 1] === 0x0a || raw[len - 1] === 0x0d)) len--;
      raw = raw.subarray(0, len);
      try {
        const ds = new DecompressionStream("deflate");
        const stream = new Blob([raw]).stream().pipeThrough(ds);
        const out = await new Response(stream).arrayBuffer();
        chunks.push(new TextDecoder("latin1").decode(new Uint8Array(out)));
      } catch (_) {
        // 非 Flate 压缩流，跳过
      }
      re.lastIndex = end;
    }

    let text = chunks
      .map(extractPdfStrings)
      .filter(Boolean)
      .join("\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    if (text.length < 20) {
      throw new Error("这份 PDF 可能是扫描件或使用了特殊字体编码，无法提取文字，请用 docx 或直接粘贴");
    }
    return text;
  }

  function extractPdfStrings(content) {
    const out = [];
    const re = /\((?:\\.|[^\\()])*\)/g;
    let m;
    while ((m = re.exec(content))) {
      let t = m[0].slice(1, -1);
      t = t
        .replace(/\\([nrtbf()\\])/g, (_, c) =>
          ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" }[c] || c)
        )
        .replace(/\\([0-7]{1,3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
      if (t.trim()) out.push(t);
    }
    return out.join(" ");
  }

  // ---------- 事件绑定 ----------
  els.saveBtn.addEventListener("click", save);
  els.testBtn.addEventListener("click", testConnection);
  els.uploadBtn.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", onFile);
  els.toggleKey.addEventListener("click", () => {
    const isPwd = els.apiKey.type === "password";
    els.apiKey.type = isPwd ? "text" : "password";
    els.toggleKey.textContent = isPwd ? "隐藏" : "显示";
  });
  // Ctrl/Cmd + S 保存
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      save();
    }
  });

  load();
})();
