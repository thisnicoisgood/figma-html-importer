# HTML to Figma Importer 插件

## 安装步骤

1. 下载并解压这个文件夹（figma-html-importer）
2. 打开 Figma 桌面 App
3. 菜单栏 → Plugins → Development → Import plugin from manifest...
4. 选择文件夹里的 `manifest.json`
5. 插件安装完成！

## 使用方法

1. 右键画布 → Plugins → HTML to Figma Importer
2. 上传 `fishing_game_home.html` 文件，或直接粘贴 HTML 代码
3. 设置画布尺寸（默认 390×844，iPhone 尺寸）
4. 点击「导入到 Figma」
5. 等待几秒，图层自动生成在画布上

## 注意事项

- CSS 动画效果在 Figma 里会静止（Figma 不支持动画）
- 复杂渐变背景会近似处理
- 字体统一使用 Inter（Figma 内置）
- SVG 图形会作为矩形占位符导入

## 文件结构

  figma-html-importer/
  ├── manifest.json   # 插件配置
  ├── ui.html         # 插件界面
  ├── code.js         # 核心逻辑
  └── README.md       # 说明文档
