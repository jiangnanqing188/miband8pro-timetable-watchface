---
version: alpha
name: 表盘工坊
colors:
  bg: "#F5F7FA"
  surface: "#FFFFFF"
  ink: "#192237"
  muted: "#637087"
  blue: "#315EEA"
  tint: "#EDF2FF"
  line: "#E1E6EE"
  soft: "#F3F6FA"
  red: "#BD3441"
typography:
  body:
    fontFamily: system-ui
    fontSize: 15px
    lineHeight: 1.5
  input:
    fontFamily: system-ui
    fontSize: 1rem
rounded:
  panel: 18px
  tile: 12px
  button: 10px
spacing:
  columns: 26px
  tiles: 14px
  fields: 12px
  mobileEdge: 14px
---

## Overview

这是一张工作台。首屏直接显示可操作的手环预览和背景选择，不用登录，也不要求先填课表。设计只适用于 `wf/jspack/app-template.html` 及共用该页面的安卓外壳。

## Colors

浅灰工作区与白色面板衬托用户选的背景。蓝色用于「生成表盘」、当前标签和选中状态；选中缩略图另加勾号。红色留给删除、输入错误与预览暂停。

## Typography

界面使用系统中文无衬线字体和等宽数字。手环上的时间、日期与课程另由 `designer.js` 绘成字图和卡片；不得用页面字体大小代替手环像素。

## Layout

桌面最大宽度 1160px，左侧固定预览，右侧切换「背景 / 组件」。800px 及以下改为单栏，先看预览再操作；高度足够时预览吸顶，矮屏允许它滚出。手机底部固定生成按钮并给滚动区域留出安全距离。画布始终为 336 × 480，缩放只改变页面上的显示尺寸。

## Elevation & Depth

表壳、表带、点阵底和阴影只在预览周围出现，不进入表盘文件。设置区以浅描边分隔，避免层层堆叠卡片。

## Shapes

面板、素材缩略图、按钮依次收小圆角。表盘屏幕单独裁圆角，拖动选区用虚线标示。

## Motion & Micro-interaction

拖动过程中同步更新预览和坐标，结束后落一笔历史。提供方向键与位置滑杆，不要求精确拖动。输入未完成时标明预览暂停，保留上一张有效画面，不允许操作失效的选区。

## Voice & Content Strategy

按钮写明动作和对象。「保存」写入本机「我的表盘」，与自动暂存草稿、导出工程、保存组件和生成表盘分开。导出文件时，浏览器只提示已发起下载，安卓收到真实写入结果再提示成功。

## Components

照片取景、渐变配色、课程与作息按需展开。点表盘或组件名称进入同一个属性面板；可见标签、焦点轮廓、图标的中文名称不能省略。

手机顶栏保留「我的表盘」和「保存」文字。作品库先显示当前草稿，再按最近更新时间排列快照；窄屏两列，用蓝边和勾号标明正在编辑的作品。切换和删除时提供明确的取消路径。

## Do's and Don'ts

预览和导出共用布局。不要把选区、表壳或演示读数烘焙进背景；不为未接入的数据源显示假数值。
