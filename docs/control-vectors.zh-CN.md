[返回首页](../README.zh-CN.md) · [English](control-vectors.md)

# 给同一个模型试两种语气

比如你想让回答更简洁，可以用同一批原回答分别尝试「一句话概括」和「先说结论，再解释」。底稿只做一次，后续可重复使用。

1. 打开「模型管理 → 控制向量 → 制作语料」，选本地模型，点「生成底稿」。中途暂停可续跑，底稿保存在 `data/answers.json`。
2. 填写改写方向，生成配对语料。用自动评估查看重复词和整体长度偏移，再决定要保留哪些样本。
3. 提取向量，挂到兼容模型上。用同一个问题比较不同强度，滑块归零即可停用。

已有兼容的向量？把 GGUF 放进资源目录的 `control_vectors/`，直接从第三步的挂载开始。自备底稿可用以下 JSON。

```json
{"samples":[{"question":"什么是雨？","answer":"雨是从云中落下的水滴。"}]}
```

## 提取工具

只有提取新向量才需要 [vector-forge](../tools/vector-forge/forge.cpp)。用 C++17 编译，包含对应版本 llama.cpp 的 `include` 和 `ggml/include`，链接 llama、ggml、ggml-base。将程序和配套动态库放到 `apps/tools/vector-forge/`，Windows 程序名为 `vector-forge.exe`。

普通引擎可用加法模式。正交投影需要支持 `--cvec-mode project` 的[补丁引擎](https://github.com/jinanzhi/igpu-moe-speculative-opt/blob/main/README.zh-CN.md)。热切换取决于引擎支持，实际改变权重后可能需要重算上下文。
