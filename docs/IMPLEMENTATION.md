# 实现

面向改代码的人。用户只需要 README。

## 结构

| 文件 | 作用 |
|---|---|
| `index.js` | Host：`GET/PUT /sidebar-manager/config`，文件落 `$DSH_HOME/storages/sidebar-manager/config.json`，写入仅接受 loopback 对端；负责规范化和修复配置 |
| `client.js` | 浏览器：More 菜单一行 + 常驻挂载点 + 管理对话框 + 侧栏标题绘制 |
| `cordis.patch.yml` | 向 profile 插入一行 host 插件 |

客户端是手写 bundle（`window.__ModuleLoader__.load` 注册 factory），不需要构建步骤；服务端只依赖 `webServer` 服务，没有工具、没有会话事件、不参与模型请求。

## 配置格式（v2）

```json
{
  "version": 2,
  "hidden": ["panel-beta"],
  "groups": [{ "id": "g-example", "name": "Example" }],
  "sections": ["g-example", "__ungrouped__"],
  "collapsed": [],
  "placement": { "panel-alpha": "g-example" },
  "order": ["panel-alpha", "panel-beta"]
}
```

- `sections` 决定分组块的先后，`__ungrouped__` 是隐含的「未分组」块，永远存在；
- `collapsed` 保存收起的文件夹 ID。收起时 CSS 隐藏成员行，同时保留成员的 pin 状态，即便收起分组，成员仍留在原来的固定列表。
- `order` 是块内的先后；块内按 `order` 里的下标排，未出现的面板按插件声明顺序排在后面；
- v1（只有 `hidden`）会被自动规范化升级。

## 启动时怎么生效

侧栏的 pin 集合不是服务，只通过 `sidebar.panellist.actions` 的 `onPinnedChange` 属性发给菜单里的注册项——而对话框必须在 More 从未打开时就把行藏好。所以启动路径是：读 sidebar 自己的 slot 注册，调用它的 `inject()` 拿到同一个 `setPinned`。

启动时和侧栏挂载变化后会重新获取 pin 回调。初次获取失败时会短暂重试，More 菜单提供备用回调。成员标记写在侧栏行上，兼容直接按钮和 `div.panelEntry` 包裹层。

排序则反过来：把算好的 `order` 写回各插件注册时的 options 对象，再注册并立刻 dispose 一个临时行，让 slot 注册表发一次变更、sidebar 重新排序；两次操作在同一个任务里，React 不会画出那一行。

## 顺序的稳定基线

按当前注册项对象保存声明的 `order`。配置里尚无顺序记录的面板按声明值排在块尾，暂时卸载的面板仍保留已保存的顺序。恢复默认布局或卸载管理器时，会恢复改写过的声明值。

## 管理对话框的层级与反馈

- 每个分组渲染成一张 `.sm-block` 卡片（表头 + 成员行），未分组是末尾的普通块，不再与分组平铺；成员行带 20px 缩进，表头带行数。行和表头共用五列网格（名称 / 分组选择 / 上移 / 下移 / 显隐），所以右侧控件跨块对齐。
- 保存状态是 footer 里的一行 `role="status"`：`saving` 时蓝点脉动，成功转 `saved` 并在 2.6s 后回到提示文案，失败转 `error`（红点 + 就地「重试」）。读取失败不走状态行，而是在列表位置给出告警块和重试；未读完时显示三行骨架。
- 排序反馈：移动前按 `data-sm-shot` 记录各行位置，提交后用 Web Animations 做 180ms FLIP 位移，被移动的行闪一次高亮；`prefers-reduced-motion` 下两者都关闭。
- 键盘：按钮、开关、选择框有 `:focus-visible` 环；分组名输入框不加焦点框，只靠光标。

## 离线验证

在源码目录运行 `node --test test/config.test.mjs test/sidebar.test.mjs`。测试使用临时配置和模拟侧栏。

## 先前公开版本的桌面验证

- 隐藏/显示、全部显示、重载后保持；
- 建分组、改名（聚焦即全选）、把面板移进/移出分组、行上下移跨越分组边界；
- 分组整块上下移动、删除分组（成员回到未分组）；
- 点文件夹行展开/收起（真实鼠标点击验证），成员行随之出现/消失，状态写进 `collapsed`；
- 改分组名后侧栏那一行的文字立即跟着变（靠一次额外的 registry sync）；
- 关对话框时若有未落盘的改动会立即 flush，不等 250ms 防抖。
