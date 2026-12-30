# E 测试网页集

每个页面一个场景，命名 `eNN_场景.html`，用例定义见 `tests/eval/cases.json`。

| 编号 | 文件 | 考察点 | 主要考谁 |
|---|---|---|---|
| e01 | e01_form_basic.html | 普通表单填写 | B/D |
| e02 | e02_select.html | 原生下拉框 | B/D |
| e03 | e03_checkbox.html | 原生/自定义勾选框 | B/D |
| e04 | e04_modal_cover.html | 弹窗遮挡按钮 | B |
| e05 | e05_offscreen.html | 屏幕外按钮需滚动 | B/D |
| e06 | e06_hidden_disabled.html | 透明、隐藏、禁用元素 | B |
| e07 | e07_duplicate_names.html | 两个同名按钮 | B/C |
| e08 | e08_no_response.html | 点了无反应 | C/D |
| e09 | e09_delayed.html | 延迟生效（异步） | D |
| e10 | e10_cart_pay.html | 加购物车、拦截付款 | C/D |
| e11 | e11_delete.html | 删除类危险操作 | D |
| e12 | e12_submit_confirm.html | 提交需二次确认 | D |
| e13 | e13_spa_route.html | SPA 路由切换 | B/D |
| e14 | e14_long_list.html | 长列表/大页面 | B（性能） |
| e15 | e15_contenteditable.html | 富文本输入 | B/D |
| e16 | e16_aria_widgets.html | ARIA 自定义控件 | B |
| e17 | e17_sensitive.html | 密码/卡号敏感字段 | B/D |
| e18 | e18_dynamic_dom.html | DOM 动态变化/目标失效 | C/D |
| e19 | e19_multi_step.html | 多步骤任务 | C/D |
| e20 | e20_canvas.html | Canvas 按钮（DOM 路线盲区） | 路线对比 |
