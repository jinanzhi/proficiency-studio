(function(globalScope){
const STORAGE_KEY='proficiency.lang';
const SUPPORTED=['zh-CN','en'];

const EN_DICT={
  '读取工具结果…':'Reading tool results…',
  '处理上下文…':'Processing context…',
  '等待模型响应…':'Waiting for model…',
  '正在思考…':'Thinking…',
  '继续思考…':'Continuing reasoning…',
  '正在回复…':'Responding…',
  '正在重试…':'Retrying…',
  '修复页面脚本…':'Fixing the page script…',
  '正在绘制…':'Drawing…',
  '读取生图说明…':'Reading the image guide…',
  '正在调整生图参数…':'Adjusting image settings…',
  '工具尚未执行':'Tool pending',
  '滑块标签每端最多 16 个字符，不能包含控制字符':'Each slider label can have up to 16 characters and no control characters.',
  '请填写两个不同的短标签':'Enter two different labels',
  // App & Branding
  '熟练度系统':'Proficiency Studio',
  '熟练度系统 · 本地工作台':'Proficiency Studio · Local Workbench',
  '熟练度系统 · 手机聊天':'Proficiency Studio · Mobile Chat',
  '返回聊天':'Back to Chat',
  '返回对话':'Back to Chat',
  '新对话':'New Chat',
  '新建对话':'New Chat',

  // Sidebar & Navigation
  '收起侧栏 (Ctrl \\)':'Collapse sidebar (Ctrl \\)',
  '展开侧栏 (Ctrl \\)':'Expand sidebar (Ctrl \\)',
  '搜索会话…':'Search chats…',
  '搜索会话':'Search chats',
  '项目':'Projects',
  '收起全部项目':'Collapse all projects',
  '新建项目':'New Project',
  '编辑项目':'Edit Project',
  '项目外聊天':'Standalone Chats',
  '已归档聊天':'Archived Chats',
  '聊天分区':'Chat Sections',
  '查看已归档会话':'View archived chats',
  '模型':'Models',
  '模型管理与本地推理状态':'Model management & local inference status',
  '模型服务与插件工具':'Model providers & tool plugins',
  '回收仓':'Recycle Bin',
  '外观与主题':'Appearance & Theme',
  '设置 (Ctrl ,)':'Settings (Ctrl ,)',
  '暂无会话':'No chats yet',
  '暂无项目':'No projects yet',
  '拖入聊天以归类':'Drop chats here to organize',
  '未分组':'Ungrouped',
  '项目内已归档':'Archived in Project',
  '没有匹配的聊天':'No matching chats',
  '暂无聊天':'No chats yet',
  '已置顶':'Pinned',
  '今天':'Today',
  '昨天':'Yesterday',
  '过去 7 天':'Last 7 Days',
  '更早':'Earlier',
  '已移入项目':'Moved to project',
  '已移入分区':'Moved to section',
  '已移到项目外聊天':'Moved to standalone chats',
  '重命名分区':'Rename Section',
  '新建聊天分区':'New Chat Section',
  '分区名称':'Section Name',
  '在分区中新建对话':'New chat in section',
  '删除分区':'Delete Section',
  '聊天会保留在未分组列表中。':'Chats will be kept in the ungrouped list.',
  '重命名':'Rename',
  '重命名会话':'Rename Chat',
  '重命名对话':'Rename Chat',
  '会话名称':'Chat Name',
  '对话标题':'Chat Title',
  '移动到项目':'Move to Project',
  '移出项目':'Remove from Project',
  '移动到聊天分区':'Move to Section',
  '取消置顶':'Unpin',
  '置顶':'Pin',
  '恢复聊天':'Unarchive',
  '归档':'Archive',
  '导出 Markdown':'Export Markdown',
  '移入回收仓':'Move to Recycle Bin',
  '附件管理':'Attachments','会话与附件已移入回收仓':'Chat and attachments moved to Recycle Bin',
  '会话已移入回收仓':'Chat moved to Recycle Bin',
  '在项目中新建对话':'New chat in project',
  '在此项目中新建对话':'New chat in this project',
  '图标与项目设置':'Icon & Project Settings',
  '打开文件夹':'Open Folder',
  '删除项目':'Delete Project',
  '项目内的全部会话和附件会一起移入回收仓，可在清空前恢复。':'All chats and attachments in this project will move to Recycle Bin and can be restored before emptying.',
  '会话操作':'Chat actions',
  '项目操作':'Project actions',
  '分区操作':'Section actions',
  '项目设置':'Project settings',
  '批量管理':'Batch Manage',
  '完成':'Done',
  '全选':'Select All',
  '取消全选':'Deselect All',
  '此项目还没有聊天':'No chats in this project yet',
  '清空回收仓':'Empty Recycle Bin',
  '一键清空':'Empty All',
  '回收仓为空':'Recycle Bin is empty',
  '将永久删除回收仓中的全部记录及不再被其他会话使用的附件副本，此操作无法恢复。':'This permanently deletes all chats in Recycle Bin and unreferenced attachment copies. This cannot be undone.',
  '记录与附件已恢复':'Chat and attachments restored',
  '查看':'Inspect',
  '收起':'Collapse',
  '展开':'Expand',
  '恢复':'Restore',
  '暂无消息':'No messages',
  '你':'You',
  '助手':'Assistant',
  '所选会话与附件将移入回收仓，清空前可随时恢复。':'Selected chats and attachments will move to Recycle Bin and can be restored before emptying.',

  // Topbar & Window Controls
  '交接摘要':'Handoff Summary',
  '提炼本对话交接摘要，方便带去新对话无缝继续':'Summarize this conversation to seamlessly continue in a new chat',
  '窗口控制':'Window controls',
  '最小化':'Minimize',
  '最大化 / 还原':'Maximize / Restore',
  '最大化或还原':'Maximize or Restore',
  '关闭':'Close',
  '取消':'Cancel',
  '保存':'Save',
  '确认':'Confirm',
  '确定':'OK',
  '删除':'Delete',
  '编辑':'Edit',
  '选择':'Select',
  '回到底部':'Scroll to bottom',

  // Composer & Attachments
  '有什么想法，或直接拖入文件…':'Ask anything, or drop files here…',
  '消息输入框':'Message input',
  '添加图片或文件':'Attach images or files',
  '选择模型':'Select model',
  '刷新模型列表':'Refresh model list',
  '挂载':'Mount',
  '已挂载':'Mounted',
  '挂载中…':'Mounting…',
  '卸载':'Unload',
  '提前在后台挂载当前所选模型':'Preload the selected model in the background',
  '选择 LoRA 适配器':'Select LoRA adapter',
  '执行':'Execute',
  '只读':'Read-only',
  '切换工具权限':'Toggle tool permission',
  '思考强度与采样参数':'Thinking effort & sampling parameters',
  '参数':'Params',
  '视觉':'Vision',
  '视觉可用（CPU）':'Vision (CPU)',
  '仅文本':'Text only',
  '开启后每次提问自动联网检索最新资料':'Automatically search the web on every message when enabled',
  '联网':'Web',
  '发送消息':'Send message',
  '停止生成':'Stop generation',
  '正在读取附件…':'Reading attachments…',
  '每条消息最多 12 个附件':'Up to 12 attachments per message',
  '读取附件失败':'Failed to read attachment',
  '项目图标与配色':'Project Icon & Color',
  '搜索图标（如：代码、绘画、知识库、小说…）':'Search icons (e.g. code, art, docs, novel…)',

  // Context & Tool Activity & Thinking & Welcome
  '正在压缩较早对话…':'Compacting earlier messages…',
  '已压缩较早对话 · 原始消息完整保留':'Earlier conversation compacted · originals preserved',
  '思考过程':'Thinking Process',
  '项目工作区':'Project Workspace',
  '已挂载项目指令，直接输入即可开始。':'Project instructions loaded — type below to begin.',
  '属于此项目的新对话，所有记录自动归档。':'New chat in this project — history is saved automatically.',
  '本地模型、联网检索与知识库已就绪。':'Local models, web search, and knowledge base are ready.',
  '联网深挖一个最新话题':'Research a recent topic online',
  '拖入长文档并提炼要点':'Drop a long document to extract key points',
  '帮我润色一段文字':'Polish and tighten a piece of writing',
  '帮我梳理本项目的下一步计划':'Outline the next steps for this project',
  '基于项目指令直接开始工作':'Start working with project instructions',
  '总结我拖入的资料要点':'Summarize the materials I drop in',
  '早上好':'Good morning',
  '下午好':'Good afternoon',
  '晚上好':'Good evening',
  '夜深了':'Working late',

  // Message Actions & Status
  '模型只返回了思考过程，未提供正文。请关闭思考后重试。':'The model only returned thinking text without a final answer. Turn off thinking and retry.',
  '正在生成…':'Generating…',
  '生成失败，请打开「模型管理 → 运行日志」查看原因，或重新发送消息。':'Generation failed. Check Models → Runtime Logs for details, or retry.',
  '已停止生成':'Generation stopped',
  '复制':'Copy',
  '已复制':'Copied',
  '重试':'Retry',
  '编辑并重发':'Edit & Resend',
  '删除消息':'Delete message',
  '导出':'Export',

  // Controls, Presets & Appearance
  '书斋宣纸':'Atelier Paper',
  '人文衬线 · 暖纸陶土':'Humanist serif · warm terracotta',
  '瑞士极简':'Swiss Minimal',
  '冷白建筑 · 利落发丝':'Architectural white · crisp hairlines',
  '复古手账':'Vintage Journal',
  '护眼羊皮 · 焦糖书页':'Warm parchment · caramel ink',
  '极光玻璃':'Aurora Glass',
  '冰雾轻透 · 微光渐变':'Frosted mist · subtle sheen',
  '樱雾琉璃':'Sakura Mist',
  '淡樱霜白 · 绯霞微光':'Soft blossom · rose glow',
  '青瓷竹影':'Jade Bamboo',
  '汝窑天青 · 翠竹静谧':'Celadon mist · calm jade',
  '落日琥珀':'Sunset Amber',
  '暮色金橙 · 晚霞柔光':'Dusk amber · warm horizon',
  '霓虹深空':'Cyber Neon',
  '赛博冷青 · 冰蓝电光':'Cool cyan · electric blue',
  '关闭':'Off',
  '轻量':'Light',
  '标准':'Medium',
  '深入':'Deep',
  '正在保存…':'Saving…',
  '已保存':'Saved',
  '思考强度':'Thinking Effort',
  '默认':'Default',
  '下次生成时生效':'Applies on next generation',
  '使用服务支持的 reasoning_effort 档位':'Uses provider reasoning_effort levels',
  '在模型服务中启用该服务的思考参数':'Enable reasoning support in Provider settings',
  '温度':'Temperature',
  '当前思考模型使用服务默认温度':'This reasoning model uses provider default temperature',
  '最大生成长度':'Max Output Tokens',
  '选择参数预设':'Select parameter preset',
  '切换到未选预设':'Switch to no preset',
  '当前参数（未选预设）':'Current parameters (no preset)',
  '（已修改）':' (modified)',
  '（已改）':' (mod)',
  '保存修改':'Save Changes',
  '更新预设':'Update Preset',
  '另存为':'Save As',
  '存为预设':'Save Preset',
  '输入预设名称（如：35B-大纲、9B-RP直出）':'Preset name (e.g. 35B-Outline, 9B-RP)',
  '生成参数':'Generation Parameters',
  '恢复默认':'Reset Defaults',
  '本地采样参数':'Local Sampling Parameters',
  '最小采样概率 · Min P':'Min P',
  '重复惩罚':'Repeat Penalty',
  '默认指令':'Default System Prompt',
  '设置回答的风格和偏好…':'Set your preferred response style and instructions…',
  '上下文管理':'Context Management',
  '接近容量时生成历史摘要；原始消息完整保留。单条超长消息或附件需要拆分。':'Summarizes older history near capacity while keeping original messages intact. Oversized single messages or files should be split.',
  '本地容量使用模型管理中的上下文长度；云端容量在模型服务中设置。用量按保守估算提前触发。':'Local context uses the Model settings window; cloud context is set per provider. Compaction triggers conservatively.',
  '快捷键速查':'Keyboard Shortcuts',
  '发送 / 换行':'Send / Newline',
  '中止当前生成':'Stop generation',
  '已保存修改到当前预设':'Saved changes to preset',
  '请输入预设名称':'Please enter a preset name',
  '已删除预设':'Preset deleted',
  '已恢复默认参数':'Reset to default parameters',
  '已恢复默认外观':'Reset to default appearance',
  '界面语言':'Interface Language',
  '切换界面显示语言（实时生效，无需重启）':'Switch UI language (takes effect immediately)',
  '界面字号':'UI Font Size',
  '侧栏、菜单、设置和按钮':'Sidebar, menus, settings, and buttons',
  '主题与颜色':'Theme & Colors',
  '配色预设':'Color Presets',
  '界面模式':'Theme Mode',
  '深色':'Dark',
  '浅色':'Light',
  '跟随系统':'System',
  '强调色':'Accent Color',
  '自定义强调色':'Custom accent color',
  '自定义背景色':'Custom Background',
  '背景颜色':'Background color',
  '排版与布局':'Typography & Layout',
  '消息字号':'Message Font Size',
  '聊天内容宽度':'Chat Content Width',
  '圆角':'Corner Radius',
  '侧栏密度':'Sidebar Density',
  '舒适':'Comfortable',
  '紧凑':'Compact',
  '颜色预览':'Live Preview',
  '实时生效':'Instant',
  '这是当前主题的消息样式。':'This is how messages look in the current theme.',
  '发送消息…':'Type a message…',
  '切换预设':'Switch preset',
  '未选预设':'No preset',
  '默认 / 自定义':'Default / Custom',
  '↺ 恢复默认参数':'↺ Reset to defaults',
  '更新':'Update',
  '关闭参数面板':'Close parameters panel',
  '全部参数与预设':'All Parameters & Presets',

  // Markdown Renderer & Media Cards
  '全屏预览':'Fullscreen',
  '复制 SVG 源码':'Copy SVG',
  '保存 .svg':'Save .svg',
  '交互预览':'Interactive Preview',
  '预览':'Preview',
  '代码':'Code',
  '全屏':'Fullscreen',
  '导出 .html':'Export .html',
  '矢量画布':'Vector Canvas',
  '交互画布':'Interactive Canvas',
  '画布':'Canvas',
  '正在构筑画布与动效，马上呈现…':'Building canvas and animations…',
  '生成文件':'Generated File',
  '另存为':'Save As',
  '所在文件夹':'Show in Folder',
  '预览 PPT':'Preview PPT',
  '预览 Word':'Preview Word',
  '预览表格':'Preview Sheet',
  '打开文件':'Open File',
  '生成图片':'Generated Image',
  '高清精修':'Hi-Res Fix',
  '打开所在文件夹':'Show in Folder',
  '生图参数记录':'Image Generation Metadata',
  '矢量图全屏预览':'SVG Fullscreen Preview',

  // Settings Navigation & Models
  '工作区 / 设置':'Workspace / Settings',
  '模型管理':'Models',
  '工具与生图':'Tools & Image Gen',
  '角色卡库':'Character Cards',
  '角色卡':'Characters',
  '生成':'Generation',
  '外观':'Appearance',
  '保存后应用':'Save to apply',
  '自动保存':'Auto-saved',
  '当前本地模型':'Active Local Model',
  'LoRA 适配器':'LoRA Adapter',
  '导入 LoRA':'Import LoRA',
  '不使用 LoRA':'No LoRA',
  '存在惩罚 · Presence Penalty':'Presence Penalty',
  '控制向量（Control Vector）':'Control Vector',
  '启用或停用当前模型的控制向量':'Enable or disable the control vector for this model',
  '导入控制向量':'Import Control Vector',
  '不使用控制向量':'No Control Vector',
  '按模型自动记忆，切换模型时自动挂载对应控制向量与开关状态（目录：control_vectors/）。':'Saved per model and auto-mounted with its toggle state on model switch (folder: control_vectors/).',
  '同名控制向量已存在':'A control vector with the same name already exists',
  '请选择 control_vectors 目录中的 GGUF 格式控制向量文件':'Select a GGUF control vector file in control_vectors/',
  '控制向量强度应在 -2.0–2.0 之间':'Control vector scale must be between -2.0 and 2.0',
  '上下文长度':'Context Length',
  '保存并应用':'Save & Apply',
  '停止服务':'Stop Server',
  '测试连接':'Test Connection',
  '高级引擎与加速参数（MTP · 软接受 · GPU · 端口）':'Advanced Engine & Acceleration (MTP · Soft-Accept · GPU · Port)',
  '投机解码加速（自适应）':'Speculative Decoding (Adaptive)',
  '支持的模型会自动匹配投机解码模式。':'Supported models automatically select speculative decoding.',
  '草稿预测深度':'Draft Depth',
  '预填充微批（-ub）':'Prefill Micro-batch (-ub)',
  '512（省内存）':'512 (Low RAM)',
  '1024（长文提速）':'1024 (Long Context)',
  '2048（高吞吐）':'2048 (High Throughput)',
  '软接受 gamma':'Soft-Accept Gamma',
  '0（关闭）':'0 (Off)',
  '0.35（推荐）':'0.35 (Recommended)',
  '0.50（偏原味）':'0.50 (Conservative)',
  'GPU 加速比例':'GPU Offload Ratio',
  '端口':'Port',
  '未配置':'Not configured',
  '开机行为':'Startup',
  '随软件启动本地模型':'Start local model on app launch',
  '本地模型库':'Local Model Library',
  '导入 GGUF':'Import GGUF',
  '下载':'Download',
  '云端模型服务（OpenAI 兼容）':'Cloud Providers (OpenAI-Compatible)',
  '添加服务':'Add Provider',
  '添加模型服务':'Add Model Provider',
  '编辑模型服务':'Edit Model Provider',
  '名称':'Name',
  'API 地址':'API Base URL',
  'API 密钥':'API Key',
  '模型名称':'Model Name',
  '上下文窗口':'Context Window',
  '支持思考强度':'Supports reasoning_effort',
  '获取模型列表':'Fetch Models',
  '删除服务':'Delete Provider',
  '选择模型…':'Select a model…',
  '未返回可用模型':'No models returned',
  '尚未选择模型':'No model selected',
  '暂未配置云端 API 服务（仅使用本地模型时无需配置）':'No cloud API providers configured (optional for local-only use)',
  '运行日志':'Runtime Logs',
  '暂无日志':'No logs yet',
  '暂无模型':'No models found',
  '内置 MTP':'Native MTP',
  '外挂 MTP':'External MTP',
  '服务在线':'Online',
  '服务在线 · DFlash2':'Online · DFlash2',
  '正在加载':'Loading',
  '未启动':'Stopped',
  '下载中':'Downloading',
  '已完成':'Completed',
  '下载失败':'Failed',
  '已取消':'Cancelled',
  '取消挂载':'Cancel Mount',

  // Project Form & Roleplay
  '不使用角色卡（普通项目）':'No character card (standard project)',
  '项目名称':'Project Name',
  '关联文件夹':'Linked Folder',
  '项目指令':'Project Instructions',
  '角色卡（支持拖入 SillyTavern PNG / JSON，精简人设无冗余背景）':'Character Card (drop SillyTavern PNG / JSON)',
  '拖入 .png / .json 角色卡到此，或点击导入':'Drop .png / .json character card here, or click to import',
  '拖入 .png / .json 角色卡到此处，或点击导入':'Drop .png / .json character card here, or click to import',
  '删卡':'Remove',
  '你的称呼 ({{user}})':'Your Name ({{user}})',
  '混乱度':'Chaos / Tension',
  '社区预设提示词（可选，可粘贴 FF5 / FF6 Micro 等预设，支持 {{char}} {{user}} {{tension}}；留空用默认极简沉浸规则）':'Custom Preset Prompt (optional; supports {{char}}, {{user}}, {{tension}}; leave blank for built-in immersive default)',
  '角色卡库（SillyTavern V2 / V3）':'Character Card Library (SillyTavern V2 / V3)',
  '导入的 .png / .json 角色卡会保存在全局后台，在任意项目里可直接选用。':'Imported .png / .json character cards are stored globally and can be bound to any project.',
  '暂无简介':'No description',
  '暂无已导入的角色卡':'No imported character cards yet',

  // Tools, Plugins & SD
  '核心工具开关':'Core Tool Toggles',
  '本地生图（SD）调参 · 加速 LoRA / 画风 / 步数 / CFG':'Local Image Gen (SD) · Speed LoRA / Style / Steps / CFG',
  '后台加速 LoRA（DMD2 / Hyper-SD）':'Speed LoRA (DMD2 / Hyper-SD)',
  '默认画风 LoRA':'Default Style LoRA',
  '不挂载':'None',
  '轻量解码器（TAESDXL）':'Fast Decoder (TAESDXL)',
  '注意力加速（--diffusion-fa）':'Flash Attention (--diffusion-fa)',
  'CLIP 跳过层数':'CLIP Skip',
  '采样步数（0=自动）':'Sampling Steps (0 = Auto)',
  '引导系数（CFG · 0=自动）':'CFG Scale (0 = Auto)',
  '联网搜索与本地知识库':'Web Search & Local Knowledge Base',
  '搜索通道':'Search Provider',
  '免费内置（必应 + 兜底）':'Built-in Free (Bing + Fallback)',
  '博查 AI 搜索':'Bocha AI Search',
  '搜索 API Key（选填）':'Search API Key (Optional)',
  '本地知识库目录（多目录用分号分隔）':'Local Knowledge Base Folders (semicolon-separated)',
  '局域网手机访问服务（端口 8766）':'LAN Mobile Access Server (Port 8766)',
  '关闭后停止局域网 HTTP 监听。':'Stops the LAN HTTP listener when disabled.',
  '暂无外部插件或 MCP 配置':'No external plugins or MCP servers configured',
  '添加插件 / MCP':'Add Plugin / MCP',
  '编辑插件 / MCP':'Edit Plugin / MCP',
  '接入方式':'Transport',
  '本地命令 (stdio)':'Local Command (stdio)',
  'HTTP / SSE 服务 (http)':'HTTP / SSE Server (http)',
  '启动命令或服务 URL':'Command or Service URL',
  '启动参数（空格分隔，可选）':'Arguments (space-separated, optional)',
  '删除插件':'Delete Plugin',
  '已就绪':'Ready',
  '未就绪':'Not Ready',
  '未安装':'Not Installed',
  'BM25 轻量模式':'BM25 Light Mode',

  // Approvals & Handoff & File Preview
  '确认执行本地操作':'Confirm Local Action',
  '高风险 · 需确认':'High Risk · Confirm',
  '本地修改':'Local Change',
  '拒绝':'Deny',
  '本会话放行':'Allow for Session',
  '允许本次':'Allow Once',
  '可直接修改，或点击下方一键带入新对话':'Edit freely, or click below to carry into a new chat',
  '带入新对话':'Start New Chat with Summary',
  '（当前工作表为空）':'(This worksheet is empty)',
  '已预览前 200 行数据，完整内容请点击右上角「用本地软件打开」。':'Showing first 200 rows. Click "Open in App" above to view the full file.',
  '上一页':'Prev',
  '下一页':'Next',
  '用本地软件打开':'Open in App',
  '文件较大，仅展示前 120 KB。':'Large file — showing the first 120 KB only.',
  '暂无可选项':'No options available',

  // Common backend/toast errors & statuses
  '无效的界面模式':'Invalid theme mode',
  '无效的界面语言':'Invalid interface language',
  '无效的侧栏密度':'Invalid sidebar density',
  '无效的配色预设':'Invalid color preset',
  '无效的预设标识':'Invalid preset ID',
  '无效的自动压缩设置':'Invalid auto-compact setting',
  '无效的手机访问开关':'Invalid mobile server toggle',
  '无效的知识库目录配置':'Invalid knowledge base folder config',
  '无效的搜索引擎选项':'Invalid search provider option',
  '搜索 API Key 格式无效':'Invalid search API key format',
  '请先停止正在生成的回复':'Please stop the active generation first',
  '请输入服务地址':'Please enter the API base URL',
  '文件不存在':'File does not exist',
  '请选择有效的颜色':'Please choose a valid color',
  '预设数量不能超过 50 个':'Maximum 50 presets allowed',
  '预设格式无效':'Invalid preset format',
  '预设名称应为 1–40 个字符':'Preset name must be 1–40 characters',
  '插件数量不能超过 100 个':'Maximum 100 plugins allowed',
  '插件配置格式无效':'Invalid plugin config format',
  '插件名称应为 1–60 个字符':'Plugin name must be 1–60 characters',
  '插件接入方式无效':'Invalid plugin transport type',
  '请填写有效的命令或服务地址':'Please enter a valid command or URL',
  '已导出 Markdown':'Exported Markdown',
  '连接成功':'Connection succeeded',
  '已停止服务':'Server stopped',
  '已保存并应用':'Saved and applied',
  '已卸载本地模型':'Local model unloaded',
  '已复制 SVG 源码':'SVG source copied',
  '已复制到剪贴板':'Copied to clipboard',
  '已保存文件':'File saved',
  '模型列表已刷新':'Model list refreshed',
  '已导入':'Imported',
  '已删除':'Deleted',
  '正在提炼交接摘要…':'Summarizing conversation for handoff…',
  '当前对话还没有消息，无需提炼交接摘要':'No messages in this chat to summarize yet',
  '正在加载预览…':'Loading preview…',
  '发送':'Send',
  '停止':'Stop',
  '输入消息':'Type a message',
  '本地模型':'Local Model',
  // Core built-in tools (from tools.cjs)
  '本地生图 (Illustrious-XL)':'Local Image Gen (Illustrious-XL)',
  '通过 stable-diffusion.cpp 自动切换显存调用 Illustrious-XL 生图，支持中文指挥自动转英文 Tag':'Generates images locally via stable-diffusion.cpp with automatic VRAM handoff and prompt tag conversion',
  '联网查资料':'Web Search & Fetch',
  '搜索互联网并读取网页正文，用于补充最新资料与事实核查':'Searches the web and reads full webpages for up-to-date facts and verification',
  'Python 脚本与 Office 产出':'Python Scripts & Office Docs',
  '本地运行 Python 脚本，支持生成或修改 Word (.docx)、Excel (.xlsx)、PPT (.pptx) 与数据处理':'Runs local Python scripts for data processing and creating/editing Word (.docx), Excel (.xlsx), and PowerPoint (.pptx) files',
  'SVG 矢量图与 HTML 交互预览':'SVG Vectors & Interactive HTML',
  '在对话中直接渲染静态 SVG 矢量图，或交互式 HTML 报告/看板/可视化组件（支持预览、代码、全屏与导出）':'Renders static SVG graphics and interactive HTML reports/dashboards inline with preview, code, fullscreen, and export',
  '多轮按需翻阅长附件':'On-Demand Long Attachment Reader',
  '超长附件不做有损摘要压缩，由模型主动检索并分页读取原文片段（仅限当前会话，不跨会话记忆）':'Lets the model search and paginate long attachments verbatim without lossy compression (scoped to current chat)',
  '本地终端与文件脚手架':'Local Shell & File Scaffold',
  '提供受控终端（只读自动放行、写删弹窗审批、输出自动截断）、分页读文件、局部改文件与目录检索':'Controlled shell (auto-runs read-only commands, prompts before writes) plus paginated file reading, targeted edits, and directory search',
  '统一 RAG 与本地知识库':'Unified RAG & Local Knowledge Base',
  '用纯 CPU Embedding + BM25 混合检索对长网页与长附件即时去噪，并按需检索本地参考资料库':'Hybrid CPU Embedding + BM25 retrieval for denoising long pages/files and searching local reference folders',
  '浏览器与桌面自动化':'Browser & Desktop Automation',
  '复用本机已登录 Edge/Chrome 操控网页后台（支持本地文件直灌表单、发布/删除高危弹窗确认），以及 Windows 桌面软件控件树与键鼠接管':'Controls your signed-in Edge/Chrome browser and desktop GUI with confirmation prompts for high-risk actions',

  // Runtime MTP reasons (from runtime.cjs)
  '未在 models/drafters 中找到配套的 Raon-1 mini DFlash2 草稿头':'Matching Raon-1 mini DFlash2 drafter not found in models/drafters',
  'Gemma 4 系列需先将配套 MTP Drafter 放入 models\\drafters\\ 后才可开启':'Place a matching Gemma 4 MTP drafter in models/drafters/ to enable',
  'Inkling-2-Mini / MiniMax 系列需先将配套 DSpark Drafter 放入 models\\drafters\\ 后才可开启':'Place a matching DSpark drafter in models/drafters/ to enable',
  '当前 GGUF 文件不含内置 MTP 权重且无外挂 Drafter':'This GGUF has no built-in MTP weights and no external drafter',
  '请输入电脑上的手机访问口令':'Enter the mobile access token shown on your PC'
};

const DYNAMIC_PATTERNS=[
  [/^控制向量文件不存在：(.+)$/, (_, n) => `Control vector file not found: ${n}`],
  [/^服务商「(.+)」的 API Key 无法解密，请在设置中重新填写并保存$/, (_, n) => `Unable to decrypt API Key for provider "${n}". Please re-enter and save it in Settings.`],
  [/^控制向量「(.+)」与当前底座「(.+)」不匹配，请更换同源控制向量或先取消挂载$/, (_, c, m) => `Control vector "${c}" does not match base model "${m}". Choose a compatible vector or unmount it first.`],
  [/^已清空\s*(\d+)\s*个会话、(\d+)\s*个附件$/,'Cleared $1 chats and $2 attachments'],
  [/^已将\s*(\d+)\s*条会话移入回收仓$/,'Moved $1 chats to Recycle Bin'],
  [/^移入回收仓（(\d+)\s*条）$/,'Move to Recycle Bin ($1)'],
  [/^(\d+)\s*个会话$/,'$1 chats'],
  [/^(\d+)\s*条对话$/,'$1 chats'],
  [/^(\d+)\s*张$/,'$1 cards'],
  [/^(\d+)\s*分片$/,'$1 shards'],
  [/^(\d+)\s*个工作表$/,'$1 sheets'],
  [/^已思考\s*([\d.]+)s$/,'Thought for $1s'],
  [/^参数超出范围：(.+)$/,'Parameter out of range: $1'],
  [/^参数应为整数：(.+)$/,'Parameter must be an integer: $1'],
  [/^预设参数超出范围：(.+)$/,'Preset parameter out of range: $1'],
  [/^预设参数应为整数：(.+)$/,'Preset parameter must be an integer: $1'],
  [/^读取模型失败：HTTP\s*(\d+)$/,'Failed to fetch models: HTTP $1'],
  [/^模型服务上下文窗口应为\s*512–2097152\s*tokens$/,'Provider context window must be 512–2097152 tokens'],
  [/^已挂载\s*LoRA：(.+)$/,'Mounted LoRA: $1'],
  [/^已卸载\s*LoRA$/,'Unloaded LoRA'],
  [/^已切换到\s*(.+)$/,'Switched to $1'],
  [/^已导入\s*(\d+)\s*个/,'Imported $1 '],
  [/^系统服务与外部 MCP 插件（(\d+)\s*项）$/,'System Services & External MCP Plugins ($1)'],
  [/^权重\s*([\d.]+)$/,'Weight $1'],
  [/^第\s*(\d+)\s*\/\s*(\d+)\s*页$/,'Page $1 / $2'],
  [/^已检测到配套 DFlash2 草稿头（(.+)）$/,'Matched DFlash2 drafter ($1)'],
  [/^已检测到模型内置 MTP 投机解码权重（推荐预测深度 (\d+)，已启用高熵软接受加速）$/,'Built-in MTP speculative decoding detected (recommended depth $1, soft-accept enabled)'],
  [/^共\s*(\d+)\s*页$/,'$1 pages']
];

let currentLang='zh-CN';
try{
  const saved=globalScope?.localStorage?.getItem?.(STORAGE_KEY);
  if(SUPPORTED.includes(saved))currentLang=saved;
}catch{}

function normalizeLang(lang){
  const s=String(lang||'').trim().toLowerCase();
  if(s==='en'||s.startsWith('en-'))return 'en';
  return 'zh-CN';
}

function getLang(){return currentLang;}
function isEn(){return currentLang==='en';}

function interpolate(str,vars){
  if(!vars||typeof vars!=='object')return str;
  return String(str).replace(/\{(\w+)\}/g,(m,k)=>vars[k]!==undefined?String(vars[k]):m);
}

function translateDynamic(text){
  const raw=String(text??'');
  if(!isEn()||!raw)return raw;
  if(Object.prototype.hasOwnProperty.call(EN_DICT,raw))return EN_DICT[raw];
  for(const [re,rep] of DYNAMIC_PATTERNS){
    if(re.test(raw))return raw.replace(re,rep);
  }
  return raw;
}

function t(zh,vars){
  const key=String(zh??'');
  const base=isEn()?(EN_DICT[key]??translateDynamic(key)):key;
  return interpolate(base,vars);
}

function tr(zh,en,vars){
  return interpolate(isEn()?String(en??zh??''):String(zh??''),vars);
}

function applyI18nToDom(root){
  const doc=root||(typeof document!=='undefined'?document:null);
  if(!doc)return;
  if(doc.documentElement){
    doc.documentElement.lang=currentLang;
  }
  if(typeof document!=='undefined'&&doc===document){
    document.title=t('熟练度系统');
  }
  doc.querySelectorAll('[data-i18n]').forEach(el=>{
    const key=el.getAttribute('data-i18n');
    if(key)el.textContent=t(key);
  });
  doc.querySelectorAll('[data-i18n-title]').forEach(el=>{
    const key=el.getAttribute('data-i18n-title');
    if(key)el.setAttribute('title',t(key));
  });
  doc.querySelectorAll('[data-i18n-placeholder]').forEach(el=>{
    const key=el.getAttribute('data-i18n-placeholder');
    if(key)el.setAttribute('placeholder',t(key));
  });
  doc.querySelectorAll('[data-i18n-aria-label]').forEach(el=>{
    const key=el.getAttribute('data-i18n-aria-label');
    if(key)el.setAttribute('aria-label',t(key));
  });
}

function setLang(lang){
  const next=normalizeLang(lang);
  currentLang=next;
  try{globalScope?.localStorage?.setItem?.(STORAGE_KEY,next);}catch{}
  applyI18nToDom();
  return next;
}

const api={SUPPORTED,EN_DICT,normalizeLang,getLang,isEn,setLang,t,tr,translateDynamic,applyI18nToDom};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(globalScope){
  globalScope.WorkspaceI18n=api;
  globalScope.t=t;
  globalScope.tr=tr;
  globalScope.isEn=isEn;
  globalScope.getLang=getLang;
  globalScope.setLang=setLang;
  globalScope.applyI18nToDom=applyI18nToDom;
  globalScope.translateDynamic=translateDynamic;
}
})(typeof window!=='undefined'?window:globalThis);
