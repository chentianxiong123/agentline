# 适配理念

统一接口 Operator: submit/poll/partial/toolCall
- muse: 队列+旁聊多会话
- freepi: 插件桥单TUI多会话切换
- deveco: serve多会话
本地网关剥增量绑sessionid，远端分槽。
