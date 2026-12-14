<p align="center">
  <img src="docs/cover.png" width="100%" alt="Scientific Figures · 黑色背景上，青色轮廓勾勒萤火虫的双翅，荧光绿的尾光照亮下方的点阵曲线">
</p>

<p align="center">
  <strong>美观科学配色方案， 高质量图表呈现方案， 复杂组图和复合图表拼接控制</strong><br>
  <sub>Agent Skill　·　V4　·　SVG / PDF / PNG</sub>
</p>

<p align="center">
  <a href="#install"><img src="docs/buttons/install-zh.svg" height="33" alt="安装技能"></a>&thinsp;
  <a href="#reproduce"><img src="docs/buttons/render-zh.svg" height="33" alt="复现示例"></a>&thinsp;
  <a href="references/palettes.png"><img src="docs/buttons/colors-zh.svg" height="33" alt="配色参考"></a>&thinsp;
  <a href="https://github.com/firefly-hefeng/scientific-figures/archive/refs/heads/main.zip"><img src="docs/buttons/download-zh.svg" height="33" alt="下载 ZIP"></a>&thinsp;
  <a href="README.en.md"><img src="docs/buttons/language-zh.svg" height="33" alt="English"></a>
</p>

<p align="center">
  <a href="#gallery"><img src="docs/badges/statistics-zh.svg" height="24" alt="统计绘图"></a>&thinsp;
  <a href="#details"><img src="docs/badges/details-zh.svg" height="24" alt="细节控制"></a>&thinsp;
  <a href="#illustration"><img src="docs/badges/art-zh.svg" height="24" alt="素材生成"></a>&thinsp;
  <a href="#layout"><img src="docs/badges/panels-zh.svg" height="24" alt="复杂拼版"></a>&thinsp;
  <a href="SKILL.md"><img src="docs/badges/guide-zh.svg" height="24" alt="技能规范"></a>
</p>

**科学配色**　从 [8 组色板](references/palettes.png) 中选色，同一组别跨图同色。连续量用顺序色阶，相对基线的增减用发散色阶。<br>
**分层绘图**　用代码从原始数据绘制散点、置信带和边缘分布。插画的轮廓、纹理与标注可分别编辑。<br>
**精细拼版**　按毫米定位子图，逐行对齐热图、山脊图和森林图。跨行、跨列组合时保留坐标范围与色阶。

---

<a id="gallery"></a>

## 01　常见统计图绘制效果展示

[![配对数据主图，包含共享行序的热图、山脊图和森林图，以及关联网络、配对观测和回归图](references/V4-F1.png)](docs/plates/F1.pdf)

**模拟数据**　·　[查看 PDF](docs/plates/F1.pdf)　 [分层 SVG](docs/plates/F1.svg)　 [原始表](scripts/examples/pairs.csv)　 [绘图代码](scripts/examples/v4/quant.py)

<a id="details"></a>

## 02　图表细节控制效果展示

[![同一张结肠免疫组化图像的三个窗口、RGB 扫描线与直方图](references/V4-F2.png)](docs/plates/F2.pdf)

**显微影像**　·　[查看 PDF](docs/plates/F2.pdf)　 [分层 SVG](docs/plates/F2.svg)　 [原图](scripts/examples/v4/ihc.png)　 [绘图代码](scripts/examples/v4/microscopy.py)

<a id="illustration"></a>

## 03　生物、自然与可视化素材的可控生成展示

[![结肠隐窝横切和展开的柱状细胞、杯状细胞、基底膜与固有层](references/V4-F3.png)](docs/plates/F3.pdf)

**结构示意，非等比例**　·　[查看 PDF](docs/plates/F3.pdf)　 [分层 SVG](docs/plates/F3.svg)　 [绘图代码](scripts/examples/v4/tissue.py)

<a id="layout"></a>

## 04　复杂多面板组图排版效果展示

[![180 × 208 mm 的十六分面主图，含跨行个体比较、配对重采样及相关矩阵](references/V4-F4.png)](docs/plates/F4.pdf)

**与图 01 共用模拟数据**　·　[查看 PDF](docs/plates/F4.pdf)　 [分层 SVG](docs/plates/F4.svg)　 [绘图代码](scripts/examples/v4/dense.py)

---

<a id="install"></a>

## 在不同 Agent 中使用

Scientific Figures 采用 [Agent Skills](https://agentskills.io/specification) 格式。绘图规范、参考图、示例数据和脚本随技能一起安装。各客户端共用同一份 [SKILL.md](SKILL.md)。

### 安装

在项目目录中运行 [Skills CLI](https://github.com/vercel-labs/skills)，按提示选择要使用的 Agent 和安装范围。

```sh
npx skills add firefly-hefeng/scientific-figures --skill scientific-figures
```

也可以将仓库克隆或解压到下列任一项目目录，确保 `SKILL.md` 直接位于 `scientific-figures/` 下。同一客户端选择一种安装方式即可。

| Agent | 项目内的技能目录 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/skills/) · [Gemini CLI](https://geminicli.com/docs/cli/skills/) · [Cursor](https://cursor.com/docs/skills) | `.agents/skills/scientific-figures/` |
| [Claude Code](https://code.claude.com/docs/en/skills) | `.claude/skills/scientific-figures/` |
| [OpenClaw](https://docs.openclaw.ai/tools/skills) | `skills/scientific-figures/` |

### 使用

在新会话里用自然语言说明数据、研究问题与印刷尺寸。如果客户端没有技能发现功能，可以直接指定本地 `SKILL.md` 的路径，让 Agent 读取并按需打开相邻目录里的资源。

> 请用 scientific-figures 绘制一张宽 180 mm 的配对研究主图。按受试者 ID 配对，保留个体观测。把热图、差值分布和效应量按特征对齐。用黑色细轴线，共享图例，方法写入图注。交付可编辑 SVG、PDF、绘图代码和复核记录。

实际绘图需要可用的绘图环境。没有代码执行权限时，Agent 可以准备脚本。目视复核需要查看渲染后的图件。

<details>
<summary>打包成可导入的轻量 ZIP</summary>

在克隆的仓库根目录运行下列命令。压缩包包含已提交的技能指令、脚本、依赖清单、参考图和示例输入，保留单一顶层目录。

```sh
git archive --format=zip --prefix=scientific-figures/ --output=scientific-figures.zip HEAD SKILL.md requirements.txt scripts references
```

</details>

<a id="reproduce"></a>

## 在本地重画

四张示例可独立运行。进入技能目录，在独立的 Python 3.11 环境中运行下列命令。

```sh
python -m pip install -r requirements.txt
python scripts/render.py all --out build
```

只画一张时，把 `all` 换为 `quant`、`microscopy`、`tissue` 或 `dense`。每次使用新目录或空目录。示例使用随仓库提供的数据和预设布局，换用自己的数据时需要调整字段、坐标范围和统计方法。

| 输出目录 | 可检查的内容 |
| --- | --- |
| `figures/` | 4 张主图与 29 张分面，每张均有 SVG、PDF 和 300 dpi PNG |
| `layers/` | 代码直接导出的底图和独立透明标注层 |
| `code/` · `data/` | 本次运行使用的脚本、原始输入与派生数据 |
| `lab-notebook/` | 毫米坐标、文件校验值和组图预览 |

更多细节见 [绘图与验收方法](references/production.md)、[八组配色](references/palettes.png) 和 [拼版程序](scripts/studio.py)。

## 数据与图像来源

- 图 01 和 04 采用 24 对模拟观测，供演示统计表达和版面设计使用。
- 图 02 使用 CMMI 拍摄、由 scikit-image 收录的 [免疫组化图像](scripts/examples/v4/source.txt)。标尺用源像素表示，像素来自同一视野。参见[原始许可说明](scripts/examples/v4/LICENSE.txt)。
- 图 03 是代码绘制的组织结构示意，与图 02 没有空间配准关系。结构参考[密歇根大学肠道组织学讲义](https://open.umich.edu/sites/default/files/downloads/01.14.09-hist-velkey-intestines.pdf#page=46)。
- 萤火虫封面由 AI 生成，仅作项目题图。上方四张样图均可由仓库中的代码重绘。

<p align="center"><sub>Scientific Figures　 ·　 <a href="https://github.com/firefly-hefeng">firefly-hefeng</a></sub></p>
