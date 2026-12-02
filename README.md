# BOSS直聘 AI 助手

一个 Chrome / Edge 浏览器扩展：在 BOSS 直聘岗位页读取职位详情，结合你的简历生成打招呼语；在聊天页读取对方回复，实时给出可直接发送的回复建议。

所有数据（简历、API Key、对话）只保存在你自己的浏览器里，不上传任何第三方服务器。你只需要自备一个 OpenAI 兼容的大模型 API。

## 功能

- **岗位自动识别**：打开岗位详情页，右侧浮层自动抓取职位名称、薪资、公司、标签和职位描述。
- **打招呼语生成**：结合简历和岗位要求生成 3 条风格不同的开场消息，第一条为推荐版，突出你与该岗位最匹配的具体事实。
- **聊天回复建议**：在聊天页自动读取对话记录，结合岗位和简历给出 3 条回复（务实专业 / 主动推进 / 简短礼貌），一键填入输入框。
- **新消息提醒**：对方发来新消息时，浮层会提示可以重新生成回复。
- **简历导入**：支持直接粘贴，或上传 `.docx` / `.pdf` / `.txt` / `.md` 自动提取文字（零外部依赖）。
- **任意 OpenAI 兼容接口**：DeepSeek、硅基流动、Kimi、智谱、通义、本机 Ollama 等，填 Base URL + Key + 模型名即可。

## 安装

### 方式一：下载 Release 压缩包（推荐）

1. 打开本仓库的 [Releases](../../releases) 页面，下载最新版的 `boss-zhipin-ai-helper.zip`。
2. 解压到一个固定目录（例如 `D:\tools\boss-zhipin-ai-helper` 或 `~/tools/boss-zhipin-ai-helper`）。**不要放在临时目录**，删掉后扩展会失效。
3. 按下面的「加载扩展」步骤导入。

### 方式二：克隆源码

```bash
git clone https://github.com/Zzz18008/boss-zhipin-ai-helper.git
```

然后在浏览器里加载这个文件夹。

### 加载扩展

**Chrome / Edge 通用（Chromium 内核）**

1. Chrome 地址栏输入 `chrome://extensions`；Edge 输入 `edge://extensions`。
2. 打开右上角（Edge 在左侧栏）的「开发者模式 / 开发人员模式」。
3. 点击「加载已解压的扩展程序 / 加载解压缩的扩展」。
4. 选择解压后的 `boss-zhipin-ai-helper` 文件夹（里面能看到 `manifest.json`）。
5. 安装完成后，扩展列表里会出现「BOSS直聘 AI 助手」。

> Edge 与 Chrome 同为 Chromium 内核，本扩展使用 Manifest V3 和标准 `chrome.*` API，两边功能完全一致，无需额外配置。
> 如果 Edge 工具栏没有显示图标，点工具栏的「扩展」拼图图标，把「BOSS直聘 AI 助手」固定到工具栏。

## 配置

1. 点击工具栏上的扩展图标，会自动打开设置页（也可在扩展详情页点「扩展程序选项」）。
2. 填写接口信息：

   | 字段 | 说明 | 示例 |
   | --- | --- | --- |
   | API Base URL | 只填域名或 `/v1` 均可，程序自动补 `/chat/completions` | `https://api.deepseek.com` |
   | API Key | 你的密钥，只保存在本机 | `sk-...` |
   | 模型名 | 接口支持的模型 | `deepseek-chat` |
   | 温度 | 0~2，越高越有变化 | `0.7` |
   | 最大输出 tokens | 单次回复上限 | `1200` |

3. 点「测试连接」确认可用。
4. 填写简历（可直接粘贴，或点「上传简历文件」导入 docx/pdf/txt），可选填求职意向、期望薪资、到岗时间。
5. 点「保存配置」。

常用接口示例：

```
DeepSeek       https://api.deepseek.com            deepseek-chat
硅基流动        https://api.siliconflow.cn/v1       Qwen/Qwen2.5-72B-Instruct
Kimi           https://api.moonshot.cn/v1          moonshot-v1-8k
智谱           https://open.bigmodel.cn/api/paas/v4 glm-4-plus
本机 Ollama    http://localhost:11434/v1           qwen2.5:7b
```

## 使用

**生成打招呼语**

1. 打开任意岗位详情页（例如 `zhipin.com/job_detail/xxx.html`）。
2. 页面右侧会出现浮层，显示已抓取的岗位信息，确认无误。
3. 点「生成打招呼语」，等待 3 条结果，点「复制」粘贴到聊天框发送。

**生成回复建议**

1. 进入 BOSS 直聘的聊天页面，打开与招聘方的会话。
2. 浮层会显示最近对话，点「生成回复建议」。
3. 在 3 条建议里选一条，点「填入输入框」，确认文字后自己按回车发送。

> 扩展**不会自动发送**任何消息，避免账号风控，最终发送动作始终由你确认。

## 项目结构

```
boss-zhipin-ai-helper/
├── manifest.json          # 扩展清单（MV3）
├── background.js          # 后台服务：代理调用大模型接口
├── options.html           # 设置页
├── options.js             # 设置页逻辑 + 简历文件解析
└── content/
    ├── app.js             # 浮层 UI、路由识别、生成流程
    ├── common.js          # 岗位/对话抓取、填入输入框、结果解析
    ├── prompts.js         # 提示词模板（想改语气改这里）
    └── panel.css          # 浮层样式
```

## 隐私与安全

- API Key、简历、对话内容仅保存在浏览器本地存储（`chrome.storage.local`），不会上传到本项目的任何服务器。
- 生成内容时，请求由你的浏览器直接发往你配置的模型接口，请自行确认该服务商的隐私政策。
- 代码全部可见，无任何埋点、统计或远程脚本。

## 常见问题

**Q：浮层显示「未抓取到职位描述」？**
页面的职位详情可能还没加载完，点浮层里的「重抓」，或刷新页面。BOSS 直聘改版后 class 名可能变化，可在 `content/common.js` 的 `extractJob()` 里补充选择器。

**Q：点击生成提示「请先填写 API Key」？**
点浮层右下角的「设置」，或点扩展图标进入设置页填写并保存。

**Q：PDF 简历提取出来是乱码或缺内容？**
部分 PDF 使用了特殊字体编码，浏览器端难以还原。建议改用 docx，或直接把简历文字粘贴到文本框。

**Q：Edge 能用吗？**
可以。Edge 基于 Chromium，安装步骤见上文，功能与 Chrome 一致。

**Q：会自动发消息吗？**
不会。扩展只生成内容并填入输入框，发送需要你手动按回车。

## 免责声明

本项目仅供个人学习与求职效率提升使用。请遵守 BOSS 直聘的用户协议，合理控制使用频率。因使用本工具导致的账号限制或其他后果由使用者自行承担。
