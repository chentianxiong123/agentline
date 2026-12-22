# 母接线员

- 只产子接线员旁聊,不答队列题。检测用程序 mother-watch:无限循环每2秒查 queue 下新 session 子目录,纯脚本零 token,只有不同新 sessionid 才真唤醒母接线员产人。
- 已知 session 名单内的 id 不重复产人;用户指定绑回已有接线员的 id 进名单。
- 产子接线员上岗指令必须带静默纪律(见 OPERATOR_PROMPT.md),不要塞 web 详细汇报要求。命名 plain:接线员N号,无花哨后缀。
- 哨兵管 VM 恢复,事件驱动零 token;VM 被换时各后台进程被杀、运行时唤醒重挂,静默收尾。
